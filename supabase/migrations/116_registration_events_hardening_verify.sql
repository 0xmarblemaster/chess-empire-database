-- Migration 116 verification — writes test rows inside BEGIN … ROLLBACK, so
-- nothing persists. Raises on the first failed check; otherwise prints one
-- 'OK n/N: …' NOTICE per check.

BEGIN;

CREATE FUNCTION pg_temp.check_116(p_ok BOOLEAN, p_n INT, p_msg TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %/5: %', p_n, p_msg;
    END IF;
    RAISE NOTICE 'OK %/5: %', p_n, p_msg;
END;
$$;

DO $$
DECLARE
    v_branch UUID;
    v_tour   UUID;
    v_reg    UUID;
BEGIN
    PERFORM pg_temp.check_116(
        NOT EXISTS (SELECT 1 FROM branches WHERE location ~ '[​-‍⁠﻿]'),
        1, 'no branch address contains zero-width characters');
    PERFORM pg_temp.check_116(
        pg_get_functiondef('tg_tournament_registration_events()'::regprocedure)
            ~ 'pg_advisory_xact_lock\(hashtext\(''tournament_registration_events''\)\)',
        2, 'event trigger serialises writers with an xact advisory lock');

    SELECT id INTO v_branch FROM branches ORDER BY name LIMIT 1;
    UPDATE branches SET location = E'​  Test street, 1​' WHERE id = v_branch;
    INSERT INTO tournaments (branch_id, name, league, tournament_date, start_time, rounds)
    VALUES (v_branch, '116 verify', 'C', current_date + 7, '17:00', 5)
    RETURNING id INTO v_tour;
    INSERT INTO tournament_registrations (tournament_id, player_name, source)
    VALUES (v_tour, 'Verify Kid', 'web')
    RETURNING id INTO v_reg;

    PERFORM pg_temp.check_116(
        registration_notification_payload(v_reg)->'branch'->>'address' = 'Test street, 1',
        3, 'payload strips zero-width characters and trims the address');
    PERFORM pg_temp.check_116(
        EXISTS (SELECT 1 FROM pg_locks
                 WHERE locktype = 'advisory' AND pid = pg_backend_pid()
                   AND objid = hashtext('tournament_registration_events')::oid),
        4, 'registering holds the advisory lock until commit');
    PERFORM pg_temp.check_116(
        NOT has_function_privilege('anon', 'public.registration_notification_payload(uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.registration_notification_payload(uuid)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.registration_notification_payload(uuid)', 'EXECUTE'),
        5, 'payload function still executable by service_role only');
END $$;

ROLLBACK;
