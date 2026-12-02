/**
 * PRD_REGISTRATION_EVENTS.md — migration 115 contract test (static).
 * Run: node tests/test-registration-events-migration.js
 *
 * Events table (RLS on, no policies, nothing granted to anon / authenticated),
 * the AFTER INSERT / BEFORE DELETE triggers, the payload + feed functions
 * (SECURITY DEFINER, search_path = public, service_role only) and the verify
 * script. Behaviour was exercised against a real Postgres via
 * 115_tournament_registration_events_verify.sql.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const strip = (s) => s.replace(/--[^\n]*/g, '');
const SQL = strip(fs.readFileSync(path.join(DIR, '115_tournament_registration_events.sql'), 'utf8'));
const VERIFY = strip(fs.readFileSync(path.join(DIR, '115_tournament_registration_events_verify.sql'), 'utf8'));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

// Header of `CREATE OR REPLACE FUNCTION name(` through its closing `$$;`.
function fnBody(name) {
    const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
    if (start === -1) return '';
    const end = SQL.indexOf('$$;', SQL.indexOf('$$', start) + 2);
    return SQL.slice(start, end);
}

const PAYLOAD = fnBody('registration_notification_payload');
const TRIGGER = fnBody('tg_tournament_registration_events');
const FEED = fnBody('get_registration_events');

console.log('\nTransaction + idempotent');
assert(/^\s*BEGIN;/m.test(SQL) && /COMMIT;\s*$/.test(SQL), 'wrapped in BEGIN/COMMIT');
assert(!/CREATE FUNCTION/.test(SQL.replace(/CREATE OR REPLACE FUNCTION/g, '')), 'every function is CREATE OR REPLACE');
assert(!/CREATE TABLE (?!IF NOT EXISTS)/.test(SQL) && !/CREATE INDEX (?!IF NOT EXISTS)/.test(SQL),
    'tables / indexes are IF NOT EXISTS');
const triggers = [...SQL.matchAll(/CREATE TRIGGER (\w+)/g)].map(m => m[1]);
assert(triggers.every(t => new RegExp(`DROP TRIGGER IF EXISTS ${t} ON tournament_registrations;`).test(SQL)),
    'every trigger is dropped IF EXISTS before CREATE');
