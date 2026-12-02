-- Migration 111: transfer a student between day-groups, carrying marks over
--
-- PRD_ATTENDANCE_TRANSFER.md (P1). Numbered 111 because 108-110 are taken in
-- supabase/migrations (the PRD's "next = 108" predates them).
--
-- WHY
-- ---
-- Moving a student e.g. Mon-Wed -> Tue-Thu used to be delete + re-add. The
-- marks survived but became invisible: the delete hides the Mon-Wed row from
-- the displayed month, and the Tue-Thu table only loads schedule_type='tue_thu'
-- rows on Tue/Thu dates. Coaches re-entered every mark by hand.
--
-- WHAT
-- ----
--   * attendance_transfers / attendance_transfer_marks — an audit log of every
--     transfer and every moved mark (drives undo).
--   * transfer_student_schedule(...) — maps the displayed month's source marks
--     onto the target schedule's free dates (source mark i -> target date i;
--     unpaired marks = overflow, left untouched) and MOVES them (UPDATE, never
--     copy — reports count every row). Unless p_marks_only, also adds the
--     student to the target slot (move_student_slot_manual) and hides every
--     source chain (hide_student_versioned) from this month, or from next month
--     when overflow marks must stay visible in the old table. p_dry_run returns
--     the mapping and writes nothing.
--   * undo_attendance_transfer(id) — moves logged marks back (skipping keys
--     that are occupied again) and, for 'full' transfers, re-adds the student
--     to the first source chain and hides them from the target slot.
--   * get_pending_mark_transfer(...) — for the delete + re-add flow: schedules
--     the student was hidden from this month that still hold marks.
--
-- Assignment rows are only written through move_student_slot_manual /
-- hide_student_versioned (migration 081 sentinel). No student_slot_exclusions
-- are created; active exclusions on the slot the student lands in are
-- deactivated, same as the add flow.
--
-- Idempotent. File only — Alex reviews and applies. Verify with
-- 111_attendance_transfer_verify.sql.

BEGIN;

-- ============================================================================
-- 1. Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS attendance_transfers (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id         UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  branch_id          UUID NOT NULL,
  from_schedule      TEXT NOT NULL,
  from_chains        JSONB NOT NULL DEFAULT '[]'::jsonb,
  to_schedule        TEXT NOT NULL,
  to_slot_index      INT,
  to_logical_slot_id UUID,
  to_coach_id        UUID,
  month              DATE NOT NULL,
  moved_count        INT NOT NULL DEFAULT 0,
  overflow_count     INT NOT NULL DEFAULT 0,
  mode               TEXT NOT NULL CHECK (mode IN ('full', 'marks_only')),
  created_by         UUID DEFAULT auth.uid(),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  undone_at          TIMESTAMPTZ,
  undone_by          UUID
);

CREATE INDEX IF NOT EXISTS idx_attendance_transfers_student
  ON attendance_transfers (student_id, month);

CREATE TABLE IF NOT EXISTS attendance_transfer_marks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id       UUID NOT NULL REFERENCES attendance_transfers(id) ON DELETE CASCADE,
  attendance_id     UUID NOT NULL,
  from_date         DATE NOT NULL,
  from_schedule     TEXT NOT NULL,
  from_time_slot_id UUID,
  to_date           DATE NOT NULL,
  to_schedule       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_transfer_marks_transfer
  ON attendance_transfer_marks (transfer_id);

-- RLS: readable by any dashboard user; no direct write policies — all writes go
-- through the SECURITY DEFINER functions below.
ALTER TABLE attendance_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_transfer_marks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON attendance_transfers, attendance_transfer_marks FROM anon;
GRANT SELECT ON attendance_transfers, attendance_transfer_marks TO authenticated;

DROP POLICY IF EXISTS "Dashboard users read attendance transfers" ON attendance_transfers;
CREATE POLICY "Dashboard users read attendance transfers"
  ON attendance_transfers FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = auth.uid()));

