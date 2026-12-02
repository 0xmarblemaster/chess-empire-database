/**
 * PRD_ATTENDANCE_CARRYOVER.md — display-only attendance carry-over.
 * Run: node tests/test-attendance-carryover.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const CARRY_SRC = read('attendance-carryover.js');
const DATA_SRC = read('supabase-data.js');
const ADMIN_SRC = read('admin-v2.js');
const { computeCarriedMarks, mapDates } = require(path.join(ROOT, 'attendance-carryover.js'));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const HALYK = 'halyk';
const OTHER = 'other-branch';
const ALI = 'ali';
const mark = (date, branch, schedule, status = 'present', student = ALI) =>
    ({ student_id: student, branch_id: branch, schedule_type: schedule, attendance_date: date, status, time_slot: null });
const nov = d => `2026-11-${String(d).padStart(2, '0')}`;
const days = list => list.map(c => Number(c.date.slice(8)));

// Ali: Halyk mon_wed (Aleksandr) → Halyk tue_thu (Andrei) on 1 Dec.
const ALI_NOV = [2, 4, 9, 11, 16, 18, 23, 30].map(d => mark(nov(d), HALYK, 'mon_wed'));
const ALI_DEC_OWN = [mark('2026-12-01', HALYK, 'tue_thu'), mark('2026-12-03', HALYK, 'tue_thu')];
const carry = (month, marks, extra = {}) => computeCarriedMarks({
    branchId: HALYK, scheduleType: 'tue_thu', year: 2026, month,
    students: [{ id: ALI }], marks, today: '2026-12-02', ...extra
});

console.log('\n=== Ali fixture ===');
{
    const out = carry(11, [...ALI_NOV, ...ALI_DEC_OWN]);
    assert(same(days(out[ALI] || []), [3, 5, 10, 12, 17, 19, 24, 26]), 'Nov tue_thu shows 3,5,10,12,17,19,24,26');
    assert(out[ALI].every(c => c.status === 'present' && c.sourceBranchId === HALYK && c.sourceSchedule === 'mon_wed'),
        'carried marks keep status and source info');
    assert(out[ALI].find(c => c.date === nov(26)).sourceDate === nov(30), 'Mon 30 (week target Tue 1 Dec) → nearest free 26');
    // October view only sees marks >= 1 Oct, but lastF is in Nov.
    assert(same(carry(10, [...ALI_NOV, ...ALI_DEC_OWN]), {}), 'nothing carried into October');
    // December view only gets marks >= 1 Dec (no foreign marks there).
    assert(same(carry(12, ALI_DEC_OWN), {}), 'nothing carried into December');
    // Hide instead of a later own mark also counts as departure (slot-aware).
    const asg = (slot, hidden, from, student = ALI, schedule = 'mon_wed') =>
        ({ student_id: student, branch_id: HALYK, schedule_type: schedule, time_slot_index: slot, logical_slot_id: null, hidden, effective_from: from });
    const hidSlot = { assignments: [asg(0, false, '2026-10-01'), asg(0, true, '2026-12-01')], exclusions: [] };
    assert(days(carry(11, ALI_NOV, { slots: hidSlot })[ALI] || []).length === 8, 'hide on his only old slot triggers carry-over');
    const futureHide = { assignments: [asg(0, false, '2026-10-01'), asg(0, true, '2026-12-15')], exclusions: [] };
    assert(same(carry(11, ALI_NOV, { slots: futureHide }), {}), 'hide dated after today does not count yet');
    const twoSlots = { assignments: [asg(0, false, '2026-10-01'), asg(0, true, '2026-12-01'), asg(1, false, '2026-10-01')], exclusions: [] };
    assert(same(carry(11, ALI_NOV, { slots: twoSlots }), {}), 'one slot hidden but another live slot in old table → nothing carried');
    const excluded = { assignments: [asg(0, false, '2026-10-01')],
        exclusions: [{ student_id: ALI, branch_id: HALYK, schedule_type: 'mon_wed', time_slot_index: 0, logical_slot_id: null, effective_from: '2026-12-01' }] };
    assert(days(carry(11, ALI_NOV, { slots: excluded })[ALI] || []).length === 8, 'exclusion of his only old slot triggers carry-over');
}

console.log('\n=== Branch-only change ===');
{
    const marks = [nov(3), nov(5), nov(10)].map(d => mark(d, OTHER, 'tue_thu', 'absent'));
    const out = carry(11, marks);
    assert(same(days(out[ALI] || []), [3, 5, 10]), 'same schedule → same dates');
    assert(out[ALI].every(c => c.status === 'absent'), 'all statuses carried');
}

console.log('\n=== Dual enrolment / re-entry / still current ===');
{
    // Erkin Aslan regression: sat_sun marks, still enrolled in sat_sun, empty tue_thu row.
    const ERKIN_SAT = [1, 7, 8, 14, 15, 21, 22, 28].map(d => mark(nov(d), HALYK, 'sat_sun'));
    const erkinSlots = { assignments: [
        { student_id: ALI, branch_id: HALYK, schedule_type: 'sat_sun', time_slot_index: 2, logical_slot_id: null, hidden: false, effective_from: '2026-10-01' }
    ], exclusions: [] };
    assert(same(carry(11, ERKIN_SAT, { slots: erkinSlots }), {}), 'Erkin: still live in old table, no own marks → nothing carried');
    // Alinur regression: own tue_thu marks in October (lookback) before the foreign marks.
    const lookback = [mark('2026-10-06', HALYK, 'tue_thu'), mark(nov(2), HALYK, 'mon_wed'), mark(nov(4), HALYK, 'mon_wed'),
        mark('2026-12-01', HALYK, 'tue_thu')];
    assert(same(carry(11, lookback), {}), 'own mark in an earlier month (two-table student) → nothing carried');
    // Ali's real history: Tue-Thu in Aug/early Sep, Mon-Wed Sep-Nov, back to Tue-Thu in Dec.
    const earlierStint = [mark('2026-08-04', HALYK, 'tue_thu'), mark('2026-09-03', HALYK, 'tue_thu'), ...ALI_NOV, ...ALI_DEC_OWN];
    assert(days(carry(11, earlierStint)[ALI] || []).length === 8, 'own marks older than the previous month (earlier stint) do not block carry-over');

    const interleaved = [
        mark(nov(2), HALYK, 'mon_wed'), mark(nov(3), HALYK, 'tue_thu'),
        mark(nov(4), HALYK, 'mon_wed'), mark(nov(5), HALYK, 'tue_thu'),
        mark('2026-12-01', HALYK, 'tue_thu')
    ];
    assert(same(carry(11, interleaved), {}), 'interleaved marks in both slots → nothing carried');

    const reentered = [...ALI_NOV, mark(nov(3), HALYK, 'tue_thu'), ...ALI_DEC_OWN];
    assert(same(carry(11, reentered), {}), 'coach re-entered (own mark in M <= lastF) → nothing carried');

    assert(same(carry(11, ALI_NOV), {}), 'old slot still current (same branch, no hide, no later own mark) → nothing carried');
}

console.log('\n=== Collisions ===');
{
    const map = (sourceDates, taken, src = 'mon_wed', dst = 'tue_thu') =>
        mapDates({ sourceDates, sourceSchedule: src, targetSchedule: dst, year: 2026, month: 11, taken: new Set(taken) });
    assert(same(map([nov(2), nov(4)], [nov(3)]), [nov(5), nov(10)]),
        'own mark wins: 2→3 taken → nearest free 5; 4→5 now taken → nearest free 10');
    assert(same(map([nov(11)], [nov(11)], 'mon_fri', 'mon_fri'), [nov(10)]), 'tie (10 vs 12) → earlier date');
    assert(same(map([nov(2)], [3, 5, 10, 12, 17, 19, 24, 26].map(nov)), [null]), 'no free target date → dropped');

    // End-to-end: own mark on 5 Nov (after lastF 4 Nov) wins over the carried 4→5.
    const marks = [mark(nov(2), HALYK, 'mon_wed'), mark(nov(4), HALYK, 'mon_wed', 'absent'), mark(nov(5), HALYK, 'tue_thu')];
    const out = carry(11, marks)[ALI] || [];
    assert(same(days(out), [3, 10]), 'own mark on 5 Nov wins; 4 Nov carried to nearest free 10');
    assert(out.find(c => c.date === nov(10)).status === 'absent', 'collided mark keeps its status');
}

// Minimal PostgREST-like builder; tables[name] is rows or { error }.
function makeClient(tables, log) {
    return {
        from(table) {
            const filters = [];
            let range = null;
            const b = {
                select() { return b; },
                eq(col, v) { filters.push(r => r[col] === v); return b; },
                gte(col, v) { filters.push(r => r[col] >= v); return b; },
                lte(col, v) { filters.push(r => r[col] <= v); return b; },
                is(col, v) { filters.push(r => r[col] === v); return b; },
                in(col, vs) { log.push({ table, in: vs.length }); filters.push(r => vs.includes(r[col])); return b; },
                or() { return b; },
                order() { return b; },
                range(from, to) { range = [from, to]; return b; },
                upsert() { log.push({ table, write: 'upsert' }); return b; },
                insert() { log.push({ table, write: 'insert' }); return b; },
                update() { log.push({ table, write: 'update' }); return b; },
                delete() { log.push({ table, write: 'delete' }); return b; },
                then(resolve, reject) {
                    const t = tables[table];
                    if (t && t.error) return Promise.resolve({ data: null, error: t.error }).then(resolve, reject);
                    let rows = (t || []).filter(r => filters.every(f => f(r)));
                    if (range) rows = rows.slice(range[0], range[1] + 1);
                    return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
                }
            };
            return b;
        },
        rpc() { return Promise.resolve({ data: [], error: null }); }
    };
}

function load(tables, withCarryover = true) {
    const log = [];
    const window = { supabaseClient: makeClient(tables, log) };
    const ctx = { window, console: { log() {}, warn() {}, error() {} }, Promise };
    vm.createContext(ctx);
    if (withCarryover) vm.runInContext(CARRY_SRC, ctx);
    vm.runInContext(DATA_SRC, ctx);
    return { data: window.supabaseData, log };
}

// Text from `from` through the brace that closes the first `{` at/after `open`.
function extractBlock(src, open, from = open) {
    let depth = 0;
    for (let i = src.indexOf('{', open); i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) return src.slice(from, i + 1);
    }
    throw new Error('unbalanced braces');
}

// A top-level `function name(...) {...}` (async or not).
function extractFn(src, name) {
    let start = src.indexOf(`async function ${name}(`);
    if (start === -1) start = src.indexOf(`function ${name}(`);
    if (start === -1) throw new Error(`function ${name} not found`);
    return extractBlock(src, src.indexOf(')', start), start);
}

(async () => {
    console.log('\n=== supabase-data wiring ===');
    {
        const students = [{ id: ALI, student_code: null, first_name: 'Ali', last_name: 'Turabay', coach_id: 'andrei', branch_id: HALYK, status: 'active' }];
        const attendance = [...ALI_NOV, ...ALI_DEC_OWN].map((m, i) => ({ id: `a${i}`, updated_at: String(i), ...m }));
        const tables = { students, attendance, student_time_slot_assignments: [], student_slot_exclusions: [] };

        const { data, log } = load(tables);
        const res = await data.getAttendanceCalendarData(HALYK, 'tue_thu', 2026, 11, null);
        assert(same(days(res.carried[ALI] || []), [3, 5, 10, 12, 17, 19, 24, 26]), 'getAttendanceCalendarData returns `carried`');
        assert(Object.keys(res.attendance).length === 0, 'own attendance map unchanged (no Nov tue_thu rows)');
        assert(!log.some(l => l.write), 'no writes to the database');

        const empty = await load(tables).data.getAttendanceCalendarData(HALYK, null, 2026, 11, null);
        assert(same(empty.carried, {}), 'no schedule → nothing carried');

        const broken = { ...tables, student_slot_exclusions: { error: { message: 'boom' } } };
        const failOpen = await load(broken).data.getAttendanceCalendarData(HALYK, 'tue_thu', 2026, 11, null);
        assert(same(failOpen.carried, {}) && failOpen.students.length === 1, 'error → carried {} and the table still loads');
        const noModule = await load(tables, false).data.getAttendanceCalendarData(HALYK, 'tue_thu', 2026, 11, null);
        assert(same(noModule.carried, {}), 'module missing → carried {}');

        const many = Array.from({ length: 250 }, (_, i) => ({ ...students[0], id: `s${i}` }));
        const { data: d3, log: log3 } = load({ ...tables, students: many });
        await d3.getAttendanceCalendarData(HALYK, 'tue_thu', 2026, 11, null);
        const chunks = log3.filter(l => l.table === 'attendance' && l.in).map(l => l.in);
        assert(same(chunks, [100, 100, 50]), 'student ids queried in chunks of <= 100');
    }

    console.log('\n=== admin-v2 merge ===');
    {
        const start = ADMIN_SRC.indexOf('attendanceCalendarData = rawData.students.map(student => {');
        const snippet = ADMIN_SRC.slice(start, ADMIN_SRC.indexOf('\n                });', start) + 20);
        const ctx = {
            attendanceCalendarData: null,
            rawData: {
                students: [{ id: ALI }, { id: 'old', historical: true }],
                attendance: { [ALI]: { [nov(5)]: { id: 'own', status: 'absent', timeSlot: null } } },
                carried: {
                    [ALI]: [{ date: nov(3), status: 'present', sourceDate: nov(2), sourceBranchId: HALYK, sourceSchedule: 'mon_wed' },
                        { date: nov(5), status: 'present', sourceDate: nov(4), sourceBranchId: HALYK, sourceSchedule: 'mon_wed' }],
                    old: [{ date: nov(3), status: 'present', sourceDate: nov(2), sourceBranchId: HALYK, sourceSchedule: 'mon_wed' }]
                }
            }
        };
        vm.createContext(ctx);
        vm.runInContext(snippet, ctx);
        const ali = ctx.attendanceCalendarData[0].attendance;
        const c3 = ali.find(a => a.attendance_date === nov(3));
        assert(c3 && c3.carried === true && c3.id === null && c3.sourceDate === nov(2) && c3.sourceSchedule === 'mon_wed',
            'carried mark merged with carried flag and source info');
        assert(ali.filter(a => a.attendance_date === nov(5)).length === 1 && ali.find(a => a.attendance_date === nov(5)).id === 'own',
            'own record wins on the same date');
        assert(ctx.attendanceCalendarData[1].attendance.length === 0, 'historical rows get no carried marks');

        const from = ADMIN_SRC.indexOf('const _studentsWithMarks');
        const marksSnippet = ADMIN_SRC.slice(from, ADMIN_SRC.indexOf(';', from) + 1);
        const ctx2 = { attendanceCalendarData: [{ id: 'carriedOnly', attendance: [{ carried: true }] }, { id: 'own', attendance: [{}] }] };
        vm.createContext(ctx2);
        vm.runInContext(marksSnippet + '\nthis.out = [..._studentsWithMarks];', ctx2);
        assert(same(ctx2.out, ['own']), 'carried marks do not count in _studentsWithMarks');
        assert(/s\.attendance\.every\(a => a\.carried\)/.test(ADMIN_SRC), 'time-slot filter treats carried-only students as having no marks');
        assert(/carried" title="\$\{escapeHtml\(carriedMarkTitle\(attendance\)\)\}/.test(ADMIN_SRC), 'carried cell gets class + tooltip');
    }

    console.log('\n=== Carried cell is read-only ===');
    {
        const fns = ['findAttendanceRecord', 'findAttendanceIndex', 'isCarriedAttendanceCell',
            'toggleAttendanceCheckbox', 'toggleAttendanceStatus'].map(n => extractFn(ADMIN_SRC, n)).join('\n');
        const run = async (record, fnCall) => {
            const calls = [];
            const toasts = [];
            const record$ = () => async (...args) => { calls.push(args); return { id: 'x' }; };
            const checkbox = { classList: { add() {}, remove() {} }, innerHTML: '' };
            const cell = { dataset: {}, textContent: '', className: '', querySelector: () => checkbox };
            const ctx = {
                window: {
                    branches: [{ id: HALYK, name: 'Halyk' }],
                    supabaseData: { upsertAttendance: record$(), deleteAttendance: record$(), deleteAttendanceByKey: record$() }
                },
                attendanceCurrentBranch: 'Halyk', attendanceCurrentSchedule: 'tue_thu', attendanceCurrentTimeSlot: 'all',
                attendanceCurrentMode: 'present', attendanceCurrentCoachName: null, attendanceStudentScheduleAssignments: {},
                attendanceCalendarData: [{ id: ALI, attendance: [record] }],
                t: k => k, showToast: (m) => toasts.push(m), console: { log() {}, warn() {}, error() {} },
                updateCheckboxUI() {}, updateRowAttendanceRate() {}, getLogicalSlotIdForTime: () => null,
                cell
            };
            vm.createContext(ctx);
            vm.runInContext(fns, ctx);
            await vm.runInContext(fnCall, ctx);
            return { calls, toasts };
        };
        const carried = { attendance_date: nov(3), status: 'present', time_slot: null, id: null, carried: true };
        const own = { attendance_date: nov(3), status: 'present', time_slot: null, id: 'own' };
        for (const fn of ['toggleAttendanceCheckbox', 'toggleAttendanceStatus']) {
            const r = await run(carried, `${fn}('${ALI}', '${nov(3)}', cell)`);
            assert(r.calls.length === 0, `${fn}: carried cell → no save/upsert/delete`);
            assert(same(r.toasts, ['admin.attendance.carried.readOnly']), `${fn}: carried cell → read-only toast`);
            const ctl = await run(own, `${fn}('${ALI}', '${nov(3)}', cell)`);
            assert(ctl.calls.length === 1, `${fn}: own cell still saves (control)`);
        }
    }

    console.log('\n=== Script tags, versions, i18n ===');
    {
        const scriptVersion = (html, file) =>
            Number((html.match(new RegExp(`${file.replace('.', '\\.')}\\?v=(\\d+)`)) || [])[1] || 0);
        const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && /<script[^>]+src="supabase-data\.js/.test(read(f)));
        assert(pages.length >= 6, `pages loading supabase-data.js found (${pages.join(', ')})`);
        for (const page of pages) {
            const html = read(page);
            const carry = html.search(/<script src="attendance-carryover\.js\?v=\d+"><\/script>/);
            assert(carry !== -1 && carry < html.indexOf('supabase-data.js?v='), `${page}: attendance-carryover.js loaded before supabase-data.js`);
            assert(/supabase-data\.js\?v=1797100003/.test(html), `${page}: supabase-data.js version bumped`);
        }
        for (const page of ['admin-v2.html', 'legacy-admin.html']) {
            assert(scriptVersion(read(page), 'admin-v2.js') >= 1797100000, `${page}: admin-v2.js version bumped`);
        }
        for (const page of fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && /i18n\.js\?v=/.test(read(f)))) {
            assert(scriptVersion(read(page), 'i18n.js') >= 1797100001, `${page}: i18n.js version bumped`);
        }

        const i18n = read('i18n.js');
        const literalStart = i18n.indexOf('{', i18n.indexOf('const translations = {'));
        const ctx = {};
        vm.createContext(ctx);
        vm.runInContext(`this.T = ${extractBlock(i18n, literalStart)};`, ctx);
        for (const lang of ['ru', 'kk', 'en']) {
            const title = ctx.T[lang]['admin.attendance.carried.title'];
            assert(typeof title === 'string' && ['{{branch}}', '{{days}}', '{{date}}'].every(p => title.includes(p)), `${lang}: carried tooltip key`);
            assert(typeof ctx.T[lang]['admin.attendance.carried.readOnly'] === 'string', `${lang}: read-only toast key`);
        }
        assert(ctx.T.ru['admin.attendance.carried.title'].startsWith('Перенесено из'), 'ru tooltip text per PRD');
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