assert(!/\b(TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i.test(SQL), 'no data changes (no backfill)');
assert(!/INSERT\s+INTO\s+tournament_registration_events/i.test(SQL.replace(TRIGGER, '')),
    'events are only written by the trigger function');

console.log('\nEvents table');
assert(/CREATE TABLE IF NOT EXISTS tournament_registration_events \(/.test(SQL), 'creates tournament_registration_events');
assert(/seq\s+BIGSERIAL PRIMARY KEY/.test(SQL), 'seq bigserial primary key');
assert(/event\s+TEXT NOT NULL CHECK \(event IN \('created', 'cancelled'\)\)/.test(SQL), "event check in ('created','cancelled')");
assert(/registration_id UUID NOT NULL,/.test(SQL), 'registration_id uuid not null (no FK: survives the delete)');
assert(/tournament_id\s+UUID,/.test(SQL) && /student_id\s+UUID,/.test(SQL) && /source\s+TEXT,/.test(SQL), 'tournament_id / student_id / source columns');
assert(/occurred_at\s+TIMESTAMPTZ NOT NULL DEFAULT now\(\)/.test(SQL), 'occurred_at timestamptz not null default now()');
assert(/snapshot\s+JSONB/.test(SQL), 'snapshot jsonb');
assert(/ON tournament_registration_events \(registration_id\)/.test(SQL), 'index on (registration_id)');
assert(/ALTER TABLE tournament_registration_events ENABLE ROW LEVEL SECURITY;/.test(SQL), 'RLS enabled');
assert(!/CREATE POLICY/i.test(SQL), 'no policies (anon / authenticated read nothing)');
assert(/REVOKE ALL ON tournament_registration_events FROM PUBLIC, anon, authenticated;/.test(SQL), 'table: REVOKE ALL from PUBLIC, anon, authenticated');
assert(!/GRANT [^;]* ON (TABLE )?tournament_registration_events/i.test(SQL), 'table: nothing granted');

console.log('\nTriggers');
assert(/CREATE TRIGGER trg_tournament_registration_events_ins\s+AFTER INSERT ON tournament_registrations\s+FOR EACH ROW EXECUTE FUNCTION tg_tournament_registration_events\(\);/.test(SQL),
    'trg_tournament_registration_events_ins: AFTER INSERT FOR EACH ROW');
assert(/CREATE TRIGGER trg_tournament_registration_events_del\s+BEFORE DELETE ON tournament_registrations\s+FOR EACH ROW EXECUTE FUNCTION tg_tournament_registration_events\(\);/.test(SQL),
    'trg_tournament_registration_events_del: BEFORE DELETE FOR EACH ROW (guest contact still readable)');
assert(/'created', NEW\.id, NEW\.tournament_id, NEW\.student_id, NEW\.source,\s*jsonb_build_object\('registered_at', NEW\.registered_at, 'player_name', NEW\.player_name\)/.test(TRIGGER),
    "INSERT logs 'created' with {registered_at, player_name} snapshot");
assert(/'cancelled', OLD\.id, OLD\.tournament_id, OLD\.student_id, OLD\.source,\s*registration_notification_payload\(OLD\.id\)/.test(TRIGGER),
    "DELETE logs 'cancelled' with the full payload snapshot");
assert(/RETURN OLD;/.test(TRIGGER), 'BEFORE DELETE returns OLD (delete proceeds)');

console.log('\nFunctions: SECURITY DEFINER, search_path, volatility');
for (const [name, body, stable] of [
    ['registration_notification_payload', PAYLOAD, true],
    ['get_registration_events', FEED, true],
    ['tg_tournament_registration_events', TRIGGER, false],
]) {
    assert(body.length > 0, `${name} defined`);
    assert(/SECURITY DEFINER\s+SET search_path = public/.test(body), `${name}: SECURITY DEFINER, search_path = public`);
    if (stable) assert(/\bSTABLE\b/.test(body), `${name}: STABLE`);
}
assert(/registration_notification_payload\(p_registration_id UUID\)\s+RETURNS JSONB/.test(PAYLOAD), 'payload(p_registration_id uuid) returns jsonb');
assert(/IF NOT FOUND THEN\s+RETURN NULL;/.test(PAYLOAD), 'payload is NULL for an unknown registration');
for (const key of ['registration_id', 'registered_at', 'source', 'participant', 'student_code', 'full_name', 'parent_name',
                   'contact', 'phone_source', 'tournament', 'league', 'start_time', 'estimated_duration_minutes', 'branch', 'address']) {
    assert(PAYLOAD.includes(`'${key}'`), `payload has key '${key}'`);
}
assert(/to_char\(r\.start_time, 'HH24:MI'\)/.test(PAYLOAD), "start_time formatted 'HH24:MI'");
assert(/'estimated_duration_minutes', 120/.test(PAYLOAD), 'estimated_duration_minutes = 120');
assert(/v_phone_src := 'parent_phone'/.test(PAYLOAD) && /v_phone_src := 'guest_contact'/.test(PAYLOAD), 'phone from parent_phone or guest contact');
assert(/LEFT JOIN tournament_guest_contacts gc/.test(PAYLOAD), 'payload reads the guest contact');

assert(/get_registration_events\(\s*p_since_seq BIGINT DEFAULT 0,\s*p_limit\s+INT\s+DEFAULT 100\s*\) RETURNS JSONB/.test(FEED),
    'get_registration_events(p_since_seq bigint default 0, p_limit int default 100) returns jsonb');
assert(/LEAST\(GREATEST\(COALESCE\(p_limit, 100\), 1\), 500\)/.test(FEED), 'limit clamped to 1..500');
assert(/WHERE seq > v_since\s+ORDER BY seq\s+LIMIT v_limit/.test(FEED), 'seq > since, ordered by seq, limited');
assert(/'still_registered', EXISTS/.test(FEED), 'still_registered from the live registration row');
assert(/COALESCE\(\s*registration_notification_payload\(e\.registration_id\),[\s\S]*c\.event = 'cancelled'[\s\S]*ORDER BY c\.seq DESC LIMIT 1\),\s*e\.snapshot\)/.test(FEED),
    'payload = live payload, else latest cancelled snapshot, else own snapshot');
assert(/'events', v_events, 'last_seq', v_last, 'has_more', v_more/.test(FEED), 'returns {events, last_seq, has_more}');
assert(/v_last := COALESCE\(v_last, v_since\)/.test(FEED), 'last_seq falls back to since_seq');

console.log('\nGrants');
for (const sig of ['registration_notification_payload\\(UUID\\)', 'get_registration_events\\(BIGINT, INT\\)']) {
    assert(new RegExp(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated;`).test(SQL), `${sig.replace(/\\/g, '')}: revoked from PUBLIC, anon, authenticated`);
    assert(new RegExp(`GRANT EXECUTE ON FUNCTION ${sig} TO service_role;`).test(SQL), `${sig.replace(/\\/g, '')}: granted to service_role only`);
}
assert(/REVOKE ALL ON FUNCTION tg_tournament_registration_events\(\) FROM PUBLIC, anon, authenticated;/.test(SQL), 'trigger fn: revoked from PUBLIC, anon, authenticated');
const grants = [...SQL.matchAll(/GRANT [^;]+;/g)].map(m => m[0]);
assert(grants.every(g => /TO service_role;$/.test(g)), 'every GRANT targets service_role only');

console.log('\nVerify script');
assert(/^\s*BEGIN;/m.test(VERIFY) && /ROLLBACK;\s*$/.test(VERIFY), 'verify wrapped in BEGIN … ROLLBACK');
assert(/INSERT INTO tournament_guest_contacts/.test(VERIFY), 'verify creates a guest registration + contact');
assert(/DELETE FROM tournament_registrations/.test(VERIFY), 'verify deletes a registration');
assert(/get_registration_events\(v_base, 1\)/.test(VERIFY) && /has_more/.test(VERIFY), 'verify checks since filter + has_more');
assert(/has_table_privilege\('anon', 'public\.tournament_registration_events', 'SELECT'\)/.test(VERIFY)
    && /has_table_privilege\('authenticated', 'public\.tournament_registration_events', 'SELECT'\)/.test(VERIFY),
    'verify checks anon / authenticated have no SELECT');
assert(/RAISE EXCEPTION/.test(VERIFY) && /RAISE NOTICE 'OK %\/14: %'/.test(VERIFY), "verify raises on failure and prints 'OK n/N'");

console.log(`\n=== Summary ===\n  passed: ${passed}\n  failed: ${failed}\n`);
if (failed > 0) process.exit(1);
