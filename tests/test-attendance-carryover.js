/**
 * PRD_ATTENDANCE_CARRYOVER.md — display-only attendance carry-over.
 * Run: node tests/test-attendance-carryover.js
 */

'use strict';

const path = require('path');

const ROOT = path.resolve(__dirname, '..');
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
    students: [{ id: ALI }], marks, hides: [], ...extra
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
    // Hide instead of a later own mark also counts as departure.
    const hides = [{ student_id: ALI, branch_id: HALYK, schedule_type: 'mon_wed', effective_from: '2026-12-01' }];
    assert(days(carry(11, ALI_NOV, { hides })[ALI] || []).length === 8, 'hide on the old slot also triggers carry-over');
    const oldHide = [{ student_id: ALI, branch_id: HALYK, schedule_type: 'mon_wed', effective_from: '2026-10-01' }];
    assert(same(carry(11, ALI_NOV, { hides: oldHide }), {}), 'hide dated before month(lastF) does not count');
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

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
