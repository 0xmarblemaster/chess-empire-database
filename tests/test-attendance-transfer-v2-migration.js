/**
 * PRD_ATTENDANCE_TRANSFER_V2.md P1 — migration 112 contract test (static).
 * Run: node tests/test-attendance-transfer-v2-migration.js
 *
 * Signature, permission branches, coach/branch update, undo restore, no-op
 * reject, v1 wrapper intact, grants, verify script. Behaviour is exercised
 * against a real Postgres in tests/test_attendance_transfer_v2_db.py.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const SQL = strip(fs.readFileSync(path.join(DIR, '112_attendance_transfer_v2.sql'), 'utf8'));
const VERIFY = strip(fs.readFileSync(path.join(DIR, '112_attendance_transfer_v2_verify.sql'), 'utf8'));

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

const RUN = fnBody('attendance_transfer_run');
const V2 = fnBody('transfer_student_v2');
const V1 = fnBody('transfer_student_schedule');
const UNDO = fnBody('undo_attendance_transfer');
const PENDING = fnBody('get_pending_mark_transfer');
const PLACEMENT = fnBody('attendance_transfer_assert_placement_permission');

console.log('\nTransaction + idempotent DDL');
assert(/^\s*BEGIN;/m.test(SQL) && /COMMIT;\s*$/.test(SQL), 'wrapped in BEGIN/COMMIT');
assert(!/CREATE FUNCTION/.test(SQL.replace(/CREATE OR REPLACE FUNCTION/g, '')), 'every function is CREATE OR REPLACE');
for (const col of ['from_branch_id', 'to_branch_id', 'from_coach_id', 'to_coach_id']) {
    assert(new RegExp(`ALTER TABLE attendance_transfers[\\s\\S]*?ADD COLUMN IF NOT EXISTS ${col}\\s+UUID[,;]`).test(SQL),
        `attendance_transfers.${col} nullable, IF NOT EXISTS`);
}
for (const col of ['from_branch_id', 'to_branch_id']) {
    assert(new RegExp(`ALTER TABLE attendance_transfer_marks[\\s\\S]*?ADD COLUMN IF NOT EXISTS ${col}\\s+UUID[,;]`).test(SQL),
        `attendance_transfer_marks.${col} (exact undo)`);
}
assert(!/NOT NULL/.test(SQL.slice(0, SQL.indexOf('CREATE OR REPLACE FUNCTION'))), 'new columns are nullable (old rows stay valid)');

console.log('\nSignature');
assert(/CREATE OR REPLACE FUNCTION transfer_student_v2\(\s*p_student_id\s+UUID,\s*p_from_branch_id\s+UUID,\s*p_from_schedule\s+TEXT,\s*p_from_chains\s+JSONB,\s*p_to_branch_id\s+UUID,\s*p_to_coach_id\s+UUID,\s*p_to_schedule\s+TEXT,\s*p_to_slot_index\s+INT,\s*p_to_logical_slot_id\s+UUID,\s*p_month\s+DATE,\s*p_dry_run\s+BOOLEAN DEFAULT FALSE,\s*p_marks_only\s+BOOLEAN DEFAULT FALSE\s*\) RETURNS JSONB/.test(SQL),
    'transfer_student_v2 signature matches the PRD');
for (const [name, body] of [['attendance_transfer_run', RUN], ['transfer_student_v2', V2],
    ['transfer_student_schedule', V1], ['undo_attendance_transfer', UNDO],
    ['get_pending_mark_transfer', PENDING], ['attendance_transfer_assert_placement_permission', PLACEMENT]]) {
    assert(/SECURITY DEFINER\s+SET search_path = public/.test(body), `${name}: SECURITY DEFINER + search_path`);
}

console.log('\nPermission branches');
assert(/IF p_from_branch_id <> p_to_branch_id OR v_coach IS DISTINCT FROM p_to_coach_id THEN\s+PERFORM attendance_transfer_assert_placement_permission\(p_student_id\);\s+ELSE\s+PERFORM attendance_transfer_assert_permission\(\);/.test(V2),
    'coach/branch change → placement permission, else the 111 check');
assert(/ur\.role = 'admin'/.test(PLACEMENT) && /ur\.can_edit_students = TRUE AND ur\.coach_id IS NULL/.test(PLACEMENT)
    && /ur\.can_edit_students = TRUE AND s\.coach_id = ur\.coach_id/.test(PLACEMENT),
    'placement permission mirrors the students UPDATE policy');
assert(V2.indexOf('assert_placement_permission') < V2.indexOf('attendance_transfer_run('),
    'permission checked before the engine runs');
assert(!/assert_permission/.test(RUN), 'engine itself has no permission bypass (callers check)');

console.log('\nValidation');
assert(/nothing to transfer/.test(V2) && /p_from_branch_id = p_to_branch_id AND p_from_schedule = p_to_schedule/.test(V2),
    'no-op (same branch, coach, schedule and slot) rejected');
assert(!/source and target schedule are the same/.test(V2), 'v2 allows the same schedule when coach/branch differ');
assert(/coach_branches/.test(V2) && /does not work at branch/.test(V2), 'target coach must belong to the target branch');
assert(/Asia\/Almaty/.test(V2), 'month defaults to the Almaty month');

console.log('\nEngine: marks, slots, student');
const dryIdx = RUN.indexOf('IF p_dry_run THEN');
const pre = RUN.slice(0, dryIdx);
assert(dryIdx > 0 && !/\b(INSERT|UPDATE|DELETE|PERFORM)\b/.test(pre), 'nothing written before the dry-run return');
assert(/IF p_from_schedule = p_to_schedule THEN[\s\S]*'to_date', a\.attendance_date/.test(RUN), 'same day-group keeps dates');
assert(/row_number\(\) OVER \(ORDER BY d\)/.test(RUN), 'different day-groups use the 111 ordinal mapping');
assert(/branch_id\s+= p_to_branch_id/.test(RUN), 'moved marks get the target branch_id');
assert(!/INSERT INTO attendance\s*\(/.test(RUN), 'marks are moved, never copied');
assert(/UPDATE students\s+SET coach_id\s+= CASE WHEN v_set_coach/.test(RUN) && /branch_id = CASE WHEN v_set_branch/.test(RUN),
    'students.coach_id / branch_id updated when they change');
assert(/IF NOT p_marks_only THEN\s+v_set_coach/.test(RUN), 'marks-only never reassigns the student');
assert(RUN.indexOf('hide_student_versioned(') < RUN.indexOf('UPDATE students') &&
    RUN.indexOf('UPDATE students') < RUN.indexOf('move_student_slot_manual('),
    'hide source (old coach) → reassign → add target (new coach)');
assert(/hide_student_versioned\(\s*p_student_id, p_from_branch_id/.test(RUN), 'hide in the source branch');
assert(/move_student_slot_manual\(\s*p_student_id, p_to_branch_id/.test(RUN), 'add in the target branch');
assert(/v_hide_from := CASE WHEN v_over_n = 0 THEN v_month ELSE v_next END/.test(RUN), 'overflow → next-month hide (as 111)');
assert(!/INSERT INTO student_slot_exclusions/.test(SQL), 'no exclusions created');

console.log('\nv1 wrapper');
assert(/transfer_student_schedule\(\s*p_student_id\s+UUID,\s*p_branch_id\s+UUID,\s*p_from_schedule\s+TEXT,\s*p_from_chains\s+JSONB,\s*p_to_schedule\s+TEXT,\s*p_to_slot_index\s+INT,\s*p_to_logical_slot_id\s+UUID,\s*p_to_coach_id\s+UUID,\s*p_month\s+DATE,/.test(V1),
    'v1 signature unchanged');
assert(/PERFORM attendance_transfer_assert_permission\(\)/.test(V1), 'v1 permission unchanged');
assert(/source and target schedule are the same/.test(V1), 'v1 still rejects the same schedule');
assert(/attendance_transfer_run\(\s*'transfer_student_schedule',[\s\S]*?FALSE, p_month/.test(V1),
    'v1 wraps the engine without placement changes');

console.log('\nUndo');
assert(/branch_id\s+= COALESCE\(v_m\.from_branch_id, branch_id\)/.test(UNDO), 'marks restored to their old branch');
assert(/changed again/.test(UNDO) && /v_student\.coach_id\s+IS DISTINCT FROM v_t\.to_coach_id/.test(UNDO),
    'refuses when coach/branch changed since');
assert(/UPDATE students\s+SET coach_id\s+= CASE WHEN v_reset_coach\s+THEN v_t\.from_coach_id/.test(UNDO),
    'restores the student\'s coach/branch');
assert(/v_t\.to_branch_id IS NOT NULL AND v_t\.mode = 'full'/.test(UNDO), 'only v2 full transfers reassign on undo');
assert(UNDO.indexOf('changed again') < UNDO.indexOf('FOR v_m IN'), 'placement check before any mark is restored');

console.log('\nget_pending_mark_transfer');
assert(/get_pending_mark_transfer\(\s*p_student_id\s+UUID,\s*p_branch_id\s+UUID,\s*p_to_schedule\s+TEXT,\s*p_month\s+DATE\s*\)/.test(PENDING),
    'signature unchanged');
assert(/a\.branch_id <> p_branch_id OR a\.schedule_type <> p_to_schedule/.test(PENDING), 'looks across branches');
assert(/sa\.branch_id\s+= a\.branch_id/.test(PENDING) && /'branch_id', s\.branch_id/.test(PENDING), 'per-branch hide match + branch in result');

console.log('\nGrants');
assert(/REVOKE ALL ON FUNCTION attendance_transfer_run\([^)]*\) FROM PUBLIC, anon, authenticated;/.test(SQL), 'engine revoked from clients');
assert(!/GRANT EXECUTE ON FUNCTION attendance_transfer_run/.test(SQL), 'engine never granted');
for (const fn of ['transfer_student_v2', 'transfer_student_schedule', 'undo_attendance_transfer', 'get_pending_mark_transfer']) {
    assert(new RegExp(`REVOKE ALL ON FUNCTION ${fn}\\([^)]*\\) FROM PUBLIC, anon;`).test(SQL), `${fn} revoked from anon`);
    assert(new RegExp(`GRANT EXECUTE ON FUNCTION ${fn}\\([^)]*\\) TO authenticated;`).test(SQL), `${fn} granted to authenticated`);
}

console.log('\nVerify script');
assert(!/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|REVOKE)\b/.test(VERIFY), 'verify script is read-only');
for (const s of ['transfer_student_v2(uuid,uuid,text,jsonb,uuid,uuid,text,integer,uuid,date,boolean,boolean)',
    'attendance_transfer_run(', 'prosecdef', 'search_path=public', "'anon'", "'authenticated'", 'from_coach_id', 'to_branch_id']) {
    assert(VERIFY.includes(s), `verify checks ${s}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
