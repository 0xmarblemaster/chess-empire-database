/**
 * PRD_TRANSFER_DISPLAY_ONLY.md — migration 114 contract test (static).
 * Run: node tests/test-transfer-display-only-migration.js
 *
 * The redefined engine and pending offer never write attendance; marks-only is
 * a no-op; signatures, grants and the placement change are kept. Behaviour is
 * exercised against a real Postgres in tests/test_attendance_transfer_v2_db.py.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const SQL = strip(fs.readFileSync(path.join(DIR, '114_transfer_display_only.sql'), 'utf8'));
const VERIFY = strip(fs.readFileSync(path.join(DIR, '114_transfer_display_only_verify.sql'), 'utf8'));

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
const PENDING = fnBody('get_pending_mark_transfer');

console.log('\nTransaction + idempotent, only the two functions');
assert(/^\s*BEGIN;/m.test(SQL) && /COMMIT;\s*$/.test(SQL), 'wrapped in BEGIN/COMMIT');
const defined = [...SQL.matchAll(/CREATE OR REPLACE FUNCTION (\w+)\(/g)].map(m => m[1]).sort();
assert(JSON.stringify(defined) === JSON.stringify(['attendance_transfer_run', 'get_pending_mark_transfer']),
    'redefines only attendance_transfer_run and get_pending_mark_transfer');
assert(!/CREATE FUNCTION/.test(SQL.replace(/CREATE OR REPLACE FUNCTION/g, '')), 'every function is CREATE OR REPLACE');
assert(!/\b(ALTER|DROP|TRUNCATE)\b/i.test(SQL), 'no ALTER / DROP / TRUNCATE');
const outside = SQL.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/'(?:[^']|'')*'/g, '');
assert(!/\b(INSERT|UPDATE|DELETE)\b/i.test(outside), 'no table data touched outside function bodies');

console.log('\nNo attendance writes in the redefined functions');
for (const [name, body] of [['attendance_transfer_run', RUN], ['get_pending_mark_transfer', PENDING]]) {
    assert(body.length > 0, `${name} defined`);
    assert(!/UPDATE\s+attendance\s/i.test(body), `${name}: no UPDATE attendance`);
    assert(!/INSERT\s+INTO\s+attendance\s/i.test(body), `${name}: no INSERT INTO attendance`);
    assert(!/DELETE\s+FROM\s+attendance\s/i.test(body), `${name}: no DELETE FROM attendance`);
    assert(!/attendance_transfer_marks/.test(body), `${name}: no mark log`);
    assert(/SECURITY DEFINER\s+SET search_path = public/.test(body), `${name}: SECURITY DEFINER, search_path = public`);
}

console.log('\nEngine: same signature, placement only');
assert(/CREATE OR REPLACE FUNCTION attendance_transfer_run\(\s*p_fn\s+TEXT,\s*p_student_id\s+UUID,\s*p_from_branch_id\s+UUID,\s*p_from_schedule\s+TEXT,\s*p_from_chains\s+JSONB,\s*p_to_branch_id\s+UUID,\s*p_to_schedule\s+TEXT,\s*p_to_slot_index\s+INT,\s*p_to_logical_slot_id\s+UUID,\s*p_to_coach_id\s+UUID,\s*p_set_placement\s+BOOLEAN,\s*p_month\s+DATE,\s*p_dry_run\s+BOOLEAN,\s*p_marks_only\s+BOOLEAN\s*\) RETURNS JSONB/.test(RUN),
    'signature unchanged from 112');
assert(/SELECT count\(\*\)::INT INTO v_stay\s+FROM attendance a/.test(RUN), 'counts the source marks (read-only)');
assert(/INSERT INTO attendance_transfers/.test(RUN), 'logs an attendance_transfers row for undo');
assert(/hide_student_versioned\([\s\S]*?v_month,/.test(RUN), 'source chains hidden from the displayed month');
assert(/UPDATE students\s+SET coach_id/.test(RUN), 'reassigns students.coach_id / branch_id');
assert(/PERFORM move_student_slot_manual\(/.test(RUN), 'adds the target slot');
assert(/UPDATE student_slot_exclusions/.test(RUN), 'clears target exclusions');
for (const key of ['transfer_id', 'moved', 'overflow', 'moved_count', 'overflow_count', 'marks_stay']) {
    assert(RUN.includes(`'${key}'`), `result has ${key}`);
}
assert(/'moved_count', 0, 'overflow_count', 0/.test(RUN), 'counts are always 0');

console.log('\nMarks-only is a no-op');
const marksOnly = RUN.slice(RUN.indexOf('IF p_marks_only THEN'), RUN.indexOf('IF p_dry_run THEN'));
assert(/'ok', TRUE, 'marks_only', TRUE, 'moved', '\[\]'::jsonb, 'marks_stay', v_stay/.test(marksOnly),
    "returns {ok: true, marks_only: true, moved: [], marks_stay}");
assert(RUN.indexOf('IF p_marks_only THEN') < RUN.indexOf('INSERT INTO attendance_transfers'),
    'returns before any write');

console.log('\nget_pending_mark_transfer returns an empty set');
assert(/CREATE OR REPLACE FUNCTION get_pending_mark_transfer\(\s*p_student_id\s+UUID,\s*p_branch_id\s+UUID,\s*p_to_schedule\s+TEXT,\s*p_month\s+DATE\s*\) RETURNS JSONB/.test(PENDING),
    'signature unchanged');
assert(/PERFORM attendance_transfer_assert_permission\(\);\s*RETURN '\[\]'::jsonb;/.test(PENDING), "permission check, then RETURN '[]'");
assert(!/FROM attendance/.test(PENDING), 'no longer reads attendance');

console.log('\nGrants');
assert(/REVOKE ALL ON FUNCTION attendance_transfer_run\([^)]*\) FROM PUBLIC, anon, authenticated;/.test(SQL),
    'engine stays private');
assert(/GRANT EXECUTE ON FUNCTION get_pending_mark_transfer\(UUID, UUID, TEXT, DATE\) TO authenticated;/.test(SQL),
    'pending stays callable by authenticated');

console.log('\nVerify script');
assert(!/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i.test(VERIFY.replace(/'[^']*'/g, '')), 'read-only');
for (const needle of ['never updates attendance', 'never inserts into attendance', 'never deletes from attendance',
    'returns marks_stay', 'returns an empty array']) {
    assert(VERIFY.includes(needle), `checks "${needle}"`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
