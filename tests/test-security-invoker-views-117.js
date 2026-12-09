/**
 * Migration 117 (security_invoker views) contract test.
 * Run: node tests/test-security-invoker-views-117.js
 *
 * Content-based: transaction wrapper, all 5 advisor-flagged views switched
 * to security_invoker, write grants dropped, anon loses unified_uploads but
 * the stats views stay readable, no views dropped or redefined, and a
 * SELECT-only verify script.
 */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const SQL = fs.readFileSync(path.join(DIR, '117_security_invoker_views.sql'), 'utf8');
const VERIFY = fs.readFileSync(path.join(DIR, '117_security_invoker_views_verify.sql'), 'utf8');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const CODE = strip(SQL);
const VCODE = strip(VERIFY);

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

const VIEWS = [
    'student_attendance_rates', 'student_best_survival', 'student_bot_progress',
    'student_current_ratings', 'unified_uploads',
];

console.log('\nHeader + transaction');
assert(/^-- Migration 117: clear the 5 security_definer_view advisor errors/.test(SQL), 'header comment');
assert(/^\s*BEGIN;/m.test(CODE) && /COMMIT;\s*$/.test(CODE), 'wrapped in a transaction');

console.log('\nsecurity_invoker');
for (const v of VIEWS) {
    const re = new RegExp(`ALTER VIEW public\\.${v}\\s+SET \\(security_invoker = true\\);`);
    assert(re.test(CODE), `${v} set to security_invoker`);
    assert(new RegExp(`public\\.${v}\\b[\\s\\S]*FROM PUBLIC, anon, authenticated;`).test(CODE), `${v} loses write grants`);
}
assert(!/\b(CREATE|DROP)\s+(OR REPLACE\s+)?VIEW\b/i.test(CODE), 'views are not dropped or redefined');

console.log('\nGrants');
assert(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER/.test(CODE), 'revokes write privileges only (SELECT kept)');
assert(/REVOKE ALL ON public\.unified_uploads FROM anon;/.test(CODE), 'anon loses unified_uploads');
assert(!/REVOKE ALL ON public\.(student_attendance_rates|student_best_survival|student_bot_progress|student_current_ratings)/.test(CODE),
    'stats views stay readable (public student pages + PostgREST embeds use them)');
assert(!/\bGRANT\b/.test(CODE), 'no new GRANTs');

console.log('\nVerify script');
assert(!/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT|REVOKE)\b/i.test(VCODE.replace(/'[^']*'/g, '')), 'verify is SELECT-only');
for (const v of VIEWS) assert(VERIFY.includes(`'${v}'`), `verify checks ${v}`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
