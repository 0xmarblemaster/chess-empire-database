/**
 * PRD_ATTENDANCE_TRANSFER.md — computeTransferMapping (attendance-transfer.js),
 * the JS mirror of transfer_student_schedule's mapping rule (migration 111).
 * Run: node tests/test-attendance-transfer-mapping.js
 */

'use strict';

const path = require('path');
const { computeTransferMapping, scheduleDatesInMonth, TRANSFER_SCHEDULE_WEEKDAYS } =
    require(path.join(__dirname, '..', 'attendance-transfer.js'));

let passed = 0;
let failed = 0;
function assertEqual(actual, expected, msg) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) { passed++; console.log(`  ✓ ${msg}`); }
    else {
        failed++;
        console.error(`  ✗ FAIL: ${msg}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
    }
}

const mark = (id, date, status = 'present', created_at = `${date}T10:00:00Z`) =>
    ({ attendance_id: id, attendance_date: date, status, created_at });
const pairs = r => r.moved.map(m => `${m.from_date}>${m.to_date}`);

console.log('\nMon-Wed → Tue-Thu, Dec 2026 (PRD example)');
{
    const r = computeTransferMapping([mark('b', '2026-12-09'), mark('a', '2026-12-07')], 'tue_thu', '2026-12-01', []);
    assertEqual(pairs(r), ['2026-12-07>2026-12-01', '2026-12-09>2026-12-03'], 'Mon 7 → Tue 1, Wed 9 → Thu 3');
    assertEqual([r.moved_count, r.overflow_count], [2, 0], 'counts 2 / 0');
    assertEqual(r.moved.map(m => m.attendance_id), ['a', 'b'], 'ordered by date, ids kept');
}

console.log('\nMon-Wed-Fri → Tue-Thu overflow');
{
    const src = scheduleDatesInMonth('mon_wed_fri', '2026-12-01').map((d, i) => mark(`m${i}`, d));
    const r = computeTransferMapping(src, 'tue_thu', '2026-12-01', []);
    assertEqual(src.length, 13, 'Dec 2026 has 13 Mon/Wed/Fri dates');
    assertEqual([r.moved_count, r.overflow_count], [10, 3], '10 moved onto 10 Tue/Thu dates, 3 overflow');
    assertEqual(r.overflow.map(o => o.from_date), ['2026-12-25', '2026-12-28', '2026-12-30'], 'latest marks overflow');
    assertEqual(r.overflow[0].to_date, undefined, 'overflow entries have no to_date');
}

console.log('\nOccupied target dates are skipped');
{
    const r = computeTransferMapping([mark('a', '2026-12-02'), mark('b', '2026-12-07'), mark('c', '2026-12-09')],
        'tue_thu', '2026-12-01', ['2026-12-03']);
    assertEqual(pairs(r), ['2026-12-02>2026-12-01', '2026-12-07>2026-12-08', '2026-12-09>2026-12-10'], 'Thu 3 skipped');
}

console.log('\nEmpty source');
{
    const r = computeTransferMapping([], 'tue_thu', '2026-12-01', []);
    assertEqual(r, { moved: [], overflow: [], moved_count: 0, overflow_count: 0 }, 'nothing moved');
    assertEqual(computeTransferMapping(null, 'tue_thu', '2026-12-01').moved_count, 0, 'null source tolerated');
}

console.log('\nSat-Sun → Mon-Wed');
{
    const r = computeTransferMapping([mark('a', '2026-12-05'), mark('b', '2026-12-06'), mark('c', '2026-12-12')],
        'mon_wed', '2026-12-01', []);
    assertEqual(pairs(r), ['2026-12-05>2026-12-02', '2026-12-06>2026-12-07', '2026-12-12>2026-12-09'], 'Sat/Sun → Wed 2, Mon 7, Wed 9');
}

console.log('\n30-day and February months');
{
    assertEqual(scheduleDatesInMonth('tue_thu', '2026-11-01').slice(-1), ['2026-11-26'], 'Nov 2026 ends on Thu 26 (no Nov 31)');
    assertEqual(scheduleDatesInMonth('mon_wed', '2026-11-01').slice(-1), ['2026-11-30'], 'Nov 30 (Mon) included');
    assertEqual(scheduleDatesInMonth('sat_sun', '2027-02-01').slice(-1), ['2027-02-28'], 'Feb 2027 ends on Sun 28');
    assertEqual(scheduleDatesInMonth('tue_thu', '2028-02-01').slice(-1), ['2028-02-29'], 'leap Feb 2028 includes Tue 29');
    const src = scheduleDatesInMonth('mon_wed', '2026-11-01').map((d, i) => mark(`n${i}`, d));
    const r = computeTransferMapping(src, 'tue_thu', '2026-11-01', []);
    assertEqual([r.moved_count, r.overflow_count], [8, 1], 'Nov: 9 Mon/Wed marks → 8 Tue/Thu, 1 overflow');
    assertEqual(r.moved.every(m => m.to_date.startsWith('2026-11-')), true, 'targets stay inside the month');
}

console.log('\nMarks outside the month are ignored');
{
    const r = computeTransferMapping([mark('old', '2026-11-30'), mark('a', '2026-12-07')], 'tue_thu', '2026-12-01', []);
    assertEqual(r.moved.map(m => m.attendance_id), ['a'], 'Nov 30 mark not moved');
    assertEqual(r.overflow, [], 'nor counted as overflow');
}

console.log('\nStatus preserved');
{
    const statuses = ['present', 'excused', 'absent', 'no_homework'];
    const src = ['2026-12-02', '2026-12-07', '2026-12-09', '2026-12-14'].map((d, i) => mark(`s${i}`, d, statuses[i]));
    const r = computeTransferMapping(src, 'tue_thu', '2026-12-01', []);
    assertEqual(r.moved.map(m => m.status), statuses, 'every mark type carries over unchanged');
}

console.log('\nSame-date ties ordered by created_at');
{
    const r = computeTransferMapping([
        mark('late', '2026-12-07', 'present', '2026-12-07T12:00:00Z'),
        mark('early', '2026-12-07', 'absent', '2026-12-07T09:00:00Z')
    ], 'tue_thu', '2026-12-01', []);
    assertEqual(r.moved.map(m => m.attendance_id), ['early', 'late'], 'created_at breaks ties');
}

console.log('\nWeekday map matches getScheduleDates');
{
    assertEqual(TRANSFER_SCHEDULE_WEEKDAYS, {
        mon_wed: [1, 3], mon_wed_fri: [1, 3, 5], tue_thu: [2, 4],
        wed_fri: [3, 5], sat_sun: [0, 6], mon_fri: [1, 2, 3, 4, 5]
    }, 'six schedules, Sunday = 0');
    let threw = false;
    try { scheduleDatesInMonth('bogus', '2026-12-01'); } catch (e) { threw = true; }
    assertEqual(threw, true, 'unknown schedule throws');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
