/**
 * Regression: attendance marks "vanished" for Debut coaches (2026-12-02).
 *
 * PostgREST caps every response at max_rows=1000. getAttendanceCalendarData
 * read a whole branch+schedule+month in one request ordered updated_at ASC,
 * so once a month passed 1000 rows (Debut tue_thu Nov 2026: 1074) the NEWEST
 * marks were dropped — and re-ticking a mark bumped updated_at, hiding it again.
 *
 * Runs the REAL supabase-data.js and loadStudentScheduleAssignments from
 * admin-v2.js against a fake supabase client that enforces the 1000-row cap.
 *
 * Run: node tests/test-attendance-1000-row-cap.js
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
    else      { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

function extractFunction(src, name) {
    const start = src.indexOf(`async function ${name}(`);
    if (start === -1) throw new Error(`function ${name} not found`);
    const open = src.indexOf('{', src.indexOf(')', start));
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}`);
}

const MAX_ROWS = 1000;

// Minimal PostgREST-like query builder: thenable, filters, ordering, range,
// exact count, and the server-side max_rows cap.
function makeClient(tables, log) {
    return {
        from(table) {
            const filters = [];
            const orders = [];
            let range = null;
            let wantCount = false;
            const b = {
                select(_cols, opts) { wantCount = !!(opts && opts.count === 'exact'); return b; },
                eq(col, v) { filters.push(r => r[col] === v); return b; },
                gte(col, v) { filters.push(r => r[col] >= v); return b; },
                lte(col, v) { filters.push(r => r[col] <= v); return b; },
                is(col, v) { filters.push(r => r[col] === v); return b; },
                or() { return b; },
                order(col, opts = {}) { orders.push([col, opts.ascending !== false]); return b; },
                range(from, to) { range = [from, to]; return b; },
                then(resolve, reject) {
                    log.push({ table, range });
                    let rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
                    rows.sort((a, c) => {
                        for (const [col, asc] of orders) {
                            if (a[col] === c[col]) continue;
                            return (a[col] < c[col] ? -1 : 1) * (asc ? 1 : -1);
                        }
                        return 0;
                    });
                    const count = rows.length;
                    if (range) rows = rows.slice(range[0], range[1] + 1);
                    rows = rows.slice(0, MAX_ROWS);
                    return Promise.resolve({ data: rows, error: null, count: wantCount ? count : null })
                        .then(resolve, reject);
                }
            };
            return b;
        }
    };
}

// Debut-like fixture: 60 students x 18 lesson days = 1080 rows (> 1000) in
// tue_thu Nov 2026. The newest-updated rows are the Nov 26 column.
const BRANCH = 'debut';
const students = [];
const attendance = [];
const days = [4, 6, 11, 13, 18, 20, 25, 26, 27, 3, 5, 10, 12, 17, 19, 24, 28, 29];
for (let s = 0; s < 60; s++) {
    const sid = `s${String(s).padStart(3, '0')}`;
    students.push({ id: sid, student_code: null, first_name: 'F', last_name: `L${sid}`, coach_id: 'azamat', branch_id: BRANCH, status: 'active' });
    days.forEach((d, i) => {
        const date = `2026-11-${String(d).padStart(2, '0')}`;
        attendance.push({
            id: `a-${sid}-${date}`, student_id: sid, branch_id: BRANCH, attendance_date: date,
            schedule_type: 'tue_thu', time_slot: null, status: 'present', notes: null,
            // Nov 26 marks were saved last, all in the same second (shared updated_at).
            updated_at: d === 26 ? '2026-11-27T20:20:00Z' : `2026-11-${String(10 + i).padStart(2, '0')}T10:00:00Z`
        });
    });
}
// Older months of present marks for the branch-wide schedule-assignment read.
for (let i = 0; i < 2500; i++) {
    const sid = students[i % 60].id;
    attendance.push({ id: `old-${i}`, student_id: sid, branch_id: BRANCH, attendance_date: '2026-09-01',
        schedule_type: 'sat_sun', time_slot: `t${i}`, status: 'present', updated_at: '2026-09-01T00:00:00Z' });
}

function loadData(log) {
    const window = { supabaseClient: makeClient({ attendance, students, student_time_slot_assignments: [] }, log) };
    const ctx = { window, console: { log() {}, warn() {}, error() {} }, document: undefined, setTimeout, Promise };
    vm.createContext(ctx);
    vm.runInContext(DATA_SRC, ctx);
    return { ctx, window };
}

(async () => {
    console.log('\ngetAttendanceCalendarData pages past the 1000-row cap');
    {
        const log = [];
        const { window } = loadData(log);
        const res = await window.supabaseData.getAttendanceCalendarData(BRANCH, 'tue_thu', 2026, 11, 'azamat');
        const marks = Object.values(res.attendance).reduce((n, m) => n + Object.keys(m).length, 0);
        assert(marks === 60 * 18, `all 1080 marks returned (got ${marks})`);
        const nov26 = students.filter(s => res.attendance[s.id]?.['2026-11-26']?.status === 'present').length;
        assert(nov26 === 60, `newest column (Nov 26) fully present (got ${nov26}/60)`);
        const pages = log.filter(l => l.table === 'attendance').length;
        assert(pages === 2, `attendance fetched in 2 pages (got ${pages})`);
    }

    console.log('\ngetTimeSlotAssignments uses paging');
    {
        const src = DATA_SRC.slice(DATA_SRC.indexOf('async getTimeSlotAssignments('));
        const body = src.slice(0, src.indexOf('hiddenStudentIds: [] };'));
        assert(/_fetchAllPages\(/.test(body), 'student_time_slot_assignments read goes through _fetchAllPages');
    }

    console.log('\nloadStudentScheduleAssignments (admin-v2) counts every present row');
    {
        const log = [];
        const { window } = loadData(log);
        const ctx = { window, console: { log() {}, warn() {}, error() {} }, attendanceStudentScheduleAssignments: {} };
        vm.createContext(ctx);
        vm.runInContext(`var attendanceStudentScheduleAssignments = {};\n${extractFunction(ADMIN_SRC, 'loadStudentScheduleAssignments')}\nthis.get = () => attendanceStudentScheduleAssignments;`, ctx);
        await ctx.loadStudentScheduleAssignments(BRANCH);
        const fetched = log.filter(l => l.table === 'attendance');
        // 1080 tue_thu + 2500 sat_sun present rows = 3580 → 4 pages
        assert(fetched.length === 4, `4 pages requested (got ${fetched.length})`);
        const map = ctx.get();
        assert(Object.keys(map).length === 60, `all 60 students assigned (got ${Object.keys(map).length})`);
        // ~41 sat_sun rows vs 18 tue_thu per student → sat_sun wins only if all pages counted
        assert(Object.values(map).every(v => v === 'sat_sun'), 'majority schedule computed from the full row set');
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
