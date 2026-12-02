/**
 * Regression tests for supabase/functions/analytics-attendance/attendance-logic.mjs.
 *
 * 1. fetchAll must page past PostgREST's max_rows = 1000 cap. Before the fix,
 *    rates/summary/alerts/calendar stopped at 1000 rows (Debut Oct 2026:
 *    1000 of 1971).
 * 2. monthRange must return the real last day of the month. The old code
 *    always used day 31, so Postgres rejected Nov/Sep/Apr/Jun/Feb queries
 *    ("date/time field value out of range: 2026-11-31").
 *
 * Run: node tests/test-analytics-attendance-paging.js
 */

const path = require('path');
const fs = require('fs');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
function assertEqual(actual, expected, msg) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) { passed++; console.log(`  ✓ ${msg}`); }
    else {
        failed++;
        console.error(`  ✗ FAIL: ${msg}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
    }
}

// Fake query that behaves like PostgREST: .range() is honoured but no response
// ever holds more than MAX_ROWS rows.
const MAX_ROWS = 1000;
function fakeTable(rows, calls) {
    return () => ({
        range(from, to) {
            calls.push([from, to]);
            const end = Math.min(to + 1, from + MAX_ROWS);
            return Promise.resolve({ data: rows.slice(from, end), error: null });
        },
    });
}

async function run() {
    const L = await import(path.join(__dirname, '..', 'supabase', 'functions', 'analytics-attendance', 'attendance-logic.mjs'));

    console.log('\n=== fetchAll ===========================================================\n');
    const rows1971 = Array.from({ length: 1971 }, (_, i) => ({ id: i }));
    let calls = [];
    const all = await L.fetchAll(fakeTable(rows1971, calls));
    assertEqual(all.length, 1971, 'returns all 1971 rows (Debut Oct 2026), not 1000');
    assertEqual(all[1970].id, 1970, 'last row included');
    assertEqual(calls, [[0, 999], [1000, 1999]], 'two pages of 1000');

    calls = [];
    const exact = await L.fetchAll(fakeTable(Array.from({ length: 2000 }, (_, i) => ({ id: i })), calls));
    assertEqual(exact.length, 2000, 'exact multiple of 1000: all rows');
    assertEqual(calls.length, 3, 'exact multiple of 1000: stops after the empty page');

    calls = [];
    const small = await L.fetchAll(fakeTable([{ id: 1 }], calls));
    assertEqual(small.length, 1, 'single row');
    assertEqual(calls.length, 1, 'small result: one request');

    calls = [];
    const none = await L.fetchAll(() => ({ range() { calls.push(1); return Promise.resolve({ data: null, error: null }); } }));
    assertEqual(none, [], 'null data → []');

    let threw = null;
    try {
        await L.fetchAll(() => ({ range: () => Promise.resolve({ data: null, error: new Error('boom') }) }));
    } catch (e) { threw = e; }
    assert(threw && threw.message === 'boom', 'query error is thrown, not swallowed');

    console.log('\n=== monthRange =========================================================\n');
    assertEqual(L.monthRange('2026', '11'), { from: '2026-11-01', to: '2026-11-30' }, 'Nov 2026 ends on the 30th');
    assertEqual(L.monthRange('2026', '10'), { from: '2026-10-01', to: '2026-10-31' }, 'Oct 2026 ends on the 31st');
    assertEqual(L.monthRange('2026', '2'), { from: '2026-02-01', to: '2026-02-28' }, 'Feb 2026 (non-leap), unpadded month');
    assertEqual(L.monthRange('2028', '02'), { from: '2028-02-01', to: '2028-02-29' }, 'Feb 2028 (leap)');
    assertEqual(L.monthRange('2026', '12'), { from: '2026-12-01', to: '2026-12-31' }, 'Dec');
    assertEqual(L.monthRange('2026', '13'), null, 'month 13 → null');
    assertEqual(L.monthRange('2026', '0'), null, 'month 0 → null');
    assertEqual(L.monthRange('abc', '11'), null, 'bad year → null');

    console.log('\n=== index.ts wiring ====================================================\n');
    const src = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'analytics-attendance', 'index.ts'), 'utf8');
    assert(src.includes("from './attendance-logic.mjs'"), 'index.ts imports attendance-logic.mjs');
    assert(!/-31`/.test(src), 'no hard-coded day 31 left');
    for (const action of ['rates', 'summary', 'alerts', 'calendar']) {
        const start = src.indexOf(`if (action === '${action}')`);
        const end = src.indexOf("if (action === '", start + 10);
        const block = src.slice(start, end === -1 ? undefined : end);
        assert(start !== -1 && block.includes('fetchAll('), `${action} reads through fetchAll`);
        assert(/\.order\('id'\)/.test(block), `${action} orders by id so pages are stable`);
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
