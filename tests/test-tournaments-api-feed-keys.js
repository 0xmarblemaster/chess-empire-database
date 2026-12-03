/**
 * tournaments-api key scopes (static).
 * Run: node tests/test-tournaments-api-feed-keys.js
 *
 * The students-api write-list keys (CHESS_EMPIRE_WRITE_KEY: AmoCRM, Chesster
 * backend) may READ the WhatsApp confirmation feed (GET /registrations/events,
 * GET /registrations/:id) but must never register or delete registrations.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(
    path.join(__dirname, '..', 'supabase', 'functions', 'tournaments-api', 'index.ts'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

function fnBody(name) {
    const start = SRC.indexOf(`async function ${name}(`);
    if (start === -1) return '';
    const next = SRC.indexOf('\nasync function ', start + 1);
    const entry = SRC.indexOf('\nexport async function handle', start + 1);
    const ends = [next, entry].filter((i) => i !== -1);
    return SRC.slice(start, ends.length ? Math.min(...ends) : undefined);
}
const guard = (body) => (body.match(/if \(!(\w+)\(ctx\.req\)\) return err\('unauthorized', 401\)/) || [])[1];

console.log('\nKey lists');
assert(/const FEED_KEYS = \(Deno\.env\.get\('CHESS_EMPIRE_WRITE_KEY'\) \?\? ''\)\s*\.split\(','\)\s*\.map\(\(k\) => k\.trim\(\)\)\s*\.filter\(\(k\) => k !== ''\)/.test(SRC),
    'FEED_KEYS parses the comma-separated CHESS_EMPIRE_WRITE_KEY, blanks dropped');
assert(!/const API_KEYS = [^\n]*WRITE_KEY/.test(SRC), 'write-list keys are NOT in API_KEYS');
assert(/function feedAuthorized\(req: Request\): boolean \{\s*return authorized\(req\) \|\| FEED_KEYS\.includes\(req\.headers\.get\('x-api-key'\) \?\? ''\)/.test(SRC),
    'feedAuthorized = full keys OR write-list keys');

console.log('\nRoute guards');
assert(guard(fnBody('getRegistrationEvents')) === 'feedAuthorized', 'GET /registrations/events → feedAuthorized');
assert(guard(fnBody('getRegistration')) === 'feedAuthorized', 'GET /registrations/:id → feedAuthorized');
assert(guard(fnBody('registerPlayer')) === 'authorized', 'POST register stays full-key only');
assert(guard(fnBody('deleteRegistration')) === 'authorized', 'DELETE registration stays full-key only');
assert(guard(fnBody('getStudentRegistrations')) === 'authorized', 'student registrations stay full-key only');
assert((SRC.match(/feedAuthorized\(ctx\.req\)/g) || []).length === 2, 'feedAuthorized used on exactly the 2 feed routes');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