DROP POLICY IF EXISTS "Dashboard users read attendance transfer marks" ON attendance_transfer_marks;
CREATE POLICY "Dashboard users read attendance transfer marks"
  ON attendance_transfer_marks FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = auth.uid()));

-- ============================================================================
-- 2. Helpers
-- ============================================================================

-- Weekday sets per schedule (extract(dow): Sunday = 0). Mirrors
-- getScheduleDates in admin-v2.js. NULL = unknown schedule.
CREATE OR REPLACE FUNCTION attendance_transfer_weekdays(p_schedule TEXT)
RETURNS INT[]
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE p_schedule
    WHEN 'mon_wed'     THEN ARRAY[1, 3]
    WHEN 'mon_wed_fri' THEN ARRAY[1, 3, 5]
    WHEN 'tue_thu'     THEN ARRAY[2, 4]
    WHEN 'wed_fri'     THEN ARRAY[3, 5]
    WHEN 'sat_sun'     THEN ARRAY[0, 6]
    WHEN 'mon_fri'     THEN ARRAY[1, 2, 3, 4, 5]
  END
$$;

-- Mirrors the attendance write RLS: admin/coach role or can_edit_students.
CREATE OR REPLACE FUNCTION attendance_transfer_assert_permission()
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM user_roles ur
    WHERE ur.user_id = auth.uid()
      AND (ur.role IN ('admin', 'coach') OR ur.can_edit_students = TRUE)
  ) THEN
    RAISE EXCEPTION 'attendance transfer: permission denied' USING ERRCODE = '42501';
  END IF;
END
$$;

-- ============================================================================
-- 3. transfer_student_schedule
-- ============================================================================

