-- Migration 112: attendance transfer v2 — across coaches and branches
--
-- PRD_ATTENDANCE_TRANSFER_V2.md (P1). Builds on 111 (live in prod).
--
-- WHY
-- ---
-- transfer_student_schedule (111) moves a student between day-groups of ONE
-- branch and never touches students.coach_id / students.branch_id. Every coach
-- table lists only students whose coach_id is that coach (Halyk excepted), so a
-- cross-coach pick hid the student from both tables, and a branch move was not
-- possible at all. Coach/branch changes made from the profile left the month's
-- marks behind.
--
-- WHAT
-- ----
--   * attendance_transfers: from_branch_id / to_branch_id / from_coach_id
--     (to_coach_id exists since 111). NULL on v1 rows; to_branch_id IS NOT NULL
--     marks a v2 row. attendance_transfer_marks: from_branch_id / to_branch_id
--     per mark so undo restores (branch, schedule, date) exactly.
--   * attendance_transfer_run(...) — the shared engine (not granted to clients).
--     Same mapping as 111: same day-group -> marks keep their dates (only
--     branch_id / time_slot_id change); different day-groups -> source mark i ->
--     free target date i, unpaired marks = overflow, left untouched. The
--     attendance unique key (student, date, schedule_type, time_slot) has no
--     branch, so occupied target dates are excluded across branches and a move
--     never creates a duplicate.
--   * transfer_student_v2(...) — permission, validation, then the engine. A
--     full transfer also sets students.coach_id / branch_id when they change
--     (the profile save writes only these two columns; coach_branches is a
--     per-coach junction and is not touched). Marks-only (after a profile save
--     already moved the student) never touches the student row.
--   * transfer_student_schedule — v1 signature and behaviour, now a thin
--     wrapper over the engine (same branch, student row untouched).
--   * undo_attendance_transfer — also restores mark branches and, for v2 full
--     transfers, the student's coach/branch; refuses when either was changed
--     again since.
--   * get_pending_mark_transfer — also finds marks left in another branch.
--
-- Permission: a transfer that keeps the student's coach and branch needs
-- attendance_transfer_assert_permission() (111, mirrors the attendance RLS). A
-- coach or branch change mirrors the students UPDATE RLS the profile save runs
-- under: admin, or can_edit_students with no coach scope or scoped to the
-- student's current coach.
--
-- Idempotent. File only — Alex reviews and applies after 111. Verify with
-- 112_attendance_transfer_v2_verify.sql.

BEGIN;

-- ============================================================================
-- 1. Columns
-- ============================================================================

ALTER TABLE attendance_transfers
  ADD COLUMN IF NOT EXISTS from_branch_id UUID,
  ADD COLUMN IF NOT EXISTS to_branch_id   UUID,
  ADD COLUMN IF NOT EXISTS from_coach_id  UUID,
  ADD COLUMN IF NOT EXISTS to_coach_id    UUID;

ALTER TABLE attendance_transfer_marks
  ADD COLUMN IF NOT EXISTS from_branch_id UUID,
  ADD COLUMN IF NOT EXISTS to_branch_id   UUID;

-- ============================================================================
-- 2. Placement permission (coach / branch change)
-- ============================================================================

-- Mirrors the students UPDATE policy ("Authorized users can update students").
CREATE OR REPLACE FUNCTION attendance_transfer_assert_placement_permission(p_student_id UUID)
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM user_roles ur, students s
    WHERE ur.user_id = auth.uid()
      AND s.id = p_student_id
      AND ( ur.role = 'admin'
         OR (ur.can_edit_students = TRUE AND ur.coach_id IS NULL)
         OR (ur.can_edit_students = TRUE AND s.coach_id = ur.coach_id) )
  ) THEN
    RAISE EXCEPTION 'attendance transfer: changing coach or branch is not permitted' USING ERRCODE = '42501';
  END IF;
END
$$;

-- ============================================================================
-- 3. attendance_transfer_run — shared engine
-- ============================================================================
-- Callers check permission first. p_set_placement = TRUE for v2: logs the
-- branch/coach columns and, on a full transfer, sets students.coach_id /
-- branch_id to the target. p_fn prefixes error messages with the caller name.

