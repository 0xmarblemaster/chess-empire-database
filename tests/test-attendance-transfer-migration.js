/**
 * PRD_ATTENDANCE_TRANSFER.md P1 — migration 111 contract test (static).
 * Run: node tests/test-attendance-transfer-migration.js
 *
 * SECURITY DEFINER + search_path, permission check first, dry run writes
 * nothing, no exclusion inserts, reuses hide_student_versioned /
 * move_student_slot_manual, overflow → next-month hide, grants, weekday map
 * matches getScheduleDates and the JS mirror, SELECT-only verify script.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'supabase', 'migrations');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const SQL = strip(fs.readFileSync(path.join(DIR, '111_attendance_transfer.sql'), 'utf8'));
const VERIFY = strip(fs.readFileSync(path.join(DIR, '111_attendance_transfer_verify.sql'), 'utf8'));
const ADMIN = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');
const { TRANSFER_SCHEDULE_WEEKDAYS } = require(path.join(ROOT, 'attendance-transfer.js'));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

// Body of `CREATE OR REPLACE FUNCTION name(` up to its closing `$$;`.
function fnBody(name) {
    const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
    if (start === -1) return '';
    const end = SQL.indexOf('$$;', SQL.indexOf('$$', start) + 2);
    return SQL.slice(start, end);
}

const FNS = ['transfer_student_schedule', 'undo_attendance_transfer', 'get_pending_mark_transfer'];

console.log('\nTransaction + idempotent DDL');
assert(/^\s*BEGIN;/m.test(SQL) && /COMMIT;\s*$/.test(SQL), 'wrapped in BEGIN/COMMIT');
assert(/CREATE TABLE IF NOT EXISTS attendance_transfers\b/.test(SQL), 'attendance_transfers IF NOT EXISTS');
assert(/CREATE TABLE IF NOT EXISTS attendance_transfer_marks\b/.test(SQL), 'attendance_transfer_marks IF NOT EXISTS');
assert(!/CREATE FUNCTION/.test(SQL.replace(/CREATE OR REPLACE FUNCTION/g, '')), 'every function is CREATE OR REPLACE');
assert(/mode\s+TEXT NOT NULL CHECK \(mode IN \('full', 'marks_only'\)\)/.test(SQL), "mode is 'full' | 'marks_only'");
for (const col of ['from_chains', 'to_logical_slot_id', 'to_coach_id', 'moved_count', 'overflow_count', 'undone_at', 'undone_by']) {
    assert(new RegExp(`\\b${col}\\b`).test(SQL.slice(0, SQL.indexOf('attendance_transfer_marks'))), `header has ${col}`);
}
assert(/created_by\s+UUID DEFAULT auth\.uid\(\)/.test(SQL), 'created_by defaults to auth.uid()');
for (const col of ['attendance_id', 'from_date', 'from_schedule', 'from_time_slot_id', 'to_date', 'to_schedule']) {
    assert(new RegExp(`\\b${col}\\b`).test(SQL), `mark log has ${col}`);
}

console.log('\nRLS: enabled, SELECT only');
assert(/ALTER TABLE attendance_transfers ENABLE ROW LEVEL SECURITY/.test(SQL), 'RLS on attendance_transfers');
assert(/ALTER TABLE attendance_transfer_marks ENABLE ROW LEVEL SECURITY/.test(SQL), 'RLS on attendance_transfer_marks');
const policies = SQL.match(/CREATE POLICY[\s\S]*?;/g) || [];
assert(policies.length === 2 && policies.every(p => /FOR SELECT/.test(p)), 'exactly two policies, both FOR SELECT');
assert(policies.every(p => /user_roles/.test(p)), 'policies require a user_roles row');

console.log('\nFunctions: SECURITY DEFINER, search_path, permission check first');
for (const fn of FNS) {
    const body = fnBody(fn);
    assert(body.length > 0, `${fn} defined`);
    assert(/SECURITY DEFINER/.test(body), `${fn} is SECURITY DEFINER`);
    assert(/SET search_path = public/.test(body), `${fn} pins search_path`);
    const begin = body.search(/\bBEGIN\b/);
    const firstStmt = body.slice(begin + 5).trim().split(';')[0];
    assert(/PERFORM attendance_transfer_assert_permission\(\)/.test(firstStmt), `${fn}: permission check is the first statement`);
}
const perm = fnBody('attendance_transfer_assert_permission');
assert(/role IN \('admin', 'coach'\)/.test(perm) && /can_edit_students = TRUE/.test(perm) && /auth\.uid\(\)/.test(perm),
    'permission check mirrors attendance RLS (admin/coach or can_edit_students)');
assert(/RAISE EXCEPTION/.test(perm), 'permission check raises');

console.log('\ntransfer_student_schedule');
const xfer = fnBody('transfer_student_schedule');
const sig = xfer.slice(0, xfer.indexOf(')'));
assert(['p_student_id UUID', 'p_branch_id UUID', 'p_from_schedule TEXT', 'p_from_chains JSONB', 'p_to_schedule TEXT',
    'p_to_slot_index INT', 'p_to_logical_slot_id UUID', 'p_to_coach_id UUID', 'p_month DATE',
    'p_dry_run BOOLEAN DEFAULT FALSE', 'p_marks_only BOOLEAN DEFAULT FALSE']
    .every(p => sig.replace(/\s+/g, ' ').includes(p)), 'signature matches the PRD');
assert(/RETURNS JSONB/.test(xfer), 'returns jsonb');
assert(/date_trunc\('month', p_month\)/.test(xfer), 'month normalised with date_trunc');
assert(/p_from_schedule IS NOT DISTINCT FROM p_to_schedule/.test(xfer), 'rejects from == to');
assert(/attendance_transfer_weekdays\(p_from_schedule\) IS NULL/.test(xfer) && /v_to_days IS NULL/.test(xfer),
    'rejects schedules outside the weekday map');

const dryIdx = xfer.indexOf('IF p_dry_run THEN');
assert(dryIdx > 0, 'has a dry-run branch');
const beforeDry = xfer.slice(0, dryIdx);
assert(!/\b(INSERT|UPDATE|DELETE)\b/.test(beforeDry), 'no INSERT/UPDATE/DELETE before the dry-run return');
assert(!/move_student_slot_manual|hide_student_versioned/.test(beforeDry), 'no assignment RPC before the dry-run return');
assert(/^\s*RETURN jsonb_build_object\(/.test(xfer.slice(dryIdx + 'IF p_dry_run THEN'.length)), 'dry run returns immediately');
for (const key of ["'moved'", "'overflow'", "'moved_count'", "'overflow_count'"]) {
    assert(beforeDry.includes(key) || xfer.slice(dryIdx, dryIdx + 300).includes(key), `dry-run JSON has ${key}`);
}
assert(/'transfer_id', v_transfer/.test(xfer), 'live result adds transfer_id');

assert(/ORDER BY a\.attendance_date, a\.created_at/.test(xfer), 'source marks ordered by date, created_at');
assert(/extract\(dow FROM d\)::INT = ANY \(v_to_days\)/.test(xfer), 'target dates by extract(dow)');
assert(/NOT EXISTS[\s\S]{0,200}x\.schedule_type\s+= p_to_schedule/.test(xfer), 'occupied target dates excluded');
assert(/UPDATE attendance\s+SET attendance_date[\s\S]*schedule_type\s+= p_to_schedule[\s\S]*time_slot_id\s+= p_to_logical_slot_id/.test(xfer),
    'marks are moved with UPDATE (date, schedule, time_slot_id)');
assert(!/INSERT INTO attendance\s*\(/.test(SQL), 'marks are never copied (no INSERT INTO attendance)');
assert(/INSERT INTO attendance_transfers/.test(xfer) && /INSERT INTO attendance_transfer_marks/.test(xfer), 'header + mark log written');

assert(/move_student_slot_manual\(\s*p_student_id, p_branch_id, p_to_schedule, p_to_slot_index,\s*p_to_logical_slot_id, NULL, NULL, p_to_coach_id, v_month\)/.test(xfer),
    'adds to target via move_student_slot_manual (first-time add)');
assert(/IF NOT p_marks_only THEN\s*PERFORM move_student_slot_manual/.test(xfer), 'slot add skipped when p_marks_only');
assert(/hide_student_versioned\(/.test(xfer) && /jsonb_array_elements\(COALESCE\(p_from_chains/.test(xfer), 'hides every source chain');
assert(/v_hide_from := CASE WHEN v_over_n = 0 THEN v_month ELSE v_next END/.test(xfer), 'overflow → hide from next month');
assert(/v_next\s*:= \(v_month \+ INTERVAL '1 month'\)/.test(xfer), 'v_next is the following month');
assert(/UPDATE student_slot_exclusions[\s\S]*SET active = FALSE/.test(xfer), 'deactivates target-slot exclusions');
assert(!/INSERT INTO student_slot_exclusions/.test(SQL), 'never inserts student_slot_exclusions');
assert(!/INSERT INTO student_time_slot_assignments|UPDATE student_time_slot_assignments/.test(SQL), 'never writes assignment rows by hand');

console.log('\nundo_attendance_transfer');
const undo = fnBody('undo_attendance_transfer');
assert(/undone_at IS NOT NULL THEN\s*RAISE/.test(undo), 'refuses an already-undone transfer');
assert(/v_skipped := v_skipped \+ 1/.test(undo) && /v_restored := v_restored \+ 1/.test(undo), 'counts restored / skipped');
assert(/time_slot_id\s+= v_m\.from_time_slot_id/.test(undo), 'restores the original time_slot_id');
assert(/v_t\.mode = 'full'/.test(undo) && /move_student_slot_manual\(/.test(undo), 'full mode re-adds the source chain');
assert(/SET undone_at = NOW\(\), undone_by = auth\.uid\(\)/.test(undo), 'stamps undone_at / undone_by');
assert(/'restored', v_restored, 'skipped', v_skipped/.test(undo), 'returns {restored, skipped}');

console.log('\nget_pending_mark_transfer');
const pending = fnBody('get_pending_mark_transfer');
assert(/sa\.hidden\s+= TRUE/.test(pending) && /sa\.effective_from = v_month/.test(pending), 'requires a hide made this month');
assert(/a\.schedule_type\s+<> p_to_schedule/.test(pending), 'excludes the target schedule');
assert(/'schedule', s\.schedule_type, 'mark_count', s\.cnt/.test(pending), 'returns [{schedule, mark_count}]');

console.log('\nGrants');
for (const fn of FNS) {
    assert(new RegExp(`GRANT EXECUTE ON FUNCTION ${fn}\\([^)]*\\) TO authenticated`).test(SQL), `${fn} granted to authenticated`);
    assert(new RegExp(`REVOKE ALL ON FUNCTION ${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(SQL), `${fn} revoked from PUBLIC/anon`);
}

console.log('\nWeekday map matches getScheduleDates and the JS mirror');
const sqlMap = {};
for (const m of SQL.matchAll(/WHEN '(\w+)'\s+THEN ARRAY\[([\d, ]+)\]/g)) sqlMap[m[1]] = m[2].split(',').map(Number);
assert(JSON.stringify(sqlMap) === JSON.stringify(TRANSFER_SCHEDULE_WEEKDAYS), 'SQL map === attendance-transfer.js map');
const gsd = ADMIN.slice(ADMIN.indexOf('function getScheduleDates('), ADMIN.indexOf('default:', ADMIN.indexOf('function getScheduleDates(')));
const jsMap = {};
for (const m of gsd.matchAll(/case '(\w+)':\s*targetDays = \[([\d, ]+)\]/g)) jsMap[m[1]] = m[2].split(',').map(Number);
assert(Object.keys(jsMap).length === 6 && JSON.stringify(jsMap) === JSON.stringify(sqlMap), 'SQL map === getScheduleDates');

console.log('\nVerify script is read-only');
assert(!/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|REVOKE)\b/i.test(VERIFY), 'verify has no writes/DDL');
for (const fn of FNS) assert(VERIFY.includes(fn), `verify checks ${fn}`);
assert(/attendance_transfers/.test(VERIFY) && /attendance_transfer_marks/.test(VERIFY), 'verify checks both tables');
assert(/pg_policies/.test(VERIFY) && /prosecdef/.test(VERIFY), 'verify checks policies and SECURITY DEFINER');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
