# PRD — Attendance transfer between day-groups ("Перевести")

Approved by Alex 2026-12-02. All mark types carry over (present, excused, absent, no-homework — every `status`).

## Problem
Moving a student from e.g. Mon-Wed to Tue-Thu today = delete from Mon-Wed table + re-add to Tue-Thu table.
Marks are NOT deleted, but they become invisible:
1. `deleteStudentFromCalendar` (admin-v2.js) hides via `hide_student_versioned` with `p_effective_from` = 1st of the displayed month, so the Mon-Wed row (and its marks this month) disappear.
2. Marks are stored as `schedule_type='mon_wed'` on Mon/Wed dates; the Tue-Thu table loads only `tue_thu` rows and has no Mon/Wed columns.
Coaches then re-enter every mark by hand.

## Facts (verified against prod DB papgcizhfkngubwofjuo, 2026-12-02)
- `attendance(id, student_id, branch_id, attendance_date date, schedule_type text, time_slot text NULL, status text, notes, created_at, updated_at, created_by, time_slot_id uuid NULL)`.
  Unique: `(student_id, attendance_date, schedule_type, time_slot) NULLS NOT DISTINCT`. Audit trigger `trg_audit_attendance` logs I/U/D.
- Since Nov 2026 every attendance row has `time_slot IS NULL` and `time_slot_id IS NULL`. Treat marks as keyed by (student, date, schedule_type).
- Attendance RLS write check: `user_roles` row for auth.uid() with role in ('admin','coach') OR can_edit_students.
- Assignments live in `student_time_slot_assignments` (effective-dated, per-slot, logical_slot_id). Inserts/updates require the txn-local sentinel `app.manual_slot_move='on'`, which `move_student_slot_manual` and `hide_student_versioned` set. Reuse these two functions; do not write assignment rows by hand.
- `move_student_slot_manual(p_student_id, p_branch_id, p_day_group, p_to_slot_index, p_to_logical_slot_id, p_from_slot_index, p_from_logical_slot_id, p_coach_id, p_effective_from)` is SECURITY DEFINER; with p_from_* NULL it is a first-time add.
- `hide_student_versioned(p_student_id, p_branch_id, p_schedule_type, p_time_slot_index, p_effective_from, p_logical_slot_id)`.
- `student_slot_exclusions` (migration 086) — an active row hides the student from that slot in ALL months (no date bound). The transfer must NOT create exclusions; it must deactivate any active exclusion on the TARGET slot (same as the add flow does).
- Schedule weekday map (admin-v2.js `getScheduleDates`, JS getDay numbers): mon_wed [1,3], mon_wed_fri [1,3,5], tue_thu [2,4], wed_fri [3,5], sat_sun [0,6], mon_fri [1..5]. In Postgres use `extract(dow ...)` (same numbering, Sunday=0).
- Next migration number: **108**. Migrations live in `migrations/NNN_name.sql` with a sibling `NNN_name_verify.sql`.

## Mapping rule (single source of truth = the SQL function; JS mirror only for tests/preview rendering)
Inputs: source schedule S, target schedule T, month M (first day of the displayed month).
1. Source marks = attendance rows for the student, same branch, `schedule_type = S`, `attendance_date` within M, ordered by `attendance_date, created_at`.
2. Target dates = every date in M whose weekday is in T's weekday set, ascending, EXCLUDING dates where the student already has any attendance row with `schedule_type = T`.
3. Pair source mark i with target date i. Marks without a partner = **overflow**; they are left untouched.
4. Move = `UPDATE attendance SET attendance_date = <target>, schedule_type = T, time_slot_id = <target logical slot id or NULL>` (keep id, status, notes, created_by, time_slot). Move, never copy — reports count every row, copies would double-count.
5. Example: Mon-Wed, Dec 2026 marks on Mon 7, Wed 9 → Tue-Thu → Tue 1, Thu 3.

## P1 — migration `108_attendance_transfer.sql` (+ `108_attendance_transfer_verify.sql`)
Tables:
- `attendance_transfers` — header: id uuid pk, student_id, branch_id, from_schedule, from_chains jsonb, to_schedule, to_slot_index int, to_logical_slot_id uuid NULL, to_coach_id uuid NULL, month date, moved_count int, overflow_count int, mode text ('full'|'marks_only'), created_by uuid default auth.uid(), created_at, undone_at, undone_by.
- `attendance_transfer_marks` — one row per moved mark: transfer_id fk, attendance_id, from_date, from_schedule, from_time_slot_id, to_date, to_schedule.
- RLS: enable; SELECT for anyone with a user_roles row; no direct INSERT/UPDATE/DELETE policies (functions are SECURITY DEFINER).

Functions (all `SECURITY DEFINER SET search_path = public`, permission check first: raise if auth.uid() has no user_roles row with role in ('admin','coach') or can_edit_students — mirror the attendance RLS):
- `transfer_student_schedule(p_student_id uuid, p_branch_id uuid, p_from_schedule text, p_from_chains jsonb, p_to_schedule text, p_to_slot_index int, p_to_logical_slot_id uuid, p_to_coach_id uuid, p_month date, p_dry_run boolean default false, p_marks_only boolean default false) returns jsonb`
  - `p_from_chains` = `[{"index": int, "logical": uuid|null}, ...]` — the recorded assignment chains for the displayed source row (`_assignmentChainsBySlot` in admin-v2.js).
  - Validate: from != to schedule; both in the weekday map; p_month normalised with date_trunc('month').
  - Compute the mapping (above).
  - Dry run: return `{moved:[{attendance_id, status, from_date, to_date}], overflow:[...], moved_count, overflow_count}` and write NOTHING.
  - Otherwise, in one transaction:
    a. unless p_marks_only: `move_student_slot_manual(student, branch, p_to_schedule, p_to_slot_index, p_to_logical_slot_id, NULL, NULL, p_to_coach_id, p_month)` (adds to target).
    b. Deactivate active `student_slot_exclusions` for the target slot (by logical id when given, else index).
    c. Apply the mark moves; insert header + mark log rows.
    d. unless p_marks_only: for every chain in p_from_chains call `hide_student_versioned(student, branch, p_from_schedule, chain.index, <hide_from>, chain.logical)` where hide_from = p_month if overflow_count = 0, else p_month + 1 month (so leftover marks stay visible in the old table this month). Do NOT add exclusions.
    e. Return the same JSON as dry run plus `transfer_id`.
