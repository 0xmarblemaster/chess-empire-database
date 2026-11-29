/**
 * Migration 108 (audit tournaments / articles toggles) contract test.
 * Run: node tests/test-audit-user-roles-migration-108.js
 *
 * Content-based: transaction wrapper, SECURITY DEFINER kept, every can_*
 * column on user_roles (as of 106) gets an audit_log block, the trigger is
 * re-attached AFTER INSERT/UPDATE/DELETE, no data or permission writes,
 * and a SELECT-only verify script.
 */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const SQL = fs.readFileSync(path.join(DIR, '108_audit_user_roles_tournaments_articles.sql'), 'utf8');
const VERIFY = fs.readFileSync(path.join(DIR, '108_audit_user_roles_tournaments_articles_verify.sql'), 'utf8');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const CODE = strip(SQL);
const VCODE = strip(VERIFY);

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

const PERMS = [
    'can_view_all_students', 'can_edit_students', 'can_manage_branches',
    'can_manage_coaches', 'can_manage_app_access', 'can_manage_ratings',
    'can_manage_tournaments', 'can_manage_articles', 'can_manage_data',
    'can_manage_attendance',
];

console.log('\nHeader + transaction');
assert(/^-- Migration 108: audit can_manage_tournaments \/ can_manage_articles/.test(SQL), 'header comment');
assert(/^\s*BEGIN;/m.test(CODE) && /COMMIT;\s*$/.test(CODE), 'wrapped in a transaction');

console.log('\nFunction');
assert(/CREATE OR REPLACE FUNCTION public\.audit_user_roles_changes\(\)\s+RETURNS trigger/i.test(CODE), 'replaces audit_user_roles_changes()');
assert(/SECURITY DEFINER/.test(CODE), 'keeps SECURITY DEFINER');
for (const col of PERMS) {
    const re = new RegExp(`IF OLD\\.${col} IS DISTINCT FROM NEW\\.${col} THEN[\\s\\S]*?'UPDATE', '${col}', OLD\\.${col}::TEXT, NEW\\.${col}::TEXT`);
    assert(re.test(CODE), `logs ${col} changes`);
}
assert(/TG_OP = 'INSERT'/.test(CODE) && /TG_OP = 'DELETE'/.test(CODE) && /OLD\.role IS DISTINCT FROM NEW\.role/.test(CODE),
    'still logs role create / delete / change');

console.log('\nTrigger');
assert(/DROP TRIGGER IF EXISTS trg_audit_user_roles ON public\.user_roles;/.test(CODE), 'drops trigger idempotently');
assert(/CREATE TRIGGER trg_audit_user_roles\s+AFTER INSERT OR DELETE OR UPDATE ON public\.user_roles\s+FOR EACH ROW EXECUTE FUNCTION public\.audit_user_roles_changes\(\);/.test(CODE),
    'recreates trigger AFTER INSERT/DELETE/UPDATE FOR EACH ROW');

console.log('\nNo data / permission writes');
assert(!/^\s*(UPDATE|DELETE FROM)\s+(public\.)?user_roles/im.test(CODE), 'does not modify user_roles rows');
assert(!/\b(GRANT|REVOKE)\b/i.test(CODE), 'no GRANT / REVOKE');

console.log('\nVerify script');
assert(!/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT)\b/i.test(VCODE), 'verify is SELECT-only');
assert(/every user_roles\.can_\* column is audited/.test(VERIFY), 'verify guards future can_* columns');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
