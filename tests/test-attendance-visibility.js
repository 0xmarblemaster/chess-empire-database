/**
 * PRD_ATTENDANCE_VISIBILITY.md — attendance marks stay visible.
 * Run: node tests/test-attendance-visibility.js
 *
 * Runs the REAL supabase-data.js against a fake Supabase client:
 *   Task 1 — exclusions apply only from their effective_from month onward.
 *   Task 2 — a hide dated mid-month falls back to the previous version.
 *   Task 3 — students who left the branch keep their old months' rows.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const DATA_SRC = fs.readFileSync(path.join(ROOT, 'supabase-data.js'), 'utf8');
const ADMIN_SRC = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Minimal PostgREST-like builder. tables[name] is an array of rows or
// { error } to simulate a missing table/column. Logs every call.
function makeClient(tables, log, rpcs = {}) {
    return {
        from(table) {
            const filters = [];
            const orders = [];
            let range = null;
            let upsertRows = null;
            const b = {
                select() { return b; },
                eq(col, v) { filters.push(r => r[col] === v); return b; },
                gte(col, v) { filters.push(r => r[col] >= v); return b; },
                lte(col, v) { filters.push(r => r[col] <= v); return b; },
                is(col, v) { filters.push(r => r[col] === v); return b; },
                in(col, vs) { filters.push(r => vs.includes(r[col])); return b; },
                or() { return b; },
                order(col, opts = {}) { orders.push([col, opts.ascending !== false]); return b; },
                range(from, to) { range = [from, to]; return b; },
                upsert(rows) { upsertRows = rows; return b; },
                then(resolve, reject) {
                    const t = tables[table];
                    if (upsertRows) {
                        log.push({ table, upsert: JSON.parse(JSON.stringify(upsertRows)) });
                        const bad = t && t.rejectColumn && upsertRows.some(r => t.rejectColumn in r);
                        return Promise.resolve({ data: null, error: bad ? { message: `column ${t.rejectColumn} not found` } : null })
                            .then(resolve, reject);
                    }
                    log.push({ table });
                    if (t && t.error) return Promise.resolve({ data: null, error: t.error }).then(resolve, reject);
                    let rows = (t || []).filter(r => filters.every(f => f(r)));
                    rows.sort((a, c) => {
                        for (const [col, asc] of orders) {
                            if (a[col] === c[col]) continue;
                            return (a[col] < c[col] ? -1 : 1) * (asc ? 1 : -1);
                        }
                        return 0;
                    });
                    if (range) rows = rows.slice(range[0], range[1] + 1);
                    return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
                }
            };
            return b;
        },
        rpc(name, args) {
            log.push({ rpc: name, args });
            const r = rpcs[name];
            if (!r) return Promise.resolve({ data: null, error: { message: `function ${name} does not exist` } });
            return Promise.resolve(typeof r === 'function' ? r(args) : r);
        }
    };
}

function load(tables, rpcs) {
    const log = [];
    const window = { supabaseClient: makeClient(tables, log, rpcs) };
    const ctx = { window, console: { log() {}, warn() {}, error() {} }, Promise };
    vm.createContext(ctx);
    vm.runInContext(DATA_SRC, ctx);
    return { data: window.supabaseData, window, log };
}

const B = 'halyk';
const L0 = 'logical-0';
let rowId = 0;
const row = (student_id, effective_from, hidden = false, time_slot_index = 0, logical_slot_id = L0) => ({
    id: ++rowId, student_id, branch_id: B, schedule_type: 'tue_thu', time_slot_index,
    logical_slot_id, effective_from, hidden, updated_at: `t${rowId}`
});
const slotsOf = (res, sid) => res.assignments.filter(a => a.studentId === sid).map(a => a.timeSlotIndex);

(async () => {
    console.log('\nTask 1 — exclusion month scope (_applySlotExclusions via getTimeSlotAssignments)');
    {
        const tables = {
            student_time_slot_assignments: [row('s1', '1970-01-01'), row('s1', '2026-12-01', true),
                row('legacy', '1970-01-01')],
            student_slot_exclusions: [
                { student_id: 's1', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, active: true, effective_from: '2026-12-01' },
                { student_id: 'legacy', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, active: true, effective_from: null }
            ]
        };
        const { data } = load(tables);
        const nov = await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 10);
        assert(same(slotsOf(nov, 's1'), [0]), 'deleted in Dec → still in its slot in Nov (past marks visible)');
        const dec = await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 11);
        assert(same(slotsOf(dec, 's1'), []) && dec.hiddenStudentIds.includes('s1'), 'deleted in Dec → hidden in Dec');
        const jan = await data.getTimeSlotAssignments(B, 'tue_thu', 2027, 0);
        assert(same(slotsOf(jan, 's1'), []), 'and every later month');
        assert(same(slotsOf(nov, 'legacy'), []) && same(slotsOf(jan, 'legacy'), []), 'legacy NULL exclusion still applies to every month');

        // Exclusion alone (hide row missing) also respects the month.
        tables.student_time_slot_assignments = [row('s1', '1970-01-01')];
        const { data: d2 } = load(tables);
        assert(same(slotsOf(await d2.getTimeSlotAssignments(B, 'tue_thu', 2026, 10), 's1'), [0]), 'exclusion dated Dec ignored for Nov');
        assert(same(slotsOf(await d2.getTimeSlotAssignments(B, 'tue_thu', 2026, 11), 's1'), []), 'exclusion dated Dec applies in Dec');
    }

    console.log('\nTask 1 — pre-113 (no effective_from column) keeps today\'s behaviour');
    {
        const tables = {
            student_time_slot_assignments: [row('s1', '1970-01-01')],
            student_slot_exclusions: [{ student_id: 's1', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, active: true }]
        };
        const { data } = load(tables);
        assert(same(slotsOf(await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 10), 's1'), []), 'exclusion without the column = all months');
        tables.student_slot_exclusions = { error: { message: 'relation "student_slot_exclusions" does not exist' } };
        const { data: d2 } = load(tables);
        assert(same(slotsOf(await d2.getTimeSlotAssignments(B, 'tue_thu', 2026, 10), 's1'), [0]), 'table missing → fail open');
    }

    console.log('\nTask 1 — filterExcludedSlots (students table / profile chips) uses the same month rule');
    {
        const { window } = load({});
        const resolved = [{ studentId: 's1', branchId: B, scheduleType: 'tue_thu', timeSlotIndex: 0, logicalSlotId: L0 }];
        const excl = [{ student_id: 's1', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, effective_from: '2026-12-01' }];
        assert(window.filterExcludedSlots(resolved, excl, '2026-11-30').length === 1, 'future exclusion ignored');
        assert(window.filterExcludedSlots(resolved, excl, '2026-12-31').length === 0, 'current exclusion applies');
        assert(window.filterExcludedSlots(resolved, excl).length === 0, 'no month → unscoped (unchanged)');
    }

    console.log('\nTask 1 — addStudentSlotExclusion writes effective_from');
    {
        const tables = { student_slot_exclusions: [] };
        const { data, log } = load(tables);
        assert(await data.addStudentSlotExclusion('s1', B, 'tue_thu', 0, L0, '2026-12-01') === true, 'write ok');
        assert(log[0].upsert[0].effective_from === '2026-12-01' && log[0].upsert[0].logical_slot_id === L0, 'row carries effective_from');
        tables.student_slot_exclusions = { rejectColumn: 'effective_from' };
        const { data: d2, log: log2 } = load(tables);
        assert(await d2.addStudentSlotExclusion('s1', B, 'tue_thu', 0, L0, '2026-12-01') === true, 'pre-113: still succeeds');
        assert(log2.length === 2 && !('effective_from' in log2[1].upsert[0]), 'pre-113: retried without the column');
        const { data: d3, log: log3 } = load({ student_slot_exclusions: [] });
        await d3.addStudentSlotExclusion('s1', B, 'tue_thu', 0, null);
        assert(!('effective_from' in log3[0].upsert[0]) && log3.length === 1, 'no date given → column untouched');
    }

    console.log('\nTask 1 — delete path passes the displayed month');
    {
        const start = ADMIN_SRC.indexOf('async function deleteStudentFromCalendar(');
        const body = ADMIN_SRC.slice(start, ADMIN_SRC.indexOf('\nasync function ', start + 10));
        const calls = body.match(/addStudentSlotExclusion\?\.\([\s\S]*?\);/g) || [];
        assert(calls.length === 2 && calls.every(c => /displayedMonthStart\);$/.test(c)),
            'both exclusion writes pass displayedMonthStart');
    }

    console.log('\nTask 2 — a move in the middle of the month');
    {
        const tables = {
            student_time_slot_assignments: [
                // Kasiyev: Tue-Thu slot 0 since forever, moved out on 23 Nov.
                row('kasiyev', '1970-01-01'), row('kasiyev', '2026-11-23', true),
                // Hidden on day 1 → whole month hidden (unchanged).
                row('day1', '1970-01-01'), row('day1', '2026-11-01', true),
                // Hidden before the month → hidden.
                row('old', '1970-01-01'), row('old', '2026-10-15', true),
                // Hidden Oct 1, then a mid-Nov hide again: Nov starts hidden.
                row('twice', '1970-01-01'), row('twice', '2026-10-01', true), row('twice', '2026-11-17', true),
                // Only a mid-month hide row in the chain: nothing to fall back to.
                row('orphan', '2026-11-17', true),
                // Re-added mid-month after a mid-month hide: latest visible wins.
                row('back', '1970-01-01'), row('back', '2026-11-10', true), row('back', '2026-11-20', false, 1, 'logical-1'),
                // Legacy -1 schedule-wide rows.
                row('legacyMid', '1970-01-01'), row('legacyMid', '2026-11-17', true, -1, null),
                row('legacyDay1', '1970-01-01'), row('legacyDay1', '2026-11-01', true, -1, null)
            ]
        };
        const { data } = load(tables);
        const nov = await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 10);
        assert(same(slotsOf(nov, 'kasiyev'), [0]) && !nov.hiddenStudentIds.includes('kasiyev'),
            'hide dated 23 Nov → still in the old slot for November');
        const dec = await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 11);
        assert(same(slotsOf(dec, 'kasiyev'), []) && dec.hiddenStudentIds.includes('kasiyev'), '…and gone from December');
        assert(same(slotsOf(nov, 'day1'), []) && nov.hiddenStudentIds.includes('day1'), 'hide dated 1 Nov still hides all of November');
        assert(same(slotsOf(nov, 'old'), []), 'hide dated before the month still hides');
        assert(same(slotsOf(nov, 'twice'), []), 'mid-month hide over an earlier hide stays hidden');
        assert(same(slotsOf(nov, 'orphan'), []) && nov.hiddenStudentIds.includes('orphan'), 'no previous version → hidden');
        assert(same(slotsOf(nov, 'back').sort(), [0, 1]), 're-added mid-month: old slot for the first part, new slot too');
        assert(same(slotsOf(nov, 'legacyMid'), [0]), 'legacy -1 row dated mid-month does not hide the month');
        assert(same(slotsOf(dec, 'legacyMid'), []), 'legacy -1 row hides the next month');
        assert(same(slotsOf(nov, 'legacyDay1'), []), 'legacy -1 row dated day 1 hides the month');
        const flag = (r, id) => r.assignments.filter(a => a.studentId === id).map(a => a.midMonthOnly);
        assert(same(flag(nov, 'kasiyev'), [true]), 'slot kept by a mid-month hide is flagged midMonthOnly');
        assert(same(flag(nov, 'legacyMid'), [true]), 'slot kept by a mid-month -1 row is flagged midMonthOnly');
        assert(same(flag(nov, 'back').sort(), [false, true]), 're-added slot is not flagged, the old one is');
    }

    console.log('\nTask 2 — admin-v2 drops mid-month-only slots without marks');
    {
        const start = ADMIN_SRC.indexOf('async function loadAttendanceData(');
        const body = ADMIN_SRC.slice(start, ADMIN_SRC.indexOf('\nasync function ', start + 10));
        const from = body.indexOf('const _studentsWithMarks');
        const snippet = body.slice(from, body.indexOf('!a.midMonthOnly || _studentsWithMarks.has(a.studentId));', from) + 57);
        const ctx = {
            attendanceCalendarData: [{ id: 'marked', attendance: [{}] }, { id: 'empty', attendance: [] }, { id: 'stay', attendance: [] }],
            allSavedAssignments: [
                { studentId: 'marked', midMonthOnly: true },
                { studentId: 'empty', midMonthOnly: true },
                { studentId: 'stay', midMonthOnly: false }
            ]
        };
        vm.createContext(ctx);
        vm.runInContext(snippet + '\nthis.out = savedAssignments.map(a => a.studentId);', ctx);
        assert(same(ctx.out, ['marked', 'stay']), 'moved mid-month with no marks here → no row; with marks → row kept');
    }

    console.log('\nTask 3 — history students (left the branch) in past months');
    {
        const students = [
            { id: 'stay', student_code: 'CE-1', first_name: 'Stay', last_name: 'A', coach_id: 'azamat', branch_id: B, status: 'active' },
            { id: 'abylay', student_code: 'CE-2', first_name: 'Abylay', last_name: 'Serik', coach_id: 'vasily', branch_id: 'debut', status: 'active' },
            { id: 'eldar', student_code: null, first_name: 'Eldar', last_name: 'Oralkhan', coach_id: 'chingis', branch_id: 'almaty1', status: 'active' }
        ];
        const attendance = [
            { id: 'm1', student_id: 'abylay', branch_id: B, attendance_date: '2026-10-06', schedule_type: 'tue_thu', time_slot: null, status: 'present', updated_at: '1' },
            { id: 'm2', student_id: 'eldar', branch_id: B, attendance_date: '2026-10-08', schedule_type: 'tue_thu', time_slot: null, status: 'absent', updated_at: '2' },
            { id: 'm3', student_id: 'stay', branch_id: B, attendance_date: '2026-10-08', schedule_type: 'tue_thu', time_slot: null, status: 'present', updated_at: '3' }
        ];
        const history = [{ student_id: 'abylay', coach_id_at_month: 'azamat' }, { student_id: 'eldar', coach_id_at_month: 'chingis' }];
        const rpcs = { get_attendance_history_students: () => ({ data: history, error: null }) };
        const ids = res => res.students.map(s => s.id);

        const { data, log } = load({ students, attendance }, rpcs);
        const coach = await data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, 'azamat');
        assert(same(ids(coach), ['stay', 'abylay']), "coach view: own students + history students who were this coach's that month");
        assert(coach.students[1].historical === true && coach.students[0].historical === undefined, 'history rows are flagged');
        assert(coach.attendance.abylay['2026-10-06'].status === 'present', "their marks are in the attendance map");
        const call = log.find(l => l.rpc);
        assert(same(call.args, { p_branch_id: B, p_schedule_type: 'tue_thu', p_month: '2026-10-01' }), 'RPC called with branch, schedule, month start');

        const all = await load({ students, attendance }, rpcs).data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, null);
        assert(same(ids(all), ['stay', 'eldar', 'abylay']), "'all' view: every history student, by last name");
        const other = await load({ students, attendance }, rpcs).data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, 'vasily');
        assert(same(ids(other), []), 'another coach sees none of them');

        const { data: d2, log: log2 } = load({ students, attendance }, rpcs);
        await d2.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, 'unassigned');
        await d2.getAttendanceCalendarData(B, null, 2026, 10, null);
        assert(!log2.some(l => l.rpc), "no RPC for the 'unassigned' view or without a schedule");

        const dup = { get_attendance_history_students: () => ({ data: [{ student_id: 'stay', coach_id_at_month: 'azamat' }], error: null }) };
        const dedup = await load({ students, attendance }, dup).data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, 'azamat');
        assert(same(ids(dedup), ['stay']), 'never duplicates a current student');

        const baseline = await load({ students, attendance }, {}).data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, 'azamat');
        assert(same(ids(baseline), ['stay']) && Object.keys(baseline.attendance).length === 3, 'RPC missing → exactly today\'s list (fail open)');
        const throwing = { get_attendance_history_students: () => { throw new Error('network'); } };
        const thrown = await load({ students, attendance }, throwing).data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, null);
        assert(same(ids(thrown), ['stay']), 'RPC throwing → fail open');
        const noStudents = await load({ students, attendance }, { get_attendance_history_students: { data: [{ student_id: 'ghost', coach_id_at_month: null }], error: null } })
            .data.getAttendanceCalendarData(B, 'tue_thu', 2026, 10, null);
        assert(same(ids(noStudents), ['stay']), 'unknown student id is dropped');
    }

    console.log('\nTask 3 — admin-v2 gives history students a row');
    {
        const start = ADMIN_SRC.indexOf('async function loadAttendanceData(');
        const body = ADMIN_SRC.slice(start, ADMIN_SRC.indexOf('\nasync function ', start + 10));
        assert(/historical: student\.historical === true/.test(body), 'history flag carried into attendanceCalendarData');
        assert(/filter\(s => !hiddenIdSet\.has\(s\.id\) \|\| s\.historical\)/.test(body), 'not dropped by the hidden-student filter');
        assert(/if \(student\.historical && student\.timeSlotIndexes\.length === 0\) \{\s*student\.timeSlotIndexes = \[0\];\s*attendanceCurrentScheduleStudents\.add\(student\.id\);/.test(body),
            'no slot that month → first slot, and kept by the schedule filter');
        const fallback = body.indexOf('student.timeSlotIndexes = [0]');
        assert(fallback > body.indexOf('student.timeSlotIndexes = Array.from(assignmentMap.get(student.id))'),
            'their slot as of the month wins over the first-slot fallback');

        // Run the fallback + hidden filter on in-memory rows.
        const ctx = { attendanceCurrentScheduleStudents: new Set() };
        vm.createContext(ctx);
        const fb = body.slice(body.indexOf('for (const student of attendanceCalendarData) {', fallback - 200));
        const loop = fb.slice(0, fb.indexOf('\n        }\n') + 10);
        ctx.attendanceCalendarData = [
            { id: 'a', historical: true, timeSlotIndexes: [] },
            { id: 'b', historical: true, timeSlotIndexes: [2] },
            { id: 'c', historical: false, timeSlotIndexes: [] }
        ];
        vm.runInContext(loop, ctx);
        assert(same(ctx.attendanceCalendarData.map(s => s.timeSlotIndexes), [[0], [2], []]), 'fallback: [0] only for slot-less history rows');
        assert(same([...ctx.attendanceCurrentScheduleStudents], ['a']), 'fallback row joins the current-schedule set');
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
