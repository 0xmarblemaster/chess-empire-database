# PRD — Attendance marks must stay visible after delete / move / coach or branch change

Forensic run on prod (2026-12-02) found saved marks that no coach table shows. Data for the
"delete hides all months" case was already repaired on prod (26 exclusions deactivated).
This PRD fixes the CODE so it stops happening, and makes the 67 remaining hidden marks visible.
Do NOT touch the prod DB, do NOT push, do NOT deploy. Work only in this worktree.

## Task 1 — "Delete from table" must hide only from the displayed month onward
- `admin-v2.js` `deleteStudentFromCalendar` calls `hide_student_versioned` (dated, correct)
  AND `supabaseData.addStudentSlotExclusion` (migration 086). Exclusion rows have no date, and
  `_applySlotExclusions` drops the student from that slot in EVERY month → past marks vanish.
- Fix: new migration `supabase/migrations/113_attendance_visibility.sql`:
  add nullable `effective_from date` to `student_slot_exclusions` (NULL = legacy, all months).
- `addStudentSlotExclusion(..., effectiveFrom)` writes it (delete path passes `displayedMonthStart`).
  Keep the upsert conflict key; on re-delete in an earlier month, the earlier date wins (LEAST).
- `_applySlotExclusions` gets the month being rendered and ignores exclusions whose
  `effective_from` is after the month end. Keep fail-open behaviour if the column is missing.
- Check every other writer of `student_slot_exclusions` (SQL functions in migrations too) and
  `clearStudentSlotExclusion`; keep re-add working.

## Task 2 — A move in the middle of a month must not hide that whole month in the old table
- `getTimeSlotAssignments` fetches rows with `effective_from <= monthEnd` and takes the latest
  per (student, logical slot). A hidden row dated mid-month (e.g. 2026-11-17) therefore hides the
  student for the WHOLE month, including lessons before the move.
- Fix: if the latest row is `hidden` and its `effective_from` is AFTER the first day of the
  rendered month, fall back to the previous visible version in that chain for this month
  (the student still had that slot for part of the month). Hides dated on/before day 1 keep
  hiding the whole month exactly as today. Legacy `-1` schedule-wide rows: same rule.
- Real cases on prod: Kasiyev Akhmetzhan (Nov Tue-Thu, moved 23 Nov), Ayziya Duysenbek,
  Ramazan Nurbek.

## Task 3 — Past months must show marks saved under a branch the student has since left
- `getAttendanceCalendarData` lists students with `.eq('branch_id', branchId)` (current branch)
  and, per coach view, `.eq('coach_id', coachId)` (current coach). After a branch change the old
  branch's October/November tables lose the student although marks are saved there.
- Fix: in migration 113 add SECURITY DEFINER RPC
  `get_attendance_history_students(p_branch_id uuid, p_schedule_type text, p_month date)`
  returning `(student_id, coach_id_at_month)` for students who have >=1 attendance row in that
  branch+schedule+month but whose CURRENT branch_id differs. `coach_id_at_month` = students.coach_id
  as of the month end, reconstructed from `audit_log` (entity_type student*, field_name coach_id);
  fall back to the current coach_id. Grant execute to authenticated; same read rights as the
  attendance table (check existing RLS helpers, e.g. is_admin / coach branch access — mirror them).
- Frontend: union those students into the student list for that view (coach view: only when
  `coach_id_at_month` = viewed coach; 'all' view: always). They need a row: use the slot their
  latest assignment in that branch+schedule had as of the month; if none, render them in the first
  slot. Read-only rows are fine but marks must render. Do NOT change same-branch coach-only
  behaviour (those already show under the current coach).
- Fail open: if the RPC is missing, behave exactly as today.
- Real cases: Abylay Serik (Halyk→Debut), Eldar Oralkhan (Debut→Almaty-1),
  Eskendir and Ybyrai Nurlanov (Gagarin→Almaty Arena) — October marks.

## Tests (required, wired into the existing `npm test` chain)
- Unit tests (same style as existing tests/) for: exclusion month scoping; mid-month hide fallback;
  day-1 hide still hides; history-student union for coach and 'all' views; RPC-missing fail-open.
- Migration 113 static checks + a real-Postgres test like `tests/test_attendance_transfer_v2_db.py`
  for the RPC (coach-at-month reconstruction from audit_log, permissions).
- `113_attendance_visibility_verify.sql` like the 111/112 verify files.
- Full `npm test` must pass. Bump `?v=` cache-busting on every changed script tag in the HTML.
- Commit in small logical commits on this branch. No push.