CREATE OR REPLACE FUNCTION transfer_student_schedule(
  p_student_id         UUID,
  p_branch_id          UUID,
  p_from_schedule      TEXT,
  p_from_chains        JSONB,
  p_to_schedule        TEXT,
  p_to_slot_index      INT,
  p_to_logical_slot_id UUID,
  p_to_coach_id        UUID,
  p_month              DATE,
  p_dry_run            BOOLEAN DEFAULT FALSE,
  p_marks_only         BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month     DATE;
  v_next      DATE;
  v_to_days   INT[];
  v_moved     JSONB;
  v_overflow  JSONB;
  v_moved_n   INT;
  v_over_n    INT;
  v_transfer  UUID;
  v_mark      JSONB;
  v_chain     JSONB;
  v_old_tsid  UUID;
  v_hide_from DATE;
BEGIN
  PERFORM attendance_transfer_assert_permission();

  IF p_student_id IS NULL OR p_branch_id IS NULL OR p_month IS NULL THEN
    RAISE EXCEPTION 'transfer_student_schedule: p_student_id, p_branch_id and p_month are required';
  END IF;
  IF p_from_schedule IS NOT DISTINCT FROM p_to_schedule THEN
    RAISE EXCEPTION 'transfer_student_schedule: source and target schedule are the same (%)', p_to_schedule;
  END IF;
  IF attendance_transfer_weekdays(p_from_schedule) IS NULL THEN
    RAISE EXCEPTION 'transfer_student_schedule: unknown source schedule %', p_from_schedule;
  END IF;
  v_to_days := attendance_transfer_weekdays(p_to_schedule);
  IF v_to_days IS NULL THEN
    RAISE EXCEPTION 'transfer_student_schedule: unknown target schedule %', p_to_schedule;
  END IF;
  IF NOT p_dry_run AND NOT p_marks_only AND p_to_slot_index IS NULL THEN
    RAISE EXCEPTION 'transfer_student_schedule: p_to_slot_index is required for a full transfer';
  END IF;

  v_month := date_trunc('month', p_month)::DATE;
  v_next  := (v_month + INTERVAL '1 month')::DATE;

  -- Mapping (read-only): source mark i -> free target date i.
  WITH src AS (
    SELECT a.id, a.status, a.attendance_date,
           row_number() OVER (ORDER BY a.attendance_date, a.created_at, a.id) AS rn
    FROM attendance a
    WHERE a.student_id      = p_student_id
      AND a.branch_id       = p_branch_id
      AND a.schedule_type   = p_from_schedule
      AND a.attendance_date >= v_month
      AND a.attendance_date <  v_next
  ),
  tgt AS (
    SELECT d::DATE AS to_date, row_number() OVER (ORDER BY d) AS rn
    FROM generate_series(v_month, v_next - 1, INTERVAL '1 day') AS d
    WHERE extract(dow FROM d)::INT = ANY (v_to_days)
      AND NOT EXISTS (
        SELECT 1 FROM attendance x
        WHERE x.student_id      = p_student_id
          AND x.schedule_type   = p_to_schedule
          AND x.attendance_date = d::DATE)
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'attendance_id', src.id, 'status', src.status,
      'from_date', src.attendance_date, 'to_date', tgt.to_date) ORDER BY src.rn)
      FILTER (WHERE tgt.to_date IS NOT NULL), '[]'::jsonb),
    COALESCE(jsonb_agg(jsonb_build_object(
      'attendance_id', src.id, 'status', src.status,
      'from_date', src.attendance_date) ORDER BY src.rn)
      FILTER (WHERE tgt.to_date IS NULL), '[]'::jsonb)
  INTO v_moved, v_overflow
  FROM src LEFT JOIN tgt ON tgt.rn = src.rn;

  v_moved_n := jsonb_array_length(v_moved);
  v_over_n  := jsonb_array_length(v_overflow);

  -- Dry run: preview only, nothing written.
  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'moved', v_moved, 'overflow', v_overflow,
      'moved_count', v_moved_n, 'overflow_count', v_over_n);
  END IF;

  -- a. Add to the target slot (first-time add semantics).
  IF NOT p_marks_only THEN
    PERFORM move_student_slot_manual(
      p_student_id, p_branch_id, p_to_schedule, p_to_slot_index,
      p_to_logical_slot_id, NULL, NULL, p_to_coach_id, v_month);
  END IF;

  -- b. Landing in a slot clears its active exclusions (same as the add flow).
  IF p_to_logical_slot_id IS NOT NULL OR p_to_slot_index IS NOT NULL THEN
    UPDATE student_slot_exclusions e
       SET active = FALSE
     WHERE e.student_id    = p_student_id
       AND e.branch_id     = p_branch_id
       AND e.schedule_type = p_to_schedule
       AND e.active
       AND ( (p_to_logical_slot_id IS NOT NULL AND e.logical_slot_id = p_to_logical_slot_id)
          OR (p_to_logical_slot_id IS NULL     AND e.time_slot_index = p_to_slot_index) );
  END IF;

  -- c. Header, then move each mark (keep id/status/notes/created_by/time_slot).
  INSERT INTO attendance_transfers
    (student_id, branch_id, from_schedule, from_chains, to_schedule, to_slot_index,
     to_logical_slot_id, to_coach_id, month, moved_count, overflow_count, mode)
  VALUES
    (p_student_id, p_branch_id, p_from_schedule, COALESCE(p_from_chains, '[]'::jsonb),
     p_to_schedule, p_to_slot_index, p_to_logical_slot_id, p_to_coach_id, v_month,
     v_moved_n, v_over_n, CASE WHEN p_marks_only THEN 'marks_only' ELSE 'full' END)
  RETURNING id INTO v_transfer;

  FOR v_mark IN SELECT * FROM jsonb_array_elements(v_moved) LOOP
    SELECT a.time_slot_id INTO v_old_tsid
      FROM attendance a WHERE a.id = (v_mark->>'attendance_id')::UUID
      FOR UPDATE;

    UPDATE attendance
       SET attendance_date = (v_mark->>'to_date')::DATE,
           schedule_type   = p_to_schedule,
           time_slot_id    = p_to_logical_slot_id,
           updated_at      = NOW()
     WHERE id = (v_mark->>'attendance_id')::UUID;

    INSERT INTO attendance_transfer_marks
      (transfer_id, attendance_id, from_date, from_schedule, from_time_slot_id, to_date, to_schedule)
    VALUES
      (v_transfer, (v_mark->>'attendance_id')::UUID, (v_mark->>'from_date')::DATE,
       p_from_schedule, v_old_tsid, (v_mark->>'to_date')::DATE, p_to_schedule);
  END LOOP;

  -- d. Hide every source chain. Overflow marks stay visible in the old table
  --    this month, so the hide then starts next month.
  IF NOT p_marks_only THEN
    v_hide_from := CASE WHEN v_over_n = 0 THEN v_month ELSE v_next END;
    FOR v_chain IN SELECT * FROM jsonb_array_elements(COALESCE(p_from_chains, '[]'::jsonb)) LOOP
      PERFORM hide_student_versioned(
        p_student_id, p_branch_id, p_from_schedule,
        (v_chain->>'index')::INT, v_hide_from,
        NULLIF(v_chain->>'logical', '')::UUID);
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'transfer_id', v_transfer,
    'moved', v_moved, 'overflow', v_overflow,
    'moved_count', v_moved_n, 'overflow_count', v_over_n);
