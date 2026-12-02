-- Migration 113: attendance marks stay visible after delete / branch change
--
-- PRD_ATTENDANCE_VISIBILITY.md (Tasks 1 and 3).
--
-- WHY
-- ---
-- 1. "Delete from table" writes a dated hide (hide_student_versioned) AND a
--    student_slot_exclusions row (086). Exclusions carried no date, so the read
--    path dropped the student from that slot in EVERY month and past marks
--    vanished.
-- 2. The attendance table lists students by their CURRENT branch. After a
--    branch change the old branch's past months lost the student although the
--    marks are still saved there.
--
-- WHAT
-- ----
--   * student_slot_exclusions.effective_from DATE (nullable). The read path
--     ignores an exclusion for months ending before it. NULL = legacy row,
--     applies to every month (unchanged). Re-deleting an ACTIVE exclusion keeps
--     the earlier date (trigger; NULL counts as earliest). Re-deleting an
--     inactive (re-added) row takes the new date.
--   * get_attendance_history_students(branch, schedule, month): students with
--     at least one mark in that branch+schedule+month whose CURRENT branch is
--     different, with their coach as of the month end (audit_log coach_id
--     timeline, else the current coach_id). Read rights mirror the 111 read
--     policies: any dashboard user (a user_roles row).
--
-- Idempotent. File only — Alex reviews and applies. Verify with
-- 113_attendance_visibility_verify.sql.

BEGIN;

-- ============================================================================
-- 1. Month-scoped exclusions
-- ============================================================================

ALTER TABLE student_slot_exclusions
  ADD COLUMN IF NOT EXISTS effective_from DATE;

COMMENT ON COLUMN student_slot_exclusions.effective_from IS
  'Migration 113: first day of the month the exclusion applies from (the month the student was deleted in). NULL = legacy row, applies to every month.';

-- Upsert on the 086 conflict key overwrites effective_from; keep the earlier
-- date while the row stays active so a re-delete in a later month never
-- re-shows the months in between.
CREATE OR REPLACE FUNCTION student_slot_exclusions_keep_earliest()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.active AND NEW.active THEN
    NEW.effective_from := CASE
      WHEN OLD.effective_from IS NULL OR NEW.effective_from IS NULL THEN NULL
      ELSE LEAST(OLD.effective_from, NEW.effective_from)
    END;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_student_slot_exclusions_keep_earliest ON student_slot_exclusions;
CREATE TRIGGER trg_student_slot_exclusions_keep_earliest
  BEFORE UPDATE ON student_slot_exclusions
  FOR EACH ROW EXECUTE FUNCTION student_slot_exclusions_keep_earliest();

-- ============================================================================
-- 2. Students with marks in a branch they have since left
-- ============================================================================

CREATE OR REPLACE FUNCTION get_attendance_history_students(
  p_branch_id     UUID,
  p_schedule_type TEXT,
  p_month         DATE
) RETURNS TABLE (student_id UUID, coach_id_at_month UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start DATE := date_trunc('month', p_month)::DATE;
  v_next  DATE := (date_trunc('month', p_month) + INTERVAL '1 month')::DATE;
  v_uuid  CONSTANT TEXT := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'get_attendance_history_students: permission denied' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT s.id,
         CASE WHEN before_end.found THEN before_end.coach
              WHEN after_end.found  THEN after_end.coach
              ELSE s.coach_id END
  FROM students s
  -- Latest coach_id change up to the month end: its new value.
  LEFT JOIN LATERAL (
    SELECT TRUE AS found,
           CASE WHEN al.new_value ~* v_uuid THEN al.new_value::UUID END AS coach
    FROM audit_log al
    WHERE al.entity_type IN ('student', 'students') AND al.entity_id = s.id
      AND al.field_name = 'coach_id' AND al.action = 'UPDATE'
      AND al.changed_at < v_next
    ORDER BY al.changed_at DESC, al.id DESC
    LIMIT 1
  ) before_end ON TRUE
  -- Else the first change after it: its old value.
  LEFT JOIN LATERAL (
    SELECT TRUE AS found,
           CASE WHEN al.old_value ~* v_uuid THEN al.old_value::UUID END AS coach
    FROM audit_log al
    WHERE al.entity_type IN ('student', 'students') AND al.entity_id = s.id
      AND al.field_name = 'coach_id' AND al.action = 'UPDATE'
      AND al.changed_at >= v_next
    ORDER BY al.changed_at ASC, al.id ASC
    LIMIT 1
  ) after_end ON TRUE
  WHERE s.branch_id IS DISTINCT FROM p_branch_id
    AND EXISTS (
      SELECT 1 FROM attendance a
      WHERE a.student_id = s.id
        AND a.branch_id = p_branch_id
        AND (p_schedule_type IS NULL OR a.schedule_type = p_schedule_type)
        AND a.attendance_date >= v_start
        AND a.attendance_date <  v_next
    );
END
$$;

COMMENT ON FUNCTION get_attendance_history_students(UUID, TEXT, DATE) IS
  'Migration 113: students with marks in this branch+schedule+month whose current branch differs, with students.coach_id as of the month end (audit_log, else current). Dashboard users only.';

REVOKE ALL ON FUNCTION get_attendance_history_students(UUID, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_attendance_history_students(UUID, TEXT, DATE) TO authenticated;

COMMIT;
