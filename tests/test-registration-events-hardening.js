/**
 * Migration 116 contract test (static): registration events feed hardening.
 * Run: node tests/test-registration-events-hardening.js
 *
 * Event writers serialise on an xact advisory lock (seq order = commit order,
 * so a poller can't skip an in-flight seq), branch addresses lose zero-width
 * characters, and the payload strips them too. Behaviour was exercised against
 * a real Postgres via 116_registration_events_hardening_verify.sql plus a
 * two-session race (115 alone: poller skips; 115 + 116: no skip).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const SQL = strip(fs.readFileSync(path.join(DIR, '116_registration_events_hardening.sql'), 'utf8'));
const VERIFY = strip(fs.readFileSync(path.join(DIR, '116_registration_events_hardening_verify.sql'), 'utf8'));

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

const PAYLOAD = fnBody('registration_notification_payload');
const TRIGGER = fnBody('tg_tournament_registration_events');
const ZW = '\\[\\\\u200B-\\\\u200D\\\\u2060\\\\uFEFF\\]';

console.log('\nTransaction');
assert(/^\s*BEGIN;/m.test(SQL) && /COMMIT;\s*$/.test(SQL), 'wrapped in BEGIN … COMMIT');

console.log('\nTrigger');
assert(TRIGGER.length > 0, 'tg_tournament_registration_events redefined');
const lockAt = TRIGGER.indexOf("PERFORM pg_advisory_xact_lock(hashtext('tournament_registration_events'));");
assert(lockAt !== -1, 'takes a transaction-scoped advisory lock');
assert(lockAt !== -1 && lockAt < TRIGGER.indexOf('INSERT INTO tournament_registration_events'),
    'lock taken before any seq is drawn');
assert(/SECURITY DEFINER\s+SET search_path = public/.test(TRIGGER), 'SECURITY DEFINER, search_path = public');
assert(/'created'[\s\S]*RETURN NEW;[\s\S]*'cancelled'[\s\S]*RETURN OLD;/.test(TRIGGER), 'still logs created / cancelled');

console.log('\nPayload');
assert(PAYLOAD.length > 0, 'registration_notification_payload redefined');
assert(new RegExp(`'address', NULLIF\\(trim\\(regexp_replace\\(r\\.location, '${ZW}', '', 'g'\\)\\), ''\\)`).test(PAYLOAD),
    'address strips zero-width characters, trimmed, empty → NULL');
assert(/'league',\s+r\.league/.test(PAYLOAD) && /'estimated_duration_minutes', 120/.test(PAYLOAD), 'rest of payload unchanged');

console.log('\nData');
assert(new RegExp(`UPDATE branches[\\s\\S]*'PARK${ZW}\\+\\(\\\\S\\)', 'PARK, \\\\1'`).test(SQL), 'Gagarin Park: zero-width separator becomes ", "');
assert(new RegExp(`UPDATE branches\\s+SET location = NULLIF\\(trim\\(regexp_replace\\(location, '${ZW}', '', 'g'\\)\\), ''\\)\\s+WHERE location ~ '${ZW}'`).test(SQL),
    'remaining zero-width characters removed from every branch address');

console.log('\nGrants');
assert(/REVOKE ALL ON FUNCTION registration_notification_payload\(UUID\) FROM PUBLIC, anon, authenticated;/.test(SQL)
    && /GRANT EXECUTE ON FUNCTION registration_notification_payload\(UUID\) TO service_role;/.test(SQL), 'payload: service_role only');
assert(/REVOKE ALL ON FUNCTION tg_tournament_registration_events\(\) FROM PUBLIC, anon, authenticated;/.test(SQL), 'trigger fn: revoked from PUBLIC, anon, authenticated');
assert([...SQL.matchAll(/GRANT [^;]+;/g)].every(m => /TO service_role;$/.test(m[0])), 'every GRANT targets service_role only');

console.log('\nVerify script');
assert(/^\s*BEGIN;/m.test(VERIFY) && /ROLLBACK;\s*$/.test(VERIFY), 'verify wrapped in BEGIN … ROLLBACK');
assert(/pg_locks/.test(VERIFY) && /pg_get_functiondef/.test(VERIFY), 'verify checks the lock is defined and held');
assert(/RAISE EXCEPTION/.test(VERIFY) && /RAISE NOTICE 'OK %\/5: %'/.test(VERIFY), "verify raises on failure and prints 'OK n/N'");

console.log(`\n=== Summary ===\n  passed: ${passed}\n  failed: ${failed}\n`);
if (failed > 0) process.exit(1);
