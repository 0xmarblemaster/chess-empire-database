# PRD: Attendance carry-over (display only)

## Problem
A student moved to another coach / branch / days (e.g. Ali Turabay: Halyk Arena, Aleksandr Mon-Wed -> Andrei Tue-Thu on 1 Dec)
shows as an EMPTY row in the new table for the month before the move, because each table only loads marks saved
under its own branch_id + schedule_type. His 8 Nov marks are saved under Halyk mon_wed.

## Rule from the owner (non-negotiable)
- Do NOT move or copy attendance rows in the database. Saved marks stay where they are (old coach keeps the credit/stats).
- The new table must DISPLAY the student's marks from the old table, for the LAST month only.
- No new DB migration, no writes. `attendance`, `student_time_slot_assignments`, `student_slot_exclusions` are readable by
  anyone (RLS `true`), so this is pure frontend.

## Definitions (target table T = branchId + scheduleType, month M)
For each CURRENT (non-historical) student X listed in T for month M, and each foreign slot F = (b, s) != (branchId, scheduleType)
where X has marks:
- lastF = X's latest mark date in F (any date >= start of M, no upper bound).
- Carry only if month(lastF) == M  ("last month only": the month of the student's last marks in the old table).
- Departure check, carry only if ANY holds:
  a) b != branchId (X's current branch is branchId, so X left b), or
  b) X has an own mark in T dated > lastF, or
  c) X has a hide for (b, s): student_time_slot_assignments row with hidden = true, or an active student_slot_exclusions row,
     whose effective_from is NULL or >= first day of month(lastF).
- Re-entry / dual-enrolment guard: skip F if X has ANY own mark in T in month M dated <= lastF
  (coach already re-entered those lessons, or X is genuinely in both tables - e.g. Shukenov Aysultan).
- Carried marks = X's marks in F within month M. All statuses.

## Date mapping (pure, deterministic)
Target lesson dates = days of month M on getScheduleDaysOfWeek(scheduleType) (same table as admin-v2.js; move/duplicate it into
the new module). Source days likewise for s.
- If s == scheduleType (branch-only change): same date.
- Else, process source marks in date order. Candidate = the k-th target lesson day in the same Mon-start week, where k = rank of the
  source date among source lesson days of that week. If candidate is outside M, missing, or already taken (own mark or an earlier
  carried mark), use the nearest free target date in M (tie -> earlier). If none free, drop it.
- Ali expected: Nov 2,4,9,11,16,18,23,30 (mon_wed) -> 3,5,10,12,17,19,24,26 (tue_thu). (Mon 30's week target = Tue 1 Dec, outside
  Nov -> nearest free = 26.)
- Never put a carried mark on a date that has an own mark (own mark always wins).

## Implementation
1. New file `attendance-carryover.js` (UMD: `module.exports` + `window.AttendanceCarryover`) with pure functions:
   `computeCarriedMarks({ branchId, scheduleType, year, month, students:[{id}], marks:[{student_id,branch_id,schedule_type,attendance_date,status,time_slot}], hides:[{student_id,branch_id,schedule_type,effective_from}] })`
   -> `{ [studentId]: [{ date, status, sourceDate, sourceBranchId, sourceSchedule }] }` and `mapDates(...)`.
2. `supabase-data.js` getAttendanceCalendarData: when scheduleType is set, after the students query, fetch for the current
   (non-historical) student ids (chunks of <=100 ids, paged with _fetchAllPages): attendance with attendance_date >= startDate
   (all branches/schedules); hidden assignment rows and active exclusions for those students. Call computeCarriedMarks.
   Return it as `carried` next to `students` / `attendance`. Fail-open: any error -> `carried: {}` (table works exactly as today).
3. `admin-v2.js` loadAttendanceData: merge carried marks into each student's attendance array with `carried: true` + source info,
   only for dates with no own record. Carried records must NOT count in `_studentsWithMarks` (midMonthOnly logic) or anything that
   decides row/slot membership.
4. Render: carried cell gets extra class `carried` (lighter: opacity ~0.5, dashed border) and a title tooltip
   "Перенесено из {branch} · {days} · {source date}" via i18n (ru/kk/en keys in i18n.js). Present carried marks may count in the
   row's displayed present count.
5. Read-only: clicking a carried cell (toggleAttendanceCheckbox and toggleAttendanceStatus) must not call any save/upsert/delete;
   show a toast (i18n) "This mark was saved in the previous table and is shown for reference".
6. Add `<script src="attendance-carryover.js?v=...">` before supabase-data.js in every HTML page that loads supabase-data.js and
   bump `?v=` on every changed script tag (supabase-data.js, admin-v2.js, i18n.js) - stale browser caches broke a previous deploy.

## Tests (add `node tests/test-attendance-carryover.js` to package.json "test")
- Ali fixture -> exactly 3,5,10,12,17,19,24,26 present in Andrei tue_thu Nov; nothing carried into Oct or Dec views.
- Branch-only change (same schedule) -> same dates.
- Interleaved marks in both slots (dual enrolment) -> nothing carried.
- Coach re-entered (own T mark in M <= lastF) -> nothing carried.
- Old slot still current (same branch, no hide, no later own mark) -> nothing carried.
- Own mark on a date wins; collisions use nearest free date; overflow dropped.
- Wiring checks: supabase-data returns `carried`, fail-open on error, admin-v2 merges with carried flag, click on carried cell
  does not call supabaseData save functions, script tags present + versions bumped, i18n keys in ru/kk/en.
- Full `npm test` must pass.

## Out of scope / forbidden
No live DB access, no migrations, no push, no deploy. Do not touch the old table's behaviour.
