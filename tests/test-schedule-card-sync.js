/**
 * Student card vs attendance table schedule sync (2026-11-30 incident).
 *
 * Temirlan Akimguzhin showed in Almaty-1 / Emir / Sat-Sun 11:00-12:00 in the
 * attendance table but "Не назначено" on his card: the bucket had no
 * time_slots rows, attendance used the hard-coded fallback list, the card
 * reads only time_slots.
 * Covers:
 *   1. audit flags a fallback-only bucket (card blank, attendance 11:00-12:00).
 *   2. with migration 110's rows the card and attendance agree.
 *   3. migration 110 seeds exactly the fallback list getTimeSlotsForBranch
 *      returns for each bucket, idempotently.
 *   4. a placement in a tombstoned slot (Ismail Batyr shape) is a MISMATCH.
 *   5. online branches are skipped; a normal DB bucket is OK.
 *
 * Run: node tests/test-schedule-card-sync.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { loadResolvers, compareScheduleViews } = require('../scripts/audit-schedule-card-sync.js');

const ROOT = path.resolve(__dirname, '..');
const MIGRATION_110 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/110_seed_missing_fallback_slot_buckets.sql'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else      { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
function assertEqual(actual, expected, msg) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        passed++; console.log(`  ✓ ${msg}`);
    } else {
        failed++;
        console.error(`  ✗ FAIL: ${msg}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
    }
}

const lib = loadResolvers();

const ALMATY1 = '7d1946c8-183b-4ad9-8f49-77402bac2210';
const HALYK = 'b146c01e-4a37-440e-84e7-4540358a21b9';
const GAGARIN = '93bbd1be-8c11-4623-943f-d283894b2f91';
const DEBUT = 'debut-branch';
const ONLINE = 'online-branch';
const EMIR = 'eba2fdb6-77aa-407d-be93-d6a2244fdd2a';
const NAIL = '06993b49-2d2c-4534-ae3d-73e581a8560a';
const ASSYLKHAN = 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a';

const branches = [
    { id: ALMATY1, name: 'Almaty-1', is_online: false },
    { id: HALYK, name: 'Halyk Arena', is_online: false },
    { id: GAGARIN, name: 'Gagarin Park', is_online: false },
    { id: DEBUT, name: 'Debut', is_online: false },
    { id: ONLINE, name: 'Online', is_online: true }
];
const coaches = [
    { id: EMIR, first_name: 'Emir', last_name: 'Maksatovich' },
    { id: NAIL, first_name: 'Nail', last_name: 'Ildusovich' },
    { id: ASSYLKHAN, first_name: 'Assylkhan', last_name: 'Agbaevich' }
];
const NAMES = Object.fromEntries([...branches, ...coaches].map(x => [x.id, x.name || `${x.first_name} ${x.last_name}`]));

const temirlan = { id: 'temirlan', first_name: 'Temirlan', last_name: 'Akimguzhin', coach_id: EMIR };
// Legacy row (no logical id), Sat-Sun slot 2, visible since January.
const temirlanRow = { student_id: 'temirlan', branch_id: ALMATY1, schedule_type: 'sat_sun', time_slot_index: 2,
    logical_slot_id: null, effective_from: '2026-01-01', hidden: false, updated_at: '2026-01-10T00:00:00Z' };

// Parse migration 110's VALUES into time_slots rows.
const seeded = [...MIGRATION_110.matchAll(/\('([0-9a-f-]{36})', '([0-9a-f-]{36})', '(\w+)', (\d+), '([\d:]+)', '([\d:]+)'\)/g)]
    .map((m, i) => ({ branch_id: m[1], coach_id: m[2], schedule_type: m[3], slot_index: +m[4],
        start_time: `${m[5]}:00`, end_time: `${m[6]}:00`, effective_from: '1970-01-01', deleted_at: null, logical_slot_id: `seed-${i}` }));

console.log('\n=== 1. fallback-only bucket is flagged ==============================\n');
{
    const [r] = compareScheduleViews({ students: [temirlan], branches, coaches, assignments: [temirlanRow], timeSlots: [], exclusions: [] }, lib);
    assertEqual(r.attendance, '11:00-12:00', 'attendance shows Temirlan at 11:00-12:00 via the hard-coded Sat-Sun list');
    assertEqual(r.card, null, 'card has no time for him (renders "Не назначено")');
    assert(r.fallback && !r.ok, 'audit flags the row as FALLBACK / not ok');
}

console.log('\n=== 2. migration 110 rows make the card agree ======================\n');
{
    const [r] = compareScheduleViews({ students: [temirlan], branches, coaches, assignments: [temirlanRow], timeSlots: seeded, exclusions: [] }, lib);
    assertEqual(r.card, '11:00-12:00', 'card resolves Sat-Sun 11:00-12:00');
    assertEqual(r.attendance, '11:00-12:00', 'attendance still shows 11:00-12:00 (no visible move)');
    assert(r.ok && !r.fallback, 'audit reports OK from DB mode');
}

console.log('\n=== 3. migration 110 == fallback lists, idempotent =================\n');
{
    const buckets = {};
    for (const s of seeded) (buckets[`${s.branch_id}|${s.coach_id}|${s.schedule_type}`] ||= []).push(s);
    assertEqual(Object.keys(buckets).length, 5, 'seeds exactly 5 buckets');
    for (const [k, rows] of Object.entries(buckets)) {
        const [b, c, sched] = k.split('|');
        const want = lib.getTimeSlotsForBranch(NAMES[b], sched, NAMES[c]);
        const got = rows.sort((x, y) => x.slot_index - y.slot_index)
            .map(s => `${s.start_time.slice(0, 5).replace(/^0/, '')}-${s.end_time.slice(0, 5).replace(/^0/, '')}`);
        assertEqual(got, [...want], `${NAMES[b]} / ${NAMES[c]} / ${sched} seeds the fallback list at slot_index = position`);
    }
    assert(/ON CONFLICT \(branch_id, coach_id, schedule_type, slot_index, effective_from\) DO NOTHING/.test(MIGRATION_110), 'insert is idempotent (ON CONFLICT DO NOTHING)');
    assert(/DATE '1970-01-01'/.test(MIGRATION_110), 'baseline effective_from 1970-01-01 (every month)');
}

console.log('\n=== 4. placement in a tombstoned slot is a MISMATCH ================\n');
{
    const ismail = { id: 'ismail', first_name: 'Ismail', last_name: 'Batyr', coach_id: ASSYLKHAN };
    const nailTueThu = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ branch_id: DEBUT, coach_id: NAIL, schedule_type: 'tue_thu', slot_index: i,
        start_time: `${String(9 + i + (i >= 4 ? 1 : 0)).padStart(2, '0')}:00:00`, end_time: `${String(10 + i + (i >= 4 ? 1 : 0)).padStart(2, '0')}:00:00`,
        effective_from: '1970-01-01', deleted_at: null, logical_slot_id: `nail-${i}` }));
    nailTueThu.push({ branch_id: DEBUT, coach_id: NAIL, schedule_type: 'tue_thu', slot_index: 9, start_time: '18:00:00', end_time: '19:00:00',
        effective_from: '2026-09-01', deleted_at: null, logical_slot_id: 'nail-9' });
    const tomb = { branch_id: DEBUT, coach_id: NAIL, schedule_type: 'tue_thu', slot_index: 8, start_time: '18:00:00', end_time: '19:00:00',
        effective_from: '2026-06-01', deleted_at: '2026-06-30T00:00:00Z', logical_slot_id: 'nail-8' };
    const row = { student_id: 'ismail', branch_id: DEBUT, schedule_type: 'tue_thu', time_slot_index: 8, logical_slot_id: 'nail-8',
        effective_from: '1970-01-01', hidden: false, updated_at: '2026-09-02T00:00:00Z' };
    const [r] = compareScheduleViews({ students: [ismail], branches, coaches, assignments: [row], timeSlots: [tomb, ...nailTueThu], exclusions: [] }, lib);
    assertEqual(r.card, null, 'card drops the tombstoned slot');
    assertEqual(r.attendance, '18:00-19:00', 'attendance renders it at raw render position 8');
    assert(!r.ok && !r.fallback, 'audit reports MISMATCH (not FALLBACK)');
}

console.log('\n=== 5. online skipped, normal DB bucket OK =========================\n');
{
    const s = { id: 's', first_name: 'A', last_name: 'B', coach_id: NAIL };
    const rows = [
        { student_id: 's', branch_id: ONLINE, schedule_type: 'sat_sun', time_slot_index: 0, logical_slot_id: null, effective_from: '1970-01-01', hidden: false, updated_at: 'x' },
        { student_id: 's', branch_id: GAGARIN, schedule_type: 'sat_sun', time_slot_index: 0, logical_slot_id: 'g0', effective_from: '1970-01-01', hidden: false, updated_at: 'x' }
    ];
    const ts = [{ branch_id: GAGARIN, coach_id: NAIL, schedule_type: 'sat_sun', slot_index: 0, start_time: '10:00:00', end_time: '11:00:00',
        effective_from: '1970-01-01', deleted_at: null, logical_slot_id: 'g0' }];
    const res = compareScheduleViews({ students: [s], branches, coaches, assignments: rows, timeSlots: ts, exclusions: [] }, lib);
    assertEqual(res.length, 1, 'online-branch placement is not audited');
    assert(res[0].ok && res[0].card === '10:00-11:00', 'DB bucket: card and attendance both 10:00-11:00');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
