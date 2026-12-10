/**
 * Headline "Active Students" stat (admin-v2 loadStatistics) excludes
 * Детский Дом students; they stay active everywhere else.
 *
 * Run: node tests/test-active-count-excludes-detsky-dom.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ADMIN_JS = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else      { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

function extract(src, marker) {
    const start = src.indexOf(marker);
    if (start < 0) return null;
    let i = src.indexOf('{', start), depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    return null;
}

const constLine = ADMIN_JS.match(/const ACTIVE_COUNT_EXCLUDED_BRANCHES = \[[^\]]*\];/);
assert(!!constLine, 'ACTIVE_COUNT_EXCLUDED_BRANCHES defined');
assert(constLine && constLine[0].includes("'Детский Дом'"), 'Детский Дом is excluded');

const helper = extract(ADMIN_JS, 'function countHeadlineActiveStudents(');
const loadStats = extract(ADMIN_JS, 'function loadStatistics(');
assert(!!helper && !!loadStats, 'helper + loadStatistics extracted');

const els = {};
const ctx = {
    students: [
        { status: 'active', branch: 'Халык' },
        { status: 'active', branch: 'Детский Дом' },
        { status: 'active', branch: 'Детский Дом' },
        { status: 'frozen', branch: 'Халык' },
        { status: 'left', branch: 'Детский Дом' },
        { status: 'active', branch: 'Online' },
    ],
    coaches: [{}, {}],
    branches: [{ name: 'Халык' }, { name: 'Детский Дом' }, { name: 'Online' }],
    document: { getElementById: (id) => (els[id] = els[id] || { textContent: '' }) },
};
vm.createContext(ctx);
vm.runInContext(`${constLine[0]}\n${helper}\n${loadStats}\nloadStatistics();`, ctx);

assert(els.activeStudents.textContent === 2, `Active Students card = 2 (got ${els.activeStudents.textContent})`);
assert(els.studentCount.textContent === 2, `nav badge = 2 (got ${els.studentCount.textContent})`);
assert(els.totalStudents.textContent === 6, `Total Students unchanged = 6 (got ${els.totalStudents.textContent})`);
assert(vm.runInContext('countHeadlineActiveStudents(null)', ctx) === 0, 'null list → 0');

// Exclusion must stay scoped to the headline stat: no status / data changes.
assert(!/status\s*=\s*['"]inactive['"]/.test(helper), 'helper does not alter student status');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