CREATE OR REPLACE FUNCTION attendance_transfer_run(
  p_fn                 TEXT,
  p_student_id         UUID,
  p_from_branch_id     UUID,
  p_from_schedule      TEXT,
  p_from_chains        JSONB,
  p_to_branch_id       UUID,
  p_to_schedule        TEXT,
  p_to_slot_index      INT,
  p_to_logical_slot_id UUID,
  p_to_coach_id        UUID,
  p_set_placement      BOOLEAN,
  p_month              DATE,
  p_dry_run            BOOLEAN,
  p_marks_only         BOOLEAN
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month       DATE;
  v_next        DATE;
  v_to_days     INT[];
  v_moved       JSONB;
  v_overflow    JSONB;
  v_moved_n     INT;
  v_over_n      INT;
  v_transfer    UUID;
  v_mark        JSONB;
  v_chain       JSONB;
  v_old_tsid    UUID;
  v_hide_from   DATE;
  v_from_coach  UUID;
  v_set_coach   BOOLEAN := FALSE;
  v_set_branch  BOOLEAN := FALSE;
BEGIN
  IF attendance_transfer_weekdays(p_from_schedule) IS NULL THEN
    RAISE EXCEPTION '%: unknown source schedule %', p_fn, p_from_schedule;
  END IF;
  v_to_days := attendance_transfer_weekdays(p_to_schedule);
  IF v_to_days IS NULL THEN
    RAISE EXCEPTION '%: unknown target schedule %', p_fn, p_to_schedule;
  END IF;
  IF NOT p_dry_run AND NOT p_marks_only AND p_to_slot_index IS NULL THEN
    RAISE EXCEPTION '%: p_to_slot_index is required for a full transfer', p_fn;
  END IF;

  v_month := date_trunc('month', p_month)::DATE;
  v_next  := (v_month + INTERVAL '1 month')::DATE;

  -- Mapping (read-only).
  IF p_from_schedule = p_to_schedule THEN
    -- Same day-group: every mark keeps its date (same unique key, no collision).
    SELECT
      COALESCE(jsonb_agg(jsonb_build_object(
        'attendance_id', a.id, 'status', a.status,
        'from_date', a.attendance_date, 'to_date', a.attendance_date)
        ORDER BY a.attendance_date, a.created_at, a.id), '[]'::jsonb),
      '[]'::jsonb
    INTO v_moved, v_overflow
    FROM attendance a
    WHERE a.student_id      = p_student_id
      AND a.branch_id       = p_from_branch_id
      AND a.schedule_type   = p_from_schedule
      AND a.attendance_date >= v_month
      AND a.attendance_date <  v_next;
  ELSE
    -- Source mark i -> free target date i (111). "Free" ignores branch: the
    -- unique key has none, so any branch's mark on that date blocks it.
    WITH src AS (
      SELECT a.id, a.status, a.attendance_date,
             row_number() OVER (ORDER BY a.attendance_date, a.created_at, a.id) AS rn
      FROM attendance a
      WHERE a.student_id      = p_student_id
        AND a.branch_id       = p_from_branch_id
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
  END IF;

  v_moved_n := jsonb_array_length(v_moved);
  v_over_n  := jsonb_array_length(v_overflow);

  -- Dry run: preview only, nothing written.
  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'moved', v_moved, 'overflow', v_overflow,
      'moved_count', v_moved_n, 'overflow_count', v_over_n);
  END IF;

  IF p_set_placement THEN
    SELECT s.coach_id INTO v_from_coach FROM students s WHERE s.id = p_student_id FOR UPDATE;
    IF NOT p_marks_only THEN
      v_set_coach  := v_from_coach IS DISTINCT FROM p_to_coach_id;
      v_set_branch := p_from_branch_id IS DISTINCT FROM p_to_branch_id;
    END IF;
  END IF;

  -- a. Header, then move each mark (keep id/status/notes/created_by/time_slot).
  INSERT INTO attendance_transfers
    (student_id, branch_id, from_schedule, from_chains, to_schedule, to_slot_index,
     to_logical_slot_id, to_coach_id, month, moved_count, overflow_count, mode,
     from_branch_id, to_branch_id, from_coach_id)
  VALUES
    (p_student_id, p_from_branch_id, p_from_schedule, COALESCE(p_from_chains, '[]'::jsonb),
     p_to_schedule, p_to_slot_index, p_to_logical_slot_id, p_to_coach_id, v_month,
     v_moved_n, v_over_n, CASE WHEN p_marks_only THEN 'marks_only' ELSE 'full' END,
     CASE WHEN p_set_placement THEN p_from_branch_id END,
     CASE WHEN p_set_placement THEN p_to_branch_id END,
     v_from_coach)
  RETURNING id INTO v_transfer;

  FOR v_mark IN SELECT * FROM jsonb_array_elements(v_moved) LOOP
    SELECT a.time_slot_id INTO v_old_tsid
      FROM attendance a WHERE a.id = (v_mark->>'attendance_id')::UUID
      FOR UPDATE;

    UPDATE attendance
       SET attendance_date = (v_mark->>'to_date')::DATE,
           schedule_type   = p_to_schedule,
           branch_id       = p_to_branch_id,
           time_slot_id    = p_to_logical_slot_id,
           updated_at      = NOW()
     WHERE id = (v_mark->>'attendance_id')::UUID;

    INSERT INTO attendance_transfer_marks
      (transfer_id, attendance_id, from_date, from_schedule, from_time_slot_id,
       to_date, to_schedule, from_branch_id, to_branch_id)
    VALUES
      (v_transfer, (v_mark->>'attendance_id')::UUID, (v_mark->>'from_date')::DATE,
       p_from_schedule, v_old_tsid, (v_mark->>'to_date')::DATE, p_to_schedule,
       p_from_branch_id, p_to_branch_id);
  END LOOP;

  -- b. Hide every source chain (as 111): overflow marks stay visible in the
  --    old table this month, so the hide then starts next month. Runs before
  --    the coach change so the legacy-row backfill still resolves the old coach.
  IF NOT p_marks_only THEN
    v_hide_from := CASE WHEN v_over_n = 0 THEN v_month ELSE v_next END;
    FOR v_chain IN SELECT * FROM jsonb_array_elements(COALESCE(p_from_chains, '[]'::jsonb)) LOOP
      PERFORM hide_student_versioned(
        p_student_id, p_from_branch_id, p_from_schedule,
        (v_chain->>'index')::INT, v_hide_from,
        NULLIF(v_chain->>'logical', '')::UUID);
    END LOOP;
  END IF;

  -- c. Reassign the student (what the profile save writes).
  IF v_set_coach OR v_set_branch THEN
    UPDATE students
       SET coach_id  = CASE WHEN v_set_coach  THEN p_to_coach_id  ELSE coach_id  END,
           branch_id = CASE WHEN v_set_branch THEN p_to_branch_id ELSE branch_id END
     WHERE id = p_student_id;
  END IF;

  -- d. Add to the target slot (first-time add semantics).
  IF NOT p_marks_only THEN
    PERFORM move_student_slot_manual(
      p_student_id, p_to_branch_id, p_to_schedule, p_to_slot_index,
      p_to_logical_slot_id, NULL, NULL, p_to_coach_id, v_month);
  END IF;

  -- e. Landing in a slot clears its active exclusions (same as the add flow).
  IF p_to_logical_slot_id IS NOT NULL OR p_to_slot_index IS NOT NULL THEN
    UPDATE student_slot_exclusions e
       SET active = FALSE
     WHERE e.student_id    = p_student_id
       AND e.branch_id     = p_to_branch_id
       AND e.schedule_type = p_to_schedule
       AND e.active
       AND ( (p_to_logical_slot_id IS NOT NULL AND e.logical_slot_id = p_to_logical_slot_id)
          OR (p_to_logical_slot_id IS NULL     AND e.time_slot_index = p_to_slot_index) );
  END IF;

  RETURN jsonb_build_object(
    'transfer_id', v_transfer,
    'moved', v_moved, 'overflow', v_overflow,
    'moved_count', v_moved_n, 'overflow_count', v_over_n);
END
$$;

-- ============================================================================
-- 4. transfer_student_v2
-- ============================================================================

CREATE OR REPLACE FUNCTION transfer_student_v2(
  p_student_id         UUID,
  p_from_branch_id     UUID,
  p_from_schedule      TEXT,
  p_from_chains        JSONB,
  p_to_branch_id       UUID,
  p_to_coach_id        UUID,
  p_to_schedule        TEXT,
  p_to_slot_index      INT,
  p_to_logical_slot_id UUID,
  p_month              DATE,
  p_dry_run            BOOLEAN DEFAULT FALSE,
  p_marks_only         BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coach   UUID;
  v_month   DATE;
  v_chains  JSONB := COALESCE(p_from_chains, '[]'::jsonb);
  v_result  JSONB;
BEGIN
  IF p_student_id IS NULL OR p_from_branch_id IS NULL OR p_to_branch_id IS NULL THEN
    RAISE EXCEPTION 'transfer_student_v2: p_student_id, p_from_branch_id and p_to_branch_id are required';
  END IF;

  SELECT s.coach_id INTO v_coach FROM students s WHERE s.id = p_student_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transfer_student_v2: student % not found', p_student_id;
  END IF;

  -- A full transfer with no target coach would clear the student's coach.
  IF NOT p_dry_run AND NOT p_marks_only AND p_to_coach_id IS NULL AND v_coach IS NOT NULL THEN
    RAISE EXCEPTION 'transfer_student_v2: p_to_coach_id is required (the student has a coach)';
  END IF;

  -- Coach or branch change -> profile-edit permission; else the 111 check.
  IF p_from_branch_id <> p_to_branch_id OR v_coach IS DISTINCT FROM p_to_coach_id THEN
    PERFORM attendance_transfer_assert_placement_permission(p_student_id);
  ELSE
    PERFORM attendance_transfer_assert_permission();
  END IF;

  -- No-op: same branch, coach, day-group and slot (marks-only: same branch and
  -- day-group — the marks are already there).
  IF p_from_branch_id = p_to_branch_id AND p_from_schedule = p_to_schedule
     AND ( p_marks_only
        OR ( v_coach IS NOT DISTINCT FROM p_to_coach_id
             AND EXISTS (
               SELECT 1 FROM jsonb_array_elements(v_chains) c
               WHERE (p_to_logical_slot_id IS NOT NULL
                      AND NULLIF(c->>'logical', '')::UUID = p_to_logical_slot_id)
                  OR (p_to_logical_slot_id IS NULL
                      AND (c->>'index')::INT = p_to_slot_index)) ) ) THEN
    RAISE EXCEPTION 'transfer_student_v2: nothing to transfer (same branch, coach, schedule and slot)';
  END IF;

  IF p_to_coach_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM coach_branches cb WHERE cb.coach_id = p_to_coach_id AND cb.branch_id = p_to_branch_id
    UNION ALL
    SELECT 1 FROM coaches c WHERE c.id = p_to_coach_id AND c.branch_id = p_to_branch_id
  ) THEN
    RAISE EXCEPTION 'transfer_student_v2: coach % does not work at branch %', p_to_coach_id, p_to_branch_id;
  END IF;

  -- Displayed month; defaults to the current Almaty month.
  v_month := date_trunc('month', COALESCE(p_month, (NOW() AT TIME ZONE 'Asia/Almaty')::DATE))::DATE;

  v_result := attendance_transfer_run(
    'transfer_student_v2', p_student_id, p_from_branch_id, p_from_schedule, v_chains,
    p_to_branch_id, p_to_schedule, p_to_slot_index, p_to_logical_slot_id, p_to_coach_id,
    TRUE, v_month, p_dry_run, p_marks_only);

  RETURN v_result || jsonb_build_object(
    'from', jsonb_build_object(
      'branch_id', p_from_branch_id,
      'branch_name', (SELECT b.name FROM branches b WHERE b.id = p_from_branch_id),
      'coach_id', v_coach,
      'coach_name', (SELECT c.first_name || ' ' || c.last_name FROM coaches c WHERE c.id = v_coach),
      'schedule', p_from_schedule),
    'to', jsonb_build_object(
      'branch_id', p_to_branch_id,
      'branch_name', (SELECT b.name FROM branches b WHERE b.id = p_to_branch_id),
      'coach_id', p_to_coach_id,
      'coach_name', (SELECT c.first_name || ' ' || c.last_name FROM coaches c WHERE c.id = p_to_coach_id),
      'schedule', p_to_schedule));
END
$$;

-- ============================================================================
-- 5. transfer_student_schedule (v1) — thin wrapper, same behaviour as 111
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
BEGIN
  PERFORM attendance_transfer_assert_permission();

  IF p_student_id IS NULL OR p_branch_id IS NULL OR p_month IS NULL THEN
    RAISE EXCEPTION 'transfer_student_schedule: p_student_id, p_branch_id and p_month are required';
  END IF;
  IF p_from_schedule IS NOT DISTINCT FROM p_to_schedule THEN
    RAISE EXCEPTION 'transfer_student_schedule: source and target schedule are the same (%)', p_to_schedule;
  END IF;

  -- p_to_coach_id only validates the target slot; the student row is untouched.
  RETURN attendance_transfer_run(
    'transfer_student_schedule', p_student_id, p_branch_id, p_from_schedule, p_from_chains,
    p_branch_id, p_to_schedule, p_to_slot_index, p_to_logical_slot_id, p_to_coach_id,
    FALSE, p_month, p_dry_run, p_marks_only);
END
$$;

-- ============================================================================
-- 6. undo_attendance_transfer — v1 and v2 rows
-- ============================================================================

CREATE OR REPLACE FUNCTION undo_attendance_transfer(p_transfer_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t            attendance_transfers;
  v_m            attendance_transfer_marks;
  v_slot         TEXT;
  v_chain        JSONB;
  v_from_branch  UUID;
  v_to_branch    UUID;
  v_student      students;
  v_reset_coach  BOOLEAN := FALSE;
  v_reset_branch BOOLEAN := FALSE;
  v_restored     INT := 0;
  v_skipped      INT := 0;
BEGIN
  SELECT * INTO v_t FROM attendance_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF v_t.id IS NULL THEN
    PERFORM attendance_transfer_assert_permission();
    RAISE EXCEPTION 'undo_attendance_transfer: transfer % not found', p_transfer_id;
  END IF;

  v_from_branch := COALESCE(v_t.from_branch_id, v_t.branch_id);
  v_to_branch   := COALESCE(v_t.to_branch_id, v_t.branch_id);

  -- A v2 full transfer reassigned the student; undo puts them back.
  IF v_t.to_branch_id IS NOT NULL AND v_t.mode = 'full' THEN
    SELECT * INTO v_student FROM students WHERE id = v_t.student_id FOR UPDATE;
    v_reset_coach  := v_t.from_coach_id IS DISTINCT FROM v_t.to_coach_id;
    v_reset_branch := v_from_branch IS DISTINCT FROM v_to_branch;
  END IF;

  IF v_reset_coach OR v_reset_branch THEN
    PERFORM attendance_transfer_assert_placement_permission(v_t.student_id);
  ELSE
    PERFORM attendance_transfer_assert_permission();
  END IF;

  IF v_t.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'undo_attendance_transfer: transfer % was already undone', p_transfer_id;
  END IF;
  IF (v_reset_coach  AND v_student.coach_id  IS DISTINCT FROM v_t.to_coach_id)
  OR (v_reset_branch AND v_student.branch_id IS DISTINCT FROM v_to_branch) THEN
    RAISE EXCEPTION 'undo_attendance_transfer: the student''s coach or branch was changed again after transfer %; undo refused', p_transfer_id
      USING ERRCODE = 'P0001', HINT = 'student_placement_changed';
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
       AND (v_m.to_branch_id IS NULL OR a.branch_id = v_m.to_branch_id)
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
           branch_id       = COALESCE(v_m.from_branch_id, branch_id),
           time_slot_id    = v_m.from_time_slot_id,
           updated_at      = NOW()
     WHERE id = v_m.attendance_id;
    v_restored := v_restored + 1;
  END LOOP;

  -- Full transfer: hide the student from the target slot (while the coach is
  -- still the target's), restore coach/branch, then put them back in the first
  -- source chain (this also clears the transfer's future hides on that chain).
  -- Separate calls because move_student_slot_manual hides its p_from_* slot
  -- within the SAME branch and day-group.
  IF v_t.mode = 'full' THEN
    PERFORM hide_student_versioned(
      v_t.student_id, v_to_branch, v_t.to_schedule,
      v_t.to_slot_index, v_t.month, v_t.to_logical_slot_id);

    IF v_reset_coach OR v_reset_branch THEN
      UPDATE students
         SET coach_id  = CASE WHEN v_reset_coach  THEN v_t.from_coach_id ELSE coach_id  END,
             branch_id = CASE WHEN v_reset_branch THEN v_from_branch     ELSE branch_id END
       WHERE id = v_t.student_id;
    END IF;

    v_chain := v_t.from_chains->0;
    IF v_chain IS NOT NULL THEN
      PERFORM move_student_slot_manual(
        v_t.student_id, v_from_branch, v_t.from_schedule,
        (v_chain->>'index')::INT, NULLIF(v_chain->>'logical', '')::UUID,
        NULL, NULL, NULL, v_t.month);

      UPDATE student_slot_exclusions e
         SET active = FALSE
       WHERE e.student_id    = v_t.student_id
         AND e.branch_id     = v_from_branch
         AND e.schedule_type = v_t.from_schedule
         AND e.active
         AND ( (NULLIF(v_chain->>'logical', '') IS NOT NULL
                AND e.logical_slot_id = NULLIF(v_chain->>'logical', '')::UUID)
            OR (NULLIF(v_chain->>'logical', '') IS NULL
                AND e.time_slot_index = (v_chain->>'index')::INT) );
    END IF;
  END IF;

  UPDATE attendance_transfers
     SET undone_at = NOW(), undone_by = auth.uid()
   WHERE id = p_transfer_id;

  RETURN jsonb_build_object('restored', v_restored, 'skipped', v_skipped);
END
$$;

-- ============================================================================
-- 7. get_pending_mark_transfer — delete + re-add across coaches and branches
-- ============================================================================
-- Placements (branch, day-group) other than the one just added to, which the
-- student was hidden from this month and which still hold marks this month.
-- Same signature as 111; each item now also carries branch_id / branch_name.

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

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'schedule', s.schedule_type, 'mark_count', s.cnt,
           'branch_id', s.branch_id, 'branch_name', b.name)
         ORDER BY s.branch_id = p_branch_id DESC, b.name, s.schedule_type), '[]'::jsonb)
    INTO v_result
    FROM (
      SELECT a.branch_id, a.schedule_type, count(*)::INT AS cnt
      FROM attendance a
      WHERE a.student_id      = p_student_id
        AND (a.branch_id <> p_branch_id OR a.schedule_type <> p_to_schedule)
        AND a.attendance_date >= v_month
        AND a.attendance_date <  (v_month + INTERVAL '1 month')::DATE
        AND EXISTS (
          SELECT 1 FROM student_time_slot_assignments sa
          WHERE sa.student_id     = p_student_id
            AND sa.branch_id      = a.branch_id
            AND sa.schedule_type  = a.schedule_type
            AND sa.hidden         = TRUE
            AND sa.effective_from = v_month)
      GROUP BY a.branch_id, a.schedule_type
    ) s
    LEFT JOIN branches b ON b.id = s.branch_id;

  RETURN v_result;
END
$$;

-- ============================================================================
-- 8. Grants
-- ============================================================================

-- The engine runs only inside the SECURITY DEFINER entry points above.
REVOKE ALL ON FUNCTION attendance_transfer_run(TEXT, UUID, UUID, TEXT, JSONB, UUID, TEXT, INT, UUID, UUID, BOOLEAN, DATE, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION attendance_transfer_assert_placement_permission(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION transfer_student_v2(UUID, UUID, TEXT, JSONB, UUID, UUID, TEXT, INT, UUID, DATE, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION transfer_student_schedule(UUID, UUID, TEXT, JSONB, TEXT, INT, UUID, UUID, DATE, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION undo_attendance_transfer(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION get_pending_mark_transfer(UUID, UUID, TEXT, DATE) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION attendance_transfer_assert_placement_permission(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION transfer_student_v2(UUID, UUID, TEXT, JSONB, UUID, UUID, TEXT, INT, UUID, DATE, BOOLEAN, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION transfer_student_schedule(UUID, UUID, TEXT, JSONB, TEXT, INT, UUID, UUID, DATE, BOOLEAN, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION undo_attendance_transfer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION get_pending_mark_transfer(UUID, UUID, TEXT, DATE) TO authenticated;

COMMENT ON FUNCTION attendance_transfer_run IS
  'Migration 112: shared transfer engine (marks mapping + move, source hide, student reassignment, target add). Not callable by clients; entry points are transfer_student_v2 and transfer_student_schedule.';
COMMENT ON FUNCTION transfer_student_v2 IS
  'Migration 112: move a student to another branch / coach / day-group / slot for a month, carrying marks (same day-group keeps dates; else source mark i -> free target date i; overflow untouched). A full transfer also sets students.coach_id / branch_id. p_dry_run previews (with from/to placement) without writing.';
COMMENT ON FUNCTION transfer_student_schedule IS
  'Migration 111, wrapper since 112: v1 same-branch day-group transfer over attendance_transfer_run. Never changes the student''s coach or branch.';
COMMENT ON FUNCTION undo_attendance_transfer IS
  'Migration 112: revert a transfer — move logged marks back to their (branch, schedule, date) (skip occupied keys); for full transfers hide the target slot, restore the student''s coach/branch (v2; refused if changed since) and the first source chain.';
COMMENT ON FUNCTION get_pending_mark_transfer IS
  'Migration 112: placements (branch + schedule, other than p_branch_id + p_to_schedule) the student was hidden from in p_month that still hold marks that month — [{schedule, mark_count, branch_id, branch_name}].';

COMMIT;
