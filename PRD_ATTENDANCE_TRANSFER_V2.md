# PRD — Attendance Transfer v2: across coaches and branches

Builds on `PRD_ATTENDANCE_TRANSFER.md` + `supabase/migrations/111_attendance_transfer.sql`
(live in prod). Read both first. P0 (commit `05c4a3c`) locked the Transfer modal's
coach select to the student's current coach — v2 lifts that lock.

## Problem
v1 moves a student between day-groups of ONE branch and carries the current
month's marks. It never changes `students.coach_id` / `students.branch_id`, so:
- picking another coach hid the student from both coach tables (each coach's
  attendance table lists only students whose `coach_id` is that coach; Halyk
  Arena is the exception — check `isHalykBranch` handling);
- moving to another branch is impossible.
Coach/branch changes today happen mostly via the student profile edit (172 coach
+ 9 branch changes since Oct), and the current month's marks stay behind.

## Facts about the data
- Attendance marks carry (student_id, branch_id, schedule_type, date, status,
  time_slot_id). No coach column. Confirm the real unique key in the schema.
- Same days + other coach + same branch → marks are already in place; only the
  student's coach and slot assignment change.
- Other branch → marks must get the new branch_id. Same day-pattern keeps dates;
  different day-pattern maps by ordinal exactly like v1.

## P1 — migration `112_attendance_transfer_v2.sql` (+ `112_..._verify.sql`)
1. `attendance_transfers`: add nullable `from_branch_id`, `to_branch_id`,
   `from_coach_id`, `to_coach_id` (old rows stay valid). Marks log keeps old
   (branch, schedule, date) per moved mark so undo is exact.
2. New `transfer_student_v2(p_student_id, p_from_branch_id, p_from_schedule,
   p_from_chains JSONB, p_to_branch_id, p_to_coach_id, p_to_schedule,
   p_to_slot_index, p_to_logical_slot_id, p_month DATE, p_dry_run BOOLEAN
   DEFAULT FALSE, p_marks_only BOOLEAN DEFAULT FALSE) RETURNS JSONB`.
   One transaction:
   - permission: same-coach same-branch → existing
     `attendance_transfer_assert_permission()`; coach or branch changes →
     admin OR the permission that lets staff change coach/branch in the student
     profile (find how the profile edit gates it, mirror it server-side).
   - reject no-op (same branch, coach, schedule AND slot).
   - allow same schedule when coach or branch differs (v1 rejects it).
   - hide from source exactly as v1 (from transfer date, not day 1; no
     unbounded slot exclusion).
   - add to target slot via the same helpers v1 uses, for the target branch.
   - move current-month marks (Almaty month): same branch + same days → no
     date change; branch change → update branch_id (+schedule/date via the v1
     ordinal mapping when days differ); collision → next free date;
     overflow → stays, reported. Never create a duplicate mark.
   - update `students.coach_id` / `students.branch_id` when they change. Keep
     any coach↔branch junction / denormalised columns in sync the way the
     profile save does (see `test-coach-branch-junction-sync.js`).
   - dry run returns the same JSON shape as v1 plus `from`/`to`
     {branch_id, branch_name, coach_id, coach_name, schedule} and writes nothing.
3. `undo_attendance_transfer` handles v2 rows: restores marks (branch, schedule,
   date), slot assignments, AND the student's coach_id/branch_id — refusing if
   the student's coach/branch was changed again since (return a clear error).
4. `transfer_student_schedule` (v1) stays callable with identical behaviour;
   ideally it becomes a thin wrapper over v2.
5. `get_pending_mark_transfer` must also detect a delete+re-add across coaches
   and branches this month.
6. Verify file: checks for all of the above (columns, functions, grants,
   SECURITY DEFINER + search_path like 111).

## P2 — Transfer modal (admin-v2.js / admin-v2.html / i18n.js)
- Selects in order: Branch → Coach → Days → Time slot; each defaults to the
  student's current values; changing one repopulates the next (reuse
  `getAddStudentScheduleTypes`, slot capacity checks of the add flow).
- Branch select shows only branches the user may manage; coach list per branch
  as in the add flow. Remove P0 lock.
- Preview header: "Debut · Azamat → Gagarin Park · Vasily, Пн-Ср → Вт-Чт" + the
  existing per-mark list and overflow warning.
- Calls `transfer_student_v2`. On success: refresh `window.students` entry
  (coachId/branchId), toast with Undo, and offer/open the target table.
- RU/KZ/EN strings for every new label.

## P3 — profile edit hook
When a student's coach or branch is saved from the profile and the student has
marks this month in the old placement, show "Перенести N отметок?" which opens
the Transfer modal pre-filled (marks-only path if the profile save already
changed coach/branch). Declining keeps today's behaviour.

## Out of scope
Earlier months (old tables lose students after coach change) — separate task.
No changes to production DB, no push, no deploy — the main session does that.

## Tests (add to the `npm test` chain in package.json)
- `tests/test-attendance-transfer-v2-migration.js`: static checks on 112 SQL
  (signature, permission branches, coach/branch update, undo restore, no-op
  reject, v1 wrapper intact).
- `tests/test-attendance-transfer-v2-ui.js`: modal cascade, defaults, preview
  header, RPC args, i18n keys present in ru/kk/en, profile hook.
- Existing transfer tests must still pass. Run the FULL `npm test` at the end;
  every suite must pass.

## Done when
All of P1–P3 committed on branch `feat/attendance-transfer-v2` in small
conventional commits (never `git add -A`), full `npm test` green.
