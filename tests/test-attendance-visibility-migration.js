/**
 * PRD_ATTENDANCE_VISIBILITY.md — migration 113 contract test (static).
 * Run: node tests/test-attendance-visibility-migration.js
 *
 * Exclusion effective_from + keep-earliest trigger, history RPC signature,
 * permission check, audit_log reconstruction, grants, verify script. Behaviour
 * is exercised against a real Postgres in tests/test_attendance_visibility_db.py.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const SQL = strip(fs.readFileSync(path.join(DIR, '113_attendance_visibility.sql'), 'utf8'));
const VERIFY = strip(fs.readFileSync(path.join(DIR, '113_attendance_visibility_verify.sql'), 'utf8'));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

function fnBody(name) {
    const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
    if (start === -1) return '';
    const end = SQL.indexOf('$$;', SQL.indexOf('$$', start) + 2);
    return SQL.slice(start, end);
}

const KEEP = fnBody('student_slot_exclusions_keep_earliest');
const RPC = fnBody('get_attendance_history_students');

console.log('\nTransaction + idempotent DDL');
assert(/^\s*BEGIN;/m.test(SQL) && /COMMIT;\s*$/.test(SQL), 'wrapped in BEGIN/COMMIT');
assert(!/CREATE FUNCTION/.test(SQL.replace(/CREATE OR REPLACE FUNCTION/g, '')), 'every function is CREATE OR REPLACE');
assert(/DROP TRIGGER IF EXISTS trg_student_slot_exclusions_keep_earliest ON student_slot_exclusions;\s*CREATE TRIGGER trg_student_slot_exclusions_keep_earliest/.test(SQL),
    'trigger re-created idempotently');
assert(!/\b(DELETE FROM|TRUNCATE|DROP TABLE|INSERT INTO|UPDATE \w+ SET)\b/i.test(SQL), 'no data changes');

console.log('\nTask 1 — month-scoped exclusions');
assert(/ALTER TABLE student_slot_exclusions\s+ADD COLUMN IF NOT EXISTS effective_from DATE;/.test(SQL),
    'effective_from DATE, nullable (NULL = legacy, all months)');
assert(/BEFORE UPDATE ON student_slot_exclusions\s+FOR EACH ROW EXECUTE FUNCTION student_slot_exclusions_keep_earliest\(\)/.test(SQL),
    'BEFORE UPDATE trigger (fires on the upsert conflict path)');
assert(/IF OLD\.active AND NEW\.active THEN/.test(KEEP), 'only while the row stays active (re-add then delete takes the new date)');
assert(/LEAST\(OLD\.effective_from, NEW\.effective_from\)/.test(KEEP), 'earlier date wins');
assert(/OLD\.effective_from IS NULL OR NEW\.effective_from IS NULL THEN NULL/.test(KEEP), 'NULL (all months) is the earliest');

console.log('\nTask 3 — get_attendance_history_students');
assert(/CREATE OR REPLACE FUNCTION get_attendance_history_students\(\s*p_branch_id\s+UUID,\s*p_schedule_type\s+TEXT,\s*p_month\s+DATE\s*\) RETURNS TABLE \(student_id UUID, coach_id_at_month UUID\)/.test(SQL),
    'signature matches the PRD');
assert(/LANGUAGE plpgsql STABLE SECURITY DEFINER\s+SET search_path = public/.test(RPC), 'STABLE SECURITY DEFINER, search_path = public');
assert(/EXISTS \(SELECT 1 FROM user_roles ur WHERE ur\.user_id = auth\.uid\(\)\)[\s\S]*ERRCODE = '42501'/.test(RPC),
    'dashboard users only (mirrors the 111 read policies)');
assert(/s\.branch_id IS DISTINCT FROM p_branch_id/.test(RPC), 'only students whose current branch differs');
assert(/a\.branch_id = p_branch_id/.test(RPC) && /a\.attendance_date >= v_start/.test(RPC) && /a\.attendance_date <\s+v_next/.test(RPC),
    'marks in that branch within the month');
assert(/al\.entity_type IN \('student', 'students'\)/.test(RPC) && /al\.field_name = 'coach_id'/.test(RPC),
    'coach timeline from audit_log (student*/coach_id)');
assert(/al\.changed_at < v_next[\s\S]*ORDER BY al\.changed_at DESC/.test(RPC), 'latest change up to the month end → new_value');
assert(/al\.changed_at >= v_next[\s\S]*ORDER BY al\.changed_at ASC/.test(RPC), 'else first later change → old_value');
assert(/ELSE s\.coach_id END/.test(RPC), 'falls back to the current coach_id');

console.log('\nGrants');
assert(/REVOKE ALL ON FUNCTION get_attendance_history_students\(UUID, TEXT, DATE\) FROM PUBLIC, anon;/.test(SQL), 'revoked from PUBLIC/anon');
assert(/GRANT EXECUTE ON FUNCTION get_attendance_history_students\(UUID, TEXT, DATE\) TO authenticated;/.test(SQL), 'granted to authenticated');

console.log('\nVerify script');
assert(!/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT|REVOKE)\b/.test(VERIFY), 'read-only');
assert(/effective_from/.test(VERIFY) && /trg_student_slot_exclusions_keep_earliest/.test(VERIFY), 'checks column + trigger');
assert(/get_attendance_history_students\(uuid,text,date\)/.test(VERIFY) && /prosecdef/.test(VERIFY)
    && /'anon', to_regprocedure/.test(VERIFY) && /'authenticated', to_regprocedure/.test(VERIFY), 'checks RPC definer + grants');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
