/**
 * PRD_ATTENDANCE_VISIBILITY.md — attendance marks stay visible.
 * Run: node tests/test-attendance-visibility.js
 *
 * Runs the REAL supabase-data.js against a fake Supabase client:
 *   Task 1 — exclusions apply only from their effective_from month onward.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const DATA_SRC = fs.readFileSync(path.join(ROOT, 'supabase-data.js'), 'utf8');
const ADMIN_SRC = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Minimal PostgREST-like builder. tables[name] is an array of rows or
// { error } to simulate a missing table/column. Logs every call.
function makeClient(tables, log, rpcs = {}) {
    return {
        from(table) {
            const filters = [];
            const orders = [];
            let range = null;
            let upsertRows = null;
            const b = {
                select() { return b; },
                eq(col, v) { filters.push(r => r[col] === v); return b; },
                gte(col, v) { filters.push(r => r[col] >= v); return b; },
                lte(col, v) { filters.push(r => r[col] <= v); return b; },
                is(col, v) { filters.push(r => r[col] === v); return b; },
                in(col, vs) { filters.push(r => vs.includes(r[col])); return b; },
                or() { return b; },
                order(col, opts = {}) { orders.push([col, opts.ascending !== false]); return b; },
                range(from, to) { range = [from, to]; return b; },
                upsert(rows) { upsertRows = rows; return b; },
                then(resolve, reject) {
                    const t = tables[table];
                    if (upsertRows) {
                        log.push({ table, upsert: JSON.parse(JSON.stringify(upsertRows)) });
                        const bad = t && t.rejectColumn && upsertRows.some(r => t.rejectColumn in r);
                        return Promise.resolve({ data: null, error: bad ? { message: `column ${t.rejectColumn} not found` } : null })
                            .then(resolve, reject);
                    }
                    log.push({ table });
                    if (t && t.error) return Promise.resolve({ data: null, error: t.error }).then(resolve, reject);
                    let rows = (t || []).filter(r => filters.every(f => f(r)));
                    rows.sort((a, c) => {
                        for (const [col, asc] of orders) {
                            if (a[col] === c[col]) continue;
                            return (a[col] < c[col] ? -1 : 1) * (asc ? 1 : -1);
                        }
                        return 0;
                    });
                    if (range) rows = rows.slice(range[0], range[1] + 1);
                    return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
                }
            };
            return b;
        },
        rpc(name, args) {
            log.push({ rpc: name, args });
            const r = rpcs[name];
            if (!r) return Promise.resolve({ data: null, error: { message: `function ${name} does not exist` } });
            return Promise.resolve(typeof r === 'function' ? r(args) : r);
        }
    };
}

function load(tables, rpcs) {
    const log = [];
    const window = { supabaseClient: makeClient(tables, log, rpcs) };
    const ctx = { window, console: { log() {}, warn() {}, error() {} }, Promise };
    vm.createContext(ctx);
    vm.runInContext(DATA_SRC, ctx);
    return { data: window.supabaseData, window, log };
}

const B = 'halyk';
const L0 = 'logical-0';
let rowId = 0;
const row = (student_id, effective_from, hidden = false, time_slot_index = 0, logical_slot_id = L0) => ({
    id: ++rowId, student_id, branch_id: B, schedule_type: 'tue_thu', time_slot_index,
    logical_slot_id, effective_from, hidden, updated_at: `t${rowId}`
});
const slotsOf = (res, sid) => res.assignments.filter(a => a.studentId === sid).map(a => a.timeSlotIndex);

(async () => {
    console.log('\nTask 1 — exclusion month scope (_applySlotExclusions via getTimeSlotAssignments)');
    {
        const tables = {
            student_time_slot_assignments: [row('s1', '1970-01-01'), row('s1', '2026-12-01', true),
                row('legacy', '1970-01-01')],
            student_slot_exclusions: [
                { student_id: 's1', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, active: true, effective_from: '2026-12-01' },
                { student_id: 'legacy', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, active: true, effective_from: null }
            ]
        };
        const { data } = load(tables);
        const nov = await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 10);
        assert(same(slotsOf(nov, 's1'), [0]), 'deleted in Dec → still in its slot in Nov (past marks visible)');
        const dec = await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 11);
        assert(same(slotsOf(dec, 's1'), []) && dec.hiddenStudentIds.includes('s1'), 'deleted in Dec → hidden in Dec');
        const jan = await data.getTimeSlotAssignments(B, 'tue_thu', 2027, 0);
        assert(same(slotsOf(jan, 's1'), []), 'and every later month');
        assert(same(slotsOf(nov, 'legacy'), []) && same(slotsOf(jan, 'legacy'), []), 'legacy NULL exclusion still applies to every month');

        // Exclusion alone (hide row missing) also respects the month.
        tables.student_time_slot_assignments = [row('s1', '1970-01-01')];
        const { data: d2 } = load(tables);
        assert(same(slotsOf(await d2.getTimeSlotAssignments(B, 'tue_thu', 2026, 10), 's1'), [0]), 'exclusion dated Dec ignored for Nov');
        assert(same(slotsOf(await d2.getTimeSlotAssignments(B, 'tue_thu', 2026, 11), 's1'), []), 'exclusion dated Dec applies in Dec');
    }

    console.log('\nTask 1 — pre-113 (no effective_from column) keeps today\'s behaviour');
    {
        const tables = {
            student_time_slot_assignments: [row('s1', '1970-01-01')],
            student_slot_exclusions: [{ student_id: 's1', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, active: true }]
        };
        const { data } = load(tables);
        assert(same(slotsOf(await data.getTimeSlotAssignments(B, 'tue_thu', 2026, 10), 's1'), []), 'exclusion without the column = all months');
        tables.student_slot_exclusions = { error: { message: 'relation "student_slot_exclusions" does not exist' } };
        const { data: d2 } = load(tables);
        assert(same(slotsOf(await d2.getTimeSlotAssignments(B, 'tue_thu', 2026, 10), 's1'), [0]), 'table missing → fail open');
    }

    console.log('\nTask 1 — filterExcludedSlots (students table / profile chips) uses the same month rule');
    {
        const { window } = load({});
        const resolved = [{ studentId: 's1', branchId: B, scheduleType: 'tue_thu', timeSlotIndex: 0, logicalSlotId: L0 }];
        const excl = [{ student_id: 's1', branch_id: B, schedule_type: 'tue_thu', time_slot_index: 0, logical_slot_id: L0, effective_from: '2026-12-01' }];
        assert(window.filterExcludedSlots(resolved, excl, '2026-11-30').length === 1, 'future exclusion ignored');
        assert(window.filterExcludedSlots(resolved, excl, '2026-12-31').length === 0, 'current exclusion applies');
        assert(window.filterExcludedSlots(resolved, excl).length === 0, 'no month → unscoped (unchanged)');
    }

    console.log('\nTask 1 — addStudentSlotExclusion writes effective_from');
    {
        const tables = { student_slot_exclusions: [] };
        const { data, log } = load(tables);
        assert(await data.addStudentSlotExclusion('s1', B, 'tue_thu', 0, L0, '2026-12-01') === true, 'write ok');
        assert(log[0].upsert[0].effective_from === '2026-12-01' && log[0].upsert[0].logical_slot_id === L0, 'row carries effective_from');
        tables.student_slot_exclusions = { rejectColumn: 'effective_from' };
        const { data: d2, log: log2 } = load(tables);
        assert(await d2.addStudentSlotExclusion('s1', B, 'tue_thu', 0, L0, '2026-12-01') === true, 'pre-113: still succeeds');
        assert(log2.length === 2 && !('effective_from' in log2[1].upsert[0]), 'pre-113: retried without the column');
        const { data: d3, log: log3 } = load({ student_slot_exclusions: [] });
        await d3.addStudentSlotExclusion('s1', B, 'tue_thu', 0, null);
        assert(!('effective_from' in log3[0].upsert[0]) && log3.length === 1, 'no date given → column untouched');
    }

    console.log('\nTask 1 — delete path passes the displayed month');
    {
        const start = ADMIN_SRC.indexOf('async function deleteStudentFromCalendar(');
        const body = ADMIN_SRC.slice(start, ADMIN_SRC.indexOf('\nasync function ', start + 10));
        const calls = body.match(/addStudentSlotExclusion\?\.\([\s\S]*?\);/g) || [];
        assert(calls.length === 2 && calls.every(c => /displayedMonthStart\);$/.test(c)),
            'both exclusion writes pass displayedMonthStart');
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
