-- Migration 115 verification — writes test rows inside BEGIN … ROLLBACK, so
-- nothing persists. Raises on the first failed check; otherwise prints one
-- 'OK n/N: …' NOTICE per check.
--
-- Uses an existing branch; creates a temp tournament, a temp student with a
-- parent phone, a student registration and a guest registration (+ guest
-- contact), then deletes the guest registration.

BEGIN;

CREATE FUNCTION pg_temp.check_115(p_ok BOOLEAN, p_n INT, p_msg TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %/14: %', p_n, p_msg;
    END IF;
    RAISE NOTICE 'OK %/14: %', p_n, p_msg;
END;
$$;

DO $$
DECLARE
    v_branch  UUID;
    v_tour    UUID;
    v_student UUID;
    v_reg_s   UUID;
    v_reg_g   UUID;
    v_base    BIGINT;
    v_feed    JSONB;
    v_payload JSONB;
    v_snap    JSONB;
BEGIN
    SELECT id INTO v_branch FROM branches ORDER BY name LIMIT 1;
    IF v_branch IS NULL THEN
        RAISE EXCEPTION 'verify 115 needs at least one branch';
    END IF;

    SELECT COALESCE(max(seq), 0) INTO v_base FROM tournament_registration_events;

    INSERT INTO tournaments (branch_id, name, tournament_date, start_time, rounds, capacity, league)
    VALUES (v_branch, 'verify-115 tournament', DATE '2099-12-05', TIME '14:30', 5, 24, 'B')
    RETURNING id INTO v_tour;

    INSERT INTO students (first_name, last_name, branch_id, parent_name, parent_phone, status)
    VALUES ('Verify', 'Student', v_branch, 'Verify Parent', '+7 701 000 00 01', 'active')
    RETURNING id INTO v_student;

    INSERT INTO tournament_registrations (tournament_id, student_id, source)
    VALUES (v_tour, v_student, 'web')
    RETURNING id INTO v_reg_s;

    INSERT INTO tournament_registrations (tournament_id, player_name, display_name, source)
    VALUES (v_tour, 'Guest Verify', 'Guest Verify', 'admin')
    RETURNING id INTO v_reg_g;
    INSERT INTO tournament_guest_contacts (registration_id, first_name, last_name, age, phone)
    VALUES (v_reg_g, 'Guest', 'Verify', 10, '+7 702 000 00 02');

    PERFORM pg_temp.check_115(
        (SELECT count(*) = 2 FROM tournament_registration_events
          WHERE seq > v_base AND event = 'created' AND registration_id IN (v_reg_s, v_reg_g)),
        1, 'both inserts logged a created event');

    v_payload := registration_notification_payload(v_reg_s);
    PERFORM pg_temp.check_115(
        v_payload->'participant'->>'type' = 'student'
        AND v_payload->'participant'->>'full_name' = 'Verify Student'
        AND v_payload->'contact'->>'phone_source' = 'parent_phone'
        AND v_payload->'contact'->>'phone' = '+7 701 000 00 01',
        2, 'student payload: participant + parent phone');
    PERFORM pg_temp.check_115(
        v_payload->'tournament'->>'start_time' = '14:30'
        AND v_payload->'tournament'->>'league' = 'B'
        AND v_payload->'tournament'->>'date' = '2099-12-05'
        AND (v_payload->'tournament'->>'estimated_duration_minutes')::INT = 120
        AND (v_payload->'branch'->>'id')::UUID = v_branch,
        3, 'student payload: tournament + branch');

    v_payload := registration_notification_payload(v_reg_g);
    PERFORM pg_temp.check_115(
        v_payload->'participant'->>'type' = 'guest'
        AND v_payload->'participant'->>'first_name' = 'Guest'
        AND v_payload->'contact'->>'phone_source' = 'guest_contact'
        AND v_payload->'contact'->>'phone' = '+7 702 000 00 02',
        4, 'guest payload: names + phone from guest contact');

    PERFORM pg_temp.check_115(
        registration_notification_payload(gen_random_uuid()) IS NULL,
        5, 'payload is NULL for an unknown registration');

    DELETE FROM tournament_registrations WHERE id = v_reg_g;

    SELECT snapshot INTO v_snap FROM tournament_registration_events
     WHERE seq > v_base AND event = 'cancelled' AND registration_id = v_reg_g;
    PERFORM pg_temp.check_115(v_snap IS NOT NULL, 6, 'delete logged a cancelled event');
    PERFORM pg_temp.check_115(
        v_snap->'contact'->>'phone' = '+7 702 000 00 02',
        7, 'cancelled snapshot keeps the guest phone (BEFORE DELETE)');

    v_feed := get_registration_events(v_base, 500);
    PERFORM pg_temp.check_115(
        jsonb_array_length(v_feed->'events') = 3
        AND (v_feed->>'last_seq')::BIGINT = (SELECT max(seq) FROM tournament_registration_events)
        AND (v_feed->>'has_more')::BOOLEAN = FALSE,
        8, 'feed since base: 3 events, last_seq = max seq, has_more false');
    PERFORM pg_temp.check_115(
        (SELECT bool_and((e->>'seq')::BIGINT > v_base) FROM jsonb_array_elements(v_feed->'events') e)
        AND (v_feed->'events'->0->>'seq')::BIGINT < (v_feed->'events'->1->>'seq')::BIGINT,
        9, 'feed honours since_seq and is ordered by seq');
    PERFORM pg_temp.check_115(
        (SELECT bool_and(
                    (e->>'still_registered')::BOOLEAN = ((e->>'registration_id')::UUID = v_reg_s)
                    AND e->'payload'->'contact'->>'phone' IS NOT NULL)
           FROM jsonb_array_elements(v_feed->'events') e),
        10, 'still_registered flags + every payload (incl. cancelled guest) carries a phone');

    v_feed := get_registration_events(v_base, 1);
    PERFORM pg_temp.check_115(
        jsonb_array_length(v_feed->'events') = 1 AND (v_feed->>'has_more')::BOOLEAN,
        11, 'limit 1: one event and has_more true');
    v_feed := get_registration_events((SELECT max(seq) FROM tournament_registration_events), 100);
    PERFORM pg_temp.check_115(
        jsonb_array_length(v_feed->'events') = 0
        AND (v_feed->>'last_seq')::BIGINT = (SELECT max(seq) FROM tournament_registration_events)
        AND (v_feed->>'has_more')::BOOLEAN = FALSE,
        12, 'caught up: no events, last_seq echoes since_seq');

    PERFORM pg_temp.check_115(
        NOT has_table_privilege('anon', 'public.tournament_registration_events', 'SELECT')
        AND NOT has_table_privilege('authenticated', 'public.tournament_registration_events', 'SELECT'),
        13, 'anon / authenticated have no SELECT on the events table');
    PERFORM pg_temp.check_115(
        NOT has_function_privilege('anon', 'public.get_registration_events(bigint,integer)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.get_registration_events(bigint,integer)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.registration_notification_payload(uuid)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.get_registration_events(bigint,integer)', 'EXECUTE'),
        14, 'read functions executable by service_role only');
END $$;

ROLLBACK;