END
$$;

-- ============================================================================
-- 4. undo_attendance_transfer
-- ============================================================================

CREATE OR REPLACE FUNCTION undo_attendance_transfer(p_transfer_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t        attendance_transfers;
  v_m        attendance_transfer_marks;
  v_slot     TEXT;
  v_chain    JSONB;
  v_restored INT := 0;
  v_skipped  INT := 0;
BEGIN
  PERFORM attendance_transfer_assert_permission();

  SELECT * INTO v_t FROM attendance_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'undo_attendance_transfer: transfer % not found', p_transfer_id;
  END IF;
  IF v_t.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'undo_attendance_transfer: transfer % was already undone', p_transfer_id;
  END IF;

  FOR v_m IN
    SELECT * FROM attendance_transfer_marks WHERE transfer_id = p_transfer_id ORDER BY from_date
  LOOP
    -- Only marks still where the transfer put them.
    SELECT a.time_slot INTO v_slot
      FROM attendance a
     WHERE a.id = v_m.attendance_id
       AND a.attendance_date = v_m.to_date
       AND a.schedule_type   = v_m.to_schedule
       FOR UPDATE;
    IF NOT FOUND THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    -- The original key was re-used meanwhile: leave this mark where it is.
    IF EXISTS (
      SELECT 1 FROM attendance x
      WHERE x.student_id      = v_t.student_id
        AND x.attendance_date = v_m.from_date
        AND x.schedule_type   = v_m.from_schedule
        AND x.time_slot IS NOT DISTINCT FROM v_slot
        AND x.id <> v_m.attendance_id
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    UPDATE attendance
       SET attendance_date = v_m.from_date,
           schedule_type   = v_m.from_schedule,
           time_slot_id    = v_m.from_time_slot_id,
           updated_at      = NOW()
     WHERE id = v_m.attendance_id;
    v_restored := v_restored + 1;
  END LOOP;

  -- Full transfer: put the student back in the first source chain (this also
  -- clears the transfer's future hides on that chain) and hide them from the
  -- target slot. The two calls are separate because move_student_slot_manual
  -- hides its p_from_* slot within the SAME day-group, while the target slot
  -- lives in to_schedule.
  IF v_t.mode = 'full' THEN
    v_chain := v_t.from_chains->0;
    IF v_chain IS NOT NULL THEN
      PERFORM move_student_slot_manual(
        v_t.student_id, v_t.branch_id, v_t.from_schedule,
        (v_chain->>'index')::INT, NULLIF(v_chain->>'logical', '')::UUID,
        NULL, NULL, NULL, v_t.month);

      UPDATE student_slot_exclusions e
         SET active = FALSE
       WHERE e.student_id    = v_t.student_id
         AND e.branch_id     = v_t.branch_id
         AND e.schedule_type = v_t.from_schedule
         AND e.active
         AND ( (NULLIF(v_chain->>'logical', '') IS NOT NULL
                AND e.logical_slot_id = NULLIF(v_chain->>'logical', '')::UUID)
            OR (NULLIF(v_chain->>'logical', '') IS NULL
                AND e.time_slot_index = (v_chain->>'index')::INT) );
    END IF;

    PERFORM hide_student_versioned(
      v_t.student_id, v_t.branch_id, v_t.to_schedule,
      v_t.to_slot_index, v_t.month, v_t.to_logical_slot_id);
  END IF;

  UPDATE attendance_transfers
     SET undone_at = NOW(), undone_by = auth.uid()
   WHERE id = p_transfer_id;

  RETURN jsonb_build_object('restored', v_restored, 'skipped', v_skipped);
END
$$;

-- ============================================================================
-- 5. get_pending_mark_transfer — delete + re-add detection (P3)
-- ============================================================================

CREATE OR REPLACE FUNCTION get_pending_mark_transfer(
  p_student_id  UUID,
  p_branch_id   UUID,
  p_to_schedule TEXT,
  p_month       DATE
) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month  DATE := date_trunc('month', p_month)::DATE;
  v_result JSONB;
BEGIN
  PERFORM attendance_transfer_assert_permission();

  SELECT COALESCE(jsonb_agg(jsonb_build_object('schedule', s.schedule_type, 'mark_count', s.cnt)
                            ORDER BY s.schedule_type), '[]'::jsonb)
    INTO v_result
    FROM (
      SELECT a.schedule_type, count(*)::INT AS cnt
      FROM attendance a
      WHERE a.student_id      = p_student_id
        AND a.branch_id       = p_branch_id
        AND a.schedule_type  <> p_to_schedule
        AND a.attendance_date >= v_month
        AND a.attendance_date <  (v_month + INTERVAL '1 month')::DATE
        AND EXISTS (
          SELECT 1 FROM student_time_slot_assignments sa
          WHERE sa.student_id     = p_student_id
            AND sa.branch_id      = p_branch_id
            AND sa.schedule_type  = a.schedule_type
            AND sa.hidden         = TRUE
            AND sa.effective_from = v_month)
      GROUP BY a.schedule_type
    ) s;

  RETURN v_result;
END
$$;

-- ============================================================================
-- 6. Grants
-- ============================================================================

REVOKE ALL ON FUNCTION attendance_transfer_assert_permission() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION transfer_student_schedule(UUID, UUID, TEXT, JSONB, TEXT, INT, UUID, UUID, DATE, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION undo_attendance_transfer(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION get_pending_mark_transfer(UUID, UUID, TEXT, DATE) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION attendance_transfer_assert_permission() TO authenticated;
GRANT EXECUTE ON FUNCTION transfer_student_schedule(UUID, UUID, TEXT, JSONB, TEXT, INT, UUID, UUID, DATE, BOOLEAN, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION undo_attendance_transfer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION get_pending_mark_transfer(UUID, UUID, TEXT, DATE) TO authenticated;

COMMENT ON TABLE attendance_transfers IS
  'Migration 111: one row per schedule transfer (PRD_ATTENDANCE_TRANSFER.md). Written only by transfer_student_schedule / undo_attendance_transfer.';
COMMENT ON TABLE attendance_transfer_marks IS
  'Migration 111: one row per attendance mark moved by a transfer — the original date/schedule/time_slot_id, used by undo_attendance_transfer.';
COMMENT ON FUNCTION transfer_student_schedule IS
  'Migration 111: move a student between day-groups for a month, carrying marks over (source mark i -> free target date i; overflow untouched). p_dry_run previews without writing; p_marks_only skips the slot add/hide.';
COMMENT ON FUNCTION undo_attendance_transfer IS
  'Migration 111: revert a transfer — move logged marks back (skip occupied keys) and, for full transfers, restore the first source chain and hide the target slot.';
COMMENT ON FUNCTION get_pending_mark_transfer IS
  'Migration 111: schedules (same branch, not p_to_schedule) the student was hidden from in p_month that still hold marks that month — [{schedule, mark_count}].';

COMMIT;