- `undo_attendance_transfer(p_transfer_id uuid) returns jsonb` — permission check; refuse if already undone. For each logged mark still at its to_date/to_schedule: move it back to from_date/from_schedule/from_time_slot_id unless that key is occupied (count those as `skipped`). If mode='full': re-add student to the first source chain via `move_student_slot_manual(..., p_day_group=from_schedule, p_to_slot_index=chain.index, p_to_logical_slot_id=chain.logical, p_from_slot_index=to_slot_index, p_from_logical_slot_id=to_logical_slot_id, p_coach_id=NULL, p_effective_from=month)` and deactivate exclusions on the source slot. Set undone_at/undone_by. Return `{restored, skipped}`.
- `get_pending_mark_transfer(p_student_id uuid, p_branch_id uuid, p_to_schedule text, p_month date) returns jsonb` (for P3) — finds other schedules S in the same branch where the student has ≥1 attendance mark in p_month AND has a hidden=TRUE assignment row in S with effective_from = p_month (a hide made this month) AND S != p_to_schedule. Returns `[{schedule, mark_count}]`.
- GRANT EXECUTE to authenticated; REVOKE from anon/public.
- Idempotent DDL (`IF NOT EXISTS`, `CREATE OR REPLACE`).
- The verify file: SELECTs proving tables/functions/policies exist.

## P2 — Attendance page UI (admin-v2.js; check coach.html/coach.js reuse the same attendance code — coaches and admins must both get it)
- New item "Перевести" / "Transfer" / KZ equivalent in the per-student row menu (next to the delete button around admin-v2.js line ~8687, the `closeStudentMenu` menu).
- Modal: target schedule select (all schedules available for this branch except the current one, using the same branch/coach schedule sources the Add-Student modal uses), target coach (default the student's coach; list coaches of the branch — cross-coach within the branch is allowed, follow the existing cross-coach-add pattern, see tests/test-attendance-cross-coach-add.js), target time slot (reuse `getTimeSlotsForBranch`, `getLogicalSlotIdForPosition`, `getSlotIndexForPosition`), and the capacity check copied from the add flow.
- On selection change call the RPC with `p_dry_run=true` and render a preview: "3 отметки: Пн 7 → Вт 1, Ср 9 → Чт 3" with status icons; show overflow warning ("2 отметки не поместились и останутся в Пн-Ср").
- Confirm → RPC live → toast with an "Отменить"/Undo button (calls `undo_attendance_transfer`) → `loadAttendanceData()`.
- Month = displayed month (`attendanceCurrentYear/attendanceCurrentMonth`).
- All strings via i18n.js in ru, kk, en (follow existing `admin.attendance.*` key style).
- Fix along the way: `supabaseData.upsertAttendance` drops `timeSlotId` — include `time_slot_id: timeSlotId || null` (only set the column when provided, so a null doesn't overwrite an existing value? — upsert writes the full row; set it when provided, else omit the key).

## P3 — catch delete + re-add
After a successful add in the Add-Student-to-Calendar flow (admin-v2.js ~line 10017, after `move_student_slot_manual` succeeds), call `get_pending_mark_transfer`. If any result, show a confirm: "У ученика N отметок в Пн-Ср за этот месяц. Перенести их сюда?" → on yes call `transfer_student_schedule` with `p_marks_only=true`, `p_from_chains=[]`, then reload. Failure here must never undo the add — just toast an error.

## Out of scope (do NOT do)
- Cross-branch transfers. Retro-fixing students moved before this ships (P4, handled separately by the operator). Changing the existing delete flow or the exclusion semantics.
- Do NOT apply the migration to production, do NOT push, do NOT deploy. The operator applies 108 after review.

## Tests (add to the `npm test` chain in package.json)
- `tests/test-attendance-transfer-mapping.js` — a pure JS mirror `computeTransferMapping(sourceMarks, targetSchedule, monthStart, occupiedTargetDates)` exported from a small new file `attendance-transfer.js` (loaded via <script> in admin-v2.html and coach.html if coach uses the attendance page; also `module.exports` for Node). Cases: Mon-Wed→Tue-Thu Dec 2026; Mon-Wed-Fri→Tue-Thu overflow; occupied target dates skipped; empty source; sat_sun → mon_wed; 30-day/Feb months; status preserved.
- `tests/test-attendance-transfer-migration.js` — static checks on 108: SECURITY DEFINER + search_path, permission check present, dry-run branch writes nothing (no INSERT/UPDATE before the dry-run return), no INSERT into student_slot_exclusions, uses hide_student_versioned and move_student_slot_manual, overflow → next-month hide, GRANT to authenticated / REVOKE anon, weekday map matches getScheduleDates.
- `tests/test-attendance-transfer-ui.js` — static/DOM-light checks: menu item wired, i18n keys present in ru/kk/en, RPC names used, undo button, P3 hook after add, upsertAttendance passes time_slot_id.
- `npm test` must stay green (run WITHOUT CE_SECRET_KEY).
