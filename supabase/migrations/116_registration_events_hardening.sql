-- Migration 116: registration events feed hardening (follow-up to 115)
--
-- 1. Poller race. seq comes from a sequence, so two concurrent registrations
--    could commit out of order (seq 6 visible while seq 5 still in flight).
--    A poller that stored last_seq = 6 would skip 5 forever. The trigger now
--    takes a transaction-scoped advisory lock before taking a seq, so event
--    writers commit in seq order. Registration volume is tiny; the lock only
--    serialises registration inserts / deletes.
--
-- 2. Branch addresses carried zero-width spaces (U+200B) pasted from a map
--    app, which showed up in WhatsApp text as "(​Улица…". Cleaned in the data
--    and stripped in registration_notification_payload so a re-paste can't
--    bring it back into messages.
--
-- Idempotent: safe to re-run. Verify with 116_registration_events_hardening_verify.sql.

BEGIN;

-- ============================================================================
-- 1. Branch address cleanup
-- ============================================================================

-- "ЖК GAGARIN PARK<U+200B>проспект…" — the zero-width space was the only separator.
UPDATE branches
   SET location = regexp_replace(location, 'PARK[\u200B-\u200D\u2060\uFEFF]+(\S)', 'PARK, \1')
 WHERE location ~ 'PARK[\u200B-\u200D\u2060\uFEFF]+\S';

UPDATE branches
   SET location = NULLIF(trim(regexp_replace(location, '[\u200B-\u200D\u2060\uFEFF]', '', 'g')), '')
 WHERE location ~ '[\u200B-\u200D\u2060\uFEFF]';

-- ============================================================================
-- 2. Payload: strip zero-width characters from the address
-- ============================================================================

CREATE OR REPLACE FUNCTION registration_notification_payload(p_registration_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    r           RECORD;
    v_is_guest  BOOLEAN;
    v_name      TEXT;
    v_first     TEXT;
    v_last      TEXT;
    v_phone     TEXT;
    v_phone_src TEXT;
BEGIN
    SELECT reg.id, reg.registered_at, reg.source, reg.student_id,
           reg.player_name, reg.display_name,
           s.student_code, s.first_name AS s_first, s.last_name AS s_last,
           s.parent_name, s.parent_phone, s.parent_email,
           gc.registration_id AS gc_id, gc.first_name AS g_first, gc.last_name AS g_last,
           gc.phone AS g_phone, gc.email AS g_email,
           t.id AS t_id, t.name AS t_name, t.league, t.tournament_date, t.start_time,
           t.time_format, t.rounds, t.status,
           b.id AS b_id, b.name AS b_name, b.location
      INTO r
      FROM tournament_registrations reg
      LEFT JOIN students s                   ON s.id = reg.student_id
      LEFT JOIN tournament_guest_contacts gc ON gc.registration_id = reg.id
      LEFT JOIN tournaments t                ON t.id = reg.tournament_id
      LEFT JOIN branches b                   ON b.id = t.branch_id
     WHERE reg.id = p_registration_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    v_is_guest := r.student_id IS NULL;

    IF NOT v_is_guest AND COALESCE(trim(r.s_first), '') <> '' THEN
        v_first := trim(r.s_first);
        v_last  := NULLIF(trim(r.s_last), '');
    ELSIF r.gc_id IS NOT NULL THEN
        v_first := NULLIF(trim(r.g_first), '');
        v_last  := NULLIF(trim(r.g_last), '');
    ELSE
        -- Split "First Last…" from the registration's own name.
        v_name  := NULLIF(trim(COALESCE(NULLIF(trim(r.display_name), ''), r.player_name)), '');
        v_first := split_part(v_name, ' ', 1);
        v_last  := NULLIF(trim(substr(v_name, length(v_first) + 1)), '');
        v_first := NULLIF(v_first, '');
    END IF;

    IF NOT v_is_guest AND COALESCE(trim(r.parent_phone), '') <> '' THEN
        v_phone := trim(r.parent_phone);  v_phone_src := 'parent_phone';
    ELSIF COALESCE(trim(r.g_phone), '') <> '' THEN
        v_phone := trim(r.g_phone);       v_phone_src := 'guest_contact';
    END IF;

    RETURN jsonb_build_object(
        'registration_id', r.id,
        'registered_at',   r.registered_at,
        'source',          r.source,
        'participant', jsonb_build_object(
            'type',         CASE WHEN v_is_guest THEN 'guest' ELSE 'student' END,
            'student_id',   r.student_id,
            'student_code', r.student_code,
            'first_name',   v_first,
            'last_name',    v_last,
            'full_name',    NULLIF(trim(concat_ws(' ', v_first, v_last)), ''),
            'parent_name',  r.parent_name),
        'contact', jsonb_build_object(
            'phone',        v_phone,
            'phone_source', v_phone_src,
            'email',        CASE WHEN v_is_guest THEN r.g_email ELSE r.parent_email END),
        'tournament', jsonb_build_object(
            'id',          r.t_id,
            'name',        r.t_name,
            'league',      r.league,
            'date',        r.tournament_date,
            'start_time',  to_char(r.start_time, 'HH24:MI'),
            'time_format', r.time_format,
            'rounds',      r.rounds,
            'status',      r.status,
            'estimated_duration_minutes', 120),
        'branch', jsonb_build_object(
            'id',      r.b_id,
            'name',    r.b_name,
            'address', NULLIF(trim(regexp_replace(r.location, '[\u200B-\u200D\u2060\uFEFF]', '', 'g')), ''))
    );
END;
$$;

-- ============================================================================
-- 3. Trigger: serialise event writers (seq order = commit order)
-- ============================================================================

CREATE OR REPLACE FUNCTION tg_tournament_registration_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Serialise event writers until COMMIT so seq order = commit order: a
    -- poller can never see seq N+1 while seq N is still uncommitted.
    PERFORM pg_advisory_xact_lock(hashtext('tournament_registration_events'));

    IF TG_OP = 'INSERT' THEN
        INSERT INTO tournament_registration_events
            (event, registration_id, tournament_id, student_id, source, snapshot)
        VALUES
            ('created', NEW.id, NEW.tournament_id, NEW.student_id, NEW.source,
             jsonb_build_object('registered_at', NEW.registered_at, 'player_name', NEW.player_name));
        RETURN NEW;
    END IF;

    INSERT INTO tournament_registration_events
        (event, registration_id, tournament_id, student_id, source, snapshot)
    VALUES
        ('cancelled', OLD.id, OLD.tournament_id, OLD.student_id, OLD.source,
         registration_notification_payload(OLD.id));
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION registration_notification_payload(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION registration_notification_payload(UUID) TO service_role;
REVOKE ALL ON FUNCTION tg_tournament_registration_events() FROM PUBLIC, anon, authenticated;

COMMIT;
