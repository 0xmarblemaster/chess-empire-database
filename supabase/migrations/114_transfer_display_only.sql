-- Migration 114: "Перевести" is display-only — saved marks never move
--
-- PRD_TRANSFER_DISPLAY_ONLY.md. Builds on 112.
--
-- WHY
-- ---
-- Rule from Alex (2026-12-02): saved attendance marks stay where they were
-- saved and stay credited to the old coach / branch / days. The new table only
-- SHOWS the old table's last month read-only (attendance-carryover.js). 112
-- moved the displayed month's marks on every transfer and offered to move them
-- again after a delete + re-add.
--
-- WHAT
-- ----
--   * attendance_transfer_run — placement change only (source hide, students
--     coach_id / branch_id, target slot, exclusions, attendance_transfers row
--     for undo). Never writes attendance or attendance_transfer_marks. Same
--     JSON keys with moved / overflow = [] and counts 0, plus marks_stay: the
--     month's marks in the source table. The source hide always starts in the
--     displayed month: those marks are shown carried in the new table.
--     p_marks_only => TRUE is a no-op returning {ok, marks_only, moved: [],
--     marks_stay} (old cached clients may still call it).
--   * get_pending_mark_transfer — always an empty array (same signature).
--   * undo_attendance_transfer is unchanged: it still restores marks logged by
--     112 transfers and, for new transfers (no logged marks), the placement.
--
-- Idempotent (CREATE OR REPLACE only, no data changes). File only — Alex
-- reviews and applies after 112. Verify with 114_transfer_display_only_verify.sql.

BEGIN;

-- ============================================================================
-- 1. attendance_transfer_run — placement only
-- ============================================================================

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
  v_stay        INT;
  v_transfer    UUID;
  v_chain       JSONB;
  v_from_coach  UUID;
  v_set_coach   BOOLEAN := FALSE;
  v_set_branch  BOOLEAN := FALSE;
