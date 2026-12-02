# PRD: "Перевести" becomes display-only (saved marks never move)

## Rule (from Alex, 2026-12-02)
Saved attendance marks stay put in the database after a student transfer. They are credited to the old
coach/branch/days. The new table only SHOWS the last month of old-table marks as read-only carried
marks (already live: attendance-carryover.js + supabase-data.js getAttendanceCalendarData `carried`).
So a transfer must change ONLY the student's placement, never `attendance` rows.

## Current behaviour to remove
- `attendance_transfer_run` (migration 112) UPDATEs `attendance` rows (date/branch/schedule/slot) for the
  displayed month and logs them in `attendance_transfer_marks`.
- `transfer_student_v2(..., p_marks_only => TRUE)` moves marks only (P3 offer).
- admin-v2.js `offerPendingMarkTransfer` (after Add-Student) asks "Перенести N отметок?" and calls it.
- Transfer modal preview renders "N marks will move / M overflow" from the dry run.

## Requirements
1. **Migration 114** `supabase/migrations/114_transfer_display_only.sql` (+ `_verify.sql`):
   - Redefine `attendance_transfer_run` so it never INSERTs/UPDATEs/DELETEs `attendance`. It still does the
     placement change exactly as today (students.coach_id/branch_id, slot assignment / exclusion handling,
     `attendance_transfers` row for undo) and still returns the same JSON keys, with `moved`=[] / counts 0,
     plus a new key `marks_stay: <count of the month's marks in the source table>` for the UI.
   - `p_marks_only => TRUE` becomes a no-op: returns `{ok:true, marks_only:true, moved:[], marks_stay:N}`
     without writing anything (keep the signature; old cached clients may still call it).
   - `get_pending_mark_transfer` returns an empty set (keep signature).
   - `undo_attendance_transfer` keeps working for old transfers (which did move marks — none exist on prod,
     but keep the code path) and for new placement-only transfers.
   - Do not change any other function. Do not touch table data. Idempotent (CREATE OR REPLACE).
2. **admin-v2.js**:
   - Remove the call site of `offerPendingMarkTransfer` (or make the function return immediately) — no
     confirm() prompt about moving marks anywhere.
   - Transfer modal preview: replace the "will move / overflow" lines with one line:
     `admin.attendance.transfer.marksStay` = "Отметки ({{count}}) останутся у прежнего тренера и будут видны в новой таблице только для просмотра." (RU),
     KZ and EN equivalents in i18n.js. Success toast still shows Undo.
   - Update the header comment of the TRANSFER STUDENT section to describe placement-only.
   - Bump `?v=` cache versions of changed scripts on every page that loads them (see existing pattern).
3. **Tests** (must all pass via `npm test`):
   - New `tests/test-transfer-display-only-migration.js`: static checks on 114 (no `UPDATE attendance`,
     `INSERT INTO attendance `, `DELETE FROM attendance` inside the redefined functions; get_pending returns empty;
     marks_only no-op).
   - Extend `tests/test_attendance_transfer_v2_db.py` (real throwaway PG, same harness): after applying 114,
     a full transfer (same-branch days change AND cross-branch) leaves every `attendance` row byte-identical
     (compare full row set before/after), changes students.coach_id/branch_id + assignments as before, and
     undo restores placement. marks_only call writes nothing.
   - Update existing UI/migration tests that asserted mark moving / the pending offer so they assert the new
     behaviour instead (do not just delete assertions).
   - Add tests to package.json "test" script.
4. Constraints: work only in this repo on branch fix/transfer-display-only. NEVER connect to the live
   Supabase DB, never push, never deploy. Commit in small conventional commits; never `git add -A`.
