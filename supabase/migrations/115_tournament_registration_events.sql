-- Migration 115: tournament registration events feed (WhatsApp confirmations)
--
-- PRD_REGISTRATION_EVENTS.md.
--
-- WHY
-- ---
-- An external agent (Chess Empire API key, via tournaments-api) sends a
-- WhatsApp confirmation for every new tournament registration and every
-- cancellation — students AND guests, site AND admin. It needs ONE call that
-- returns every change since its last poll with everything needed to write
-- the message.
--
-- WHAT
-- ----
--   * tournament_registration_events — append-only feed, one row per
--     registration INSERT ('created') or DELETE ('cancelled'), ordered by seq.
--     No backfill: the feed starts empty and consumers start at seq 0.
--   * registration_notification_payload(id) — participant, contact phone,
--     tournament (league = "group"), branch + address for a LIVE registration;
--     NULL when the row does not exist.
--   * tg_tournament_registration_events — AFTER INSERT logs 'created';
--     BEFORE DELETE logs 'cancelled' with the full payload as snapshot (BEFORE
--     so the guest contact row, which cascades from the registration, is still
--     readable). On a cascade from a tournament / student delete the parent
--     row is already gone, so those snapshot fields are NULL.
--   * get_registration_events(since_seq, limit) — the polling call:
--     {events, last_seq, has_more}; payload is the live payload, else the
--     cancelled snapshot, else the event's own snapshot.
--
-- Access: service_role only (tournaments-api). RLS on with no policies and
-- every privilege revoked from anon / authenticated.
--
-- Idempotent: safe to re-run. File only — Alex reviews and applies.
-- Verify with 115_tournament_registration_events_verify.sql.

BEGIN;

-- ============================================================================
-- 1. Events table
-- ============================================================================

CREATE TABLE IF NOT EXISTS tournament_registration_events (
    seq             BIGSERIAL PRIMARY KEY,
    event           TEXT NOT NULL CHECK (event IN ('created', 'cancelled')),
    registration_id UUID NOT NULL,
    tournament_id   UUID,
    student_id      UUID,
    source          TEXT,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    snapshot        JSONB
);

CREATE INDEX IF NOT EXISTS tournament_registration_events_registration_idx
    ON tournament_registration_events (registration_id);

ALTER TABLE tournament_registration_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON tournament_registration_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE tournament_registration_events_seq_seq FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Notification payload for one live registration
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
            'address', r.location)
    );
END;
$$;

-- ============================================================================
-- 3. Trigger: log created / cancelled
-- ============================================================================

CREATE OR REPLACE FUNCTION tg_tournament_registration_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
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

DROP TRIGGER IF EXISTS trg_tournament_registration_events_ins ON tournament_registrations;
CREATE TRIGGER trg_tournament_registration_events_ins
    AFTER INSERT ON tournament_registrations
    FOR EACH ROW EXECUTE FUNCTION tg_tournament_registration_events();

DROP TRIGGER IF EXISTS trg_tournament_registration_events_del ON tournament_registrations;
CREATE TRIGGER trg_tournament_registration_events_del
    BEFORE DELETE ON tournament_registrations
    FOR EACH ROW EXECUTE FUNCTION tg_tournament_registration_events();

-- ============================================================================
-- 4. Polling feed
-- ============================================================================

CREATE OR REPLACE FUNCTION get_registration_events(
    p_since_seq BIGINT DEFAULT 0,
    p_limit     INT    DEFAULT 100
) RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_since  BIGINT := GREATEST(COALESCE(p_since_seq, 0), 0);
    v_limit  INT    := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
    v_events JSONB;
    v_last   BIGINT;
    v_more   BOOLEAN;
BEGIN
    SELECT COALESCE(jsonb_agg(
               jsonb_build_object(
                   'seq',              e.seq,
                   'event',            e.event,
                   'occurred_at',      e.occurred_at,
                   'registration_id',  e.registration_id,
                   'still_registered', EXISTS (SELECT 1 FROM tournament_registrations reg
                                                WHERE reg.id = e.registration_id),
                   'payload', COALESCE(
                       registration_notification_payload(e.registration_id),
                       (SELECT c.snapshot FROM tournament_registration_events c
                         WHERE c.registration_id = e.registration_id
                           AND c.event = 'cancelled'
                         ORDER BY c.seq DESC LIMIT 1),
                       e.snapshot))
               ORDER BY e.seq), '[]'::jsonb),
           max(e.seq)
      INTO v_events, v_last
      FROM (SELECT * FROM tournament_registration_events
             WHERE seq > v_since
             ORDER BY seq
             LIMIT v_limit) e;

    v_last := COALESCE(v_last, v_since);
    v_more := EXISTS (SELECT 1 FROM tournament_registration_events WHERE seq > v_last);

    RETURN jsonb_build_object('events', v_events, 'last_seq', v_last, 'has_more', v_more);
END;
$$;

-- ============================================================================
-- 5. Grants — service_role only
-- ============================================================================

REVOKE ALL ON FUNCTION registration_notification_payload(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION registration_notification_payload(UUID) TO service_role;

REVOKE ALL ON FUNCTION get_registration_events(BIGINT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_registration_events(BIGINT, INT) TO service_role;

REVOKE ALL ON FUNCTION tg_tournament_registration_events() FROM PUBLIC, anon, authenticated;

COMMIT;