BEGIN
  IF attendance_transfer_weekdays(p_from_schedule) IS NULL THEN
    RAISE EXCEPTION '%: unknown source schedule %', p_fn, p_from_schedule;
  END IF;
  IF attendance_transfer_weekdays(p_to_schedule) IS NULL THEN
    RAISE EXCEPTION '%: unknown target schedule %', p_fn, p_to_schedule;
  END IF;
  IF NOT p_dry_run AND NOT p_marks_only AND p_to_slot_index IS NULL THEN
    RAISE EXCEPTION '%: p_to_slot_index is required for a full transfer', p_fn;
  END IF;

  v_month := date_trunc('month', p_month)::DATE;

  -- The month's marks in the source table; they stay there.
  SELECT count(*)::INT INTO v_stay
    FROM attendance a
   WHERE a.student_id      = p_student_id
     AND a.branch_id       = p_from_branch_id
     AND a.schedule_type   = p_from_schedule
     AND a.attendance_date >= v_month
     AND a.attendance_date <  (v_month + INTERVAL '1 month')::DATE;

  -- Marks-only (112 P3 offer): nothing to do any more.
  IF p_marks_only THEN
    RETURN jsonb_build_object(
      'ok', TRUE, 'marks_only', TRUE, 'moved', '[]'::jsonb, 'marks_stay', v_stay);
  END IF;

  -- Dry run: preview only, nothing written.
  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'moved', '[]'::jsonb, 'overflow', '[]'::jsonb,
      'moved_count', 0, 'overflow_count', 0, 'marks_stay', v_stay);
  END IF;

  IF p_set_placement THEN
    SELECT s.coach_id INTO v_from_coach FROM students s WHERE s.id = p_student_id FOR UPDATE;
    v_set_coach  := v_from_coach IS DISTINCT FROM p_to_coach_id;
    v_set_branch := p_from_branch_id IS DISTINCT FROM p_to_branch_id;
  END IF;

  -- a. Header for undo (no attendance_transfer_marks rows: nothing moves).
  INSERT INTO attendance_transfers
    (student_id, branch_id, from_schedule, from_chains, to_schedule, to_slot_index,
     to_logical_slot_id, to_coach_id, month, moved_count, overflow_count, mode,
     from_branch_id, to_branch_id, from_coach_id)
  VALUES
    (p_student_id, p_from_branch_id, p_from_schedule, COALESCE(p_from_chains, '[]'::jsonb),
     p_to_schedule, p_to_slot_index, p_to_logical_slot_id, p_to_coach_id, v_month,
     0, 0, 'full',
     CASE WHEN p_set_placement THEN p_from_branch_id END,
     CASE WHEN p_set_placement THEN p_to_branch_id END,
     v_from_coach)
  RETURNING id INTO v_transfer;

  -- b. Hide every source chain from the displayed month. Runs before the coach
  --    change so the legacy-row backfill still resolves the old coach.
  FOR v_chain IN SELECT * FROM jsonb_array_elements(COALESCE(p_from_chains, '[]'::jsonb)) LOOP
    PERFORM hide_student_versioned(
      p_student_id, p_from_branch_id, p_from_schedule,
      (v_chain->>'index')::INT, v_month,
      NULLIF(v_chain->>'logical', '')::UUID);
  END LOOP;

  -- c. Reassign the student (what the profile save writes).
  IF v_set_coach OR v_set_branch THEN
    UPDATE students
       SET coach_id  = CASE WHEN v_set_coach  THEN p_to_coach_id  ELSE coach_id  END,
           branch_id = CASE WHEN v_set_branch THEN p_to_branch_id ELSE branch_id END
     WHERE id = p_student_id;
  END IF;

  -- d. Add to the target slot (first-time add semantics).
  PERFORM move_student_slot_manual(
    p_student_id, p_to_branch_id, p_to_schedule, p_to_slot_index,
    p_to_logical_slot_id, NULL, NULL, p_to_coach_id, v_month);

  -- e. Landing in a slot clears its active exclusions (same as the add flow).
  UPDATE student_slot_exclusions e
     SET active = FALSE
   WHERE e.student_id    = p_student_id
     AND e.branch_id     = p_to_branch_id
     AND e.schedule_type = p_to_schedule
     AND e.active
     AND ( (p_to_logical_slot_id IS NOT NULL AND e.logical_slot_id = p_to_logical_slot_id)
        OR (p_to_logical_slot_id IS NULL     AND e.time_slot_index = p_to_slot_index) );

  RETURN jsonb_build_object(
    'transfer_id', v_transfer,
    'moved', '[]'::jsonb, 'overflow', '[]'::jsonb,
    'moved_count', 0, 'overflow_count', 0, 'marks_stay', v_stay);
END
$$;

-- ============================================================================
-- 2. get_pending_mark_transfer — nothing is ever pending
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
BEGIN
  PERFORM attendance_transfer_assert_permission();
  RETURN '[]'::jsonb;
END
$$;

-- ============================================================================
-- 3. Grants (CREATE OR REPLACE keeps them; restated for a fresh database)
-- ============================================================================

REVOKE ALL ON FUNCTION attendance_transfer_run(TEXT, UUID, UUID, TEXT, JSONB, UUID, TEXT, INT, UUID, UUID, BOOLEAN, DATE, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION get_pending_mark_transfer(UUID, UUID, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_pending_mark_transfer(UUID, UUID, TEXT, DATE) TO authenticated;

COMMENT ON FUNCTION attendance_transfer_run IS
  'Migration 114: shared transfer engine, placement only (source hide from the month, student reassignment, target add). Never writes attendance; returns marks_stay = the month''s marks left in the source table. Not callable by clients.';
COMMENT ON FUNCTION transfer_student_v2 IS
  'Migration 114: move a student to another branch / coach / day-group / slot from a month. Saved marks never move (marks_stay counts them); a full transfer also sets students.coach_id / branch_id. p_marks_only is a no-op. p_dry_run previews (with from/to placement) without writing.';
COMMENT ON FUNCTION get_pending_mark_transfer IS
  'Migration 114: always [] — marks are never moved after a delete + re-add. Signature kept for cached clients.';

COMMIT;
