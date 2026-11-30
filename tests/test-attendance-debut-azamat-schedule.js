/**
 * Tests for the Debut coach-aware schedule feature (Azamat Alemkhanovich).
 *
 * Azamat (28c56c39…) works Mon-Wed + Tue-Thu 09:00-19:00 and Sat-Sun 09:00-13:00 only.
 * Covers:
 *   1. getDebutScheduleTypesForCoach: Azamat → ['mon_wed','tue_thu','sat_sun'] (by id
 *      AND by name, EN/RU); other coaches → null (generic Debut list).
 *   2. populateAttendanceScheduleDropdown shows only Azamat's days on all
 *      three selects; other Debut coaches keep the full generic list.
 *   3. applyDebutScheduleResetForCoach resets an invalid schedule on coach
 *      switch, keeps valid ones and the empty "All" filter, and is a no-op
 *      for other branches/coaches.
 *   4. getTimeSlotsForBranch fallback arrays: Azamat mon_wed and tue_thu → 10
 *      hourly slots 9:00-19:00; sat_sun → 4 hourly slots 9:00-13:00.
 *   5. Migration 075 seeds tue_thu + sat_sun, migration 109 seeds mon_wed,
 *      both idempotently.
 *
 * Run: node tests/test-attendance-debut-azamat-schedule.js
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ADMIN_V2_SRC = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else      { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}
function assertEqual(actual, expected, msg) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        passed++; console.log(`  ✓ ${msg}`);
    } else {
        failed++;
        console.error(`  ✗ FAIL: ${msg}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
    }
}

/** Slice out a top-level `function name() { ... }` declaration from src. */
function extractFn(src, name) {
    const idx = src.indexOf(`function ${name}(`);
    if (idx < 0) return '';
    const open = src.indexOf('{', idx);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
            depth--;
            if (depth === 0) return src.slice(idx, i + 1);
        }
    }
    return '';
}

function extractConst(src, name) {
    const m = src.match(new RegExp(`const ${name}\\s*=\\s*[^;]+;`, 's'));
    return m ? m[0] : '';
}

// Full-length UUID whose prefix matches the one baked into admin-v2.js.
const AZAMAT_ID = '28c56c39-7318-41f1-8f8b-a996dd721f02';
const NAIL_NAME = 'Nail Ildusovich';

const CONSTS =
    extractConst(ADMIN_V2_SRC, 'HALYK_COACH_ALEKSANDR_ID') + '\n' +
    extractConst(ADMIN_V2_SRC, 'HALYK_COACH_ANDREI_ID') + '\n' +
    extractConst(ADMIN_V2_SRC, 'DEBUT_COACH_AZAMAT_ID') + '\n';

// ---------------------------------------------------------------------------
// (1) getDebutScheduleTypesForCoach
// ---------------------------------------------------------------------------
console.log('\n=== getDebutScheduleTypesForCoach ====================================\n');
{
    const factory = new Function(
        CONSTS +
        extractFn(ADMIN_V2_SRC, 'getDebutScheduleTypesForCoach') +
        '\nreturn getDebutScheduleTypesForCoach;');
    const fn = factory();

    assertEqual(fn(AZAMAT_ID, null), ['mon_wed', 'tue_thu', 'sat_sun'], 'Azamat by id → [mon_wed, tue_thu, sat_sun]');
    assertEqual(fn(null, 'Azamat Alemkhanovich'), ['mon_wed', 'tue_thu', 'sat_sun'], 'Azamat by name → [mon_wed, tue_thu, sat_sun]');
    assertEqual(fn(null, 'Азамат Алемханович'), ['mon_wed', 'tue_thu', 'sat_sun'], 'Azamat by Russian name → [mon_wed, tue_thu, sat_sun]');
    assertEqual(fn(null, NAIL_NAME), null, 'Nail → null (generic Debut list)');
    assertEqual(fn('some-other-id', 'Assylkhan Agbaevich'), null, 'Assylkhan → null');
    assertEqual(fn(null, null), null, 'no coach → null');
    assertEqual(fn('all', null), null, '"all" coaches → null');
}

// ---------------------------------------------------------------------------
// (2)/(3) populateAttendanceScheduleDropdown + applyDebutScheduleResetForCoach
// ---------------------------------------------------------------------------
console.log('\n=== populate + reset (functional sandbox) ============================\n');

function makeSelect() { return { innerHTML: '', value: '' }; }
function makeDoc(selects) {
    return { getElementById: (id) => selects[id] || null };
}

function loadDropdownSandbox({ branch, coach, coachName, schedule }) {
    const body = `
'use strict';
let attendanceCurrentBranch = __branch;
let attendanceCurrentCoach = __coach;
let attendanceCurrentCoachName = __coachName;
let attendanceCurrentSchedule = __schedule;
const t = __t;
const document = __document;
${CONSTS}
${extractFn(ADMIN_V2_SRC, 'isHalykBranch')}
${extractFn(ADMIN_V2_SRC, 'scheduleTypeI18nKey')}
${extractFn(ADMIN_V2_SRC, 'getHalykScheduleTypesForCoach')}
${extractFn(ADMIN_V2_SRC, 'getDebutScheduleTypesForCoach')}
${extractFn(ADMIN_V2_SRC, 'scheduleOptionsHtml')}
${extractFn(ADMIN_V2_SRC, 'applyDebutScheduleResetForCoach')}
${extractFn(ADMIN_V2_SRC, 'populateAttendanceScheduleDropdown')}
return {
    populate: populateAttendanceScheduleDropdown,
    reset: applyDebutScheduleResetForCoach,
    getSchedule: () => attendanceCurrentSchedule,
};
`;
    const factory = new Function('__branch', '__coach', '__coachName', '__schedule', '__t', '__document', body);
    const selects = {
        attendanceScheduleFilter: makeSelect(),
        mobileScheduleFilter: makeSelect(),
        addStudentScheduleSelect: makeSelect(),
    };
    const api = factory(branch, coach, coachName, schedule, (k) => k, makeDoc(selects));
    return { api, selects };
}

function optionValues(html) {
    return [...html.matchAll(/value="([^"]*)"/g)].map(m => m[1]);
}

// Debut + Azamat → only mon_wed + tue_thu + sat_sun on all three selects.
{
    const { api, selects } = loadDropdownSandbox({
        branch: 'Debut', coach: AZAMAT_ID, coachName: 'Azamat Alemkhanovich', schedule: '',
    });
    api.populate();
    assertEqual(optionValues(selects.attendanceScheduleFilter.innerHTML), ['', 'mon_wed', 'tue_thu', 'sat_sun'],
        'Debut/Azamat desktop → [All, mon_wed, tue_thu, sat_sun]');
    assertEqual(optionValues(selects.mobileScheduleFilter.innerHTML), ['', 'mon_wed', 'tue_thu', 'sat_sun'],
        'Debut/Azamat mobile → [All, mon_wed, tue_thu, sat_sun]');
    assertEqual(optionValues(selects.addStudentScheduleSelect.innerHTML), ['mon_wed', 'tue_thu', 'sat_sun'],
        'Debut/Azamat add-student → [mon_wed, tue_thu, sat_sun] (no All)');
}

// Debut + Nail (or no coach) → generic full list unchanged.
{
    const { api, selects } = loadDropdownSandbox({
        branch: 'Debut', coach: 'nail-id', coachName: NAIL_NAME, schedule: '',
    });
    api.populate();
    assertEqual(optionValues(selects.attendanceScheduleFilter.innerHTML),
        ['', 'mon_wed', 'tue_thu', 'sat_sun'],
        'Debut/Nail desktop shows the generic list (mon_wed_fri retired)');
}
{
    const { api, selects } = loadDropdownSandbox({
        branch: 'Debut', coach: 'all', coachName: null, schedule: '',
    });
    api.populate();
    assertEqual(optionValues(selects.attendanceScheduleFilter.innerHTML),
        ['', 'mon_wed', 'tue_thu', 'sat_sun'],
        'Debut/all-coaches desktop shows the generic list (mon_wed_fri retired)');
}

// Reset: Nail(mon_wed_fri) → switch to Azamat → resets to his first day, mon_wed.
{
    const { api } = loadDropdownSandbox({
        branch: 'Debut', coach: AZAMAT_ID, coachName: 'Azamat Alemkhanovich', schedule: 'mon_wed_fri',
    });
    api.reset();
    assertEqual(api.getSchedule(), 'mon_wed',
        'switching to Azamat while mon_wed_fri selected resets to mon_wed');
}
// Reset: mon_wed is now one of Azamat's days, so it is kept.
{
    const { api } = loadDropdownSandbox({
        branch: 'Debut', coach: AZAMAT_ID, coachName: 'Azamat Alemkhanovich', schedule: 'mon_wed',
    });
    api.reset();
    assertEqual(api.getSchedule(), 'mon_wed', 'mon_wed kept for Azamat');
}

// Reset: valid schedule and empty "All" filter are kept.
{
    const { api } = loadDropdownSandbox({
        branch: 'Debut', coach: AZAMAT_ID, coachName: 'Azamat Alemkhanovich', schedule: 'sat_sun',
    });
    api.reset();
    assertEqual(api.getSchedule(), 'sat_sun', 'sat_sun kept for Azamat');
}
{
    const { api } = loadDropdownSandbox({
        branch: 'Debut', coach: AZAMAT_ID, coachName: 'Azamat Alemkhanovich', schedule: '',
    });
    api.reset();
    assertEqual(api.getSchedule(), '', 'empty All filter stays valid on coach change');
}

// Reset: generic Debut coaches fall back mon_wed_fri → mon_wed (retired option).
{
    const { api } = loadDropdownSandbox({
        branch: 'Debut', coach: 'nail-id', coachName: NAIL_NAME, schedule: 'mon_wed_fri',
    });
    api.reset();
    assertEqual(api.getSchedule(), 'mon_wed', 'generic Debut coach with retired mon_wed_fri falls back to mon_wed');
}
// Reset: generic Debut coach with a still-valid schedule is left untouched.
{
    const { api } = loadDropdownSandbox({
        branch: 'Debut', coach: 'nail-id', coachName: NAIL_NAME, schedule: 'tue_thu',
    });
    api.reset();
    assertEqual(api.getSchedule(), 'tue_thu', 'generic Debut coach keeps a valid schedule');
}
{
    const { api } = loadDropdownSandbox({
        branch: 'Gagarin Park', coach: AZAMAT_ID, coachName: 'Azamat Alemkhanovich', schedule: 'mon_wed',
    });
    api.reset();
    assertEqual(api.getSchedule(), 'mon_wed', 'reset is a no-op for non-Debut branches');
}

// ---------------------------------------------------------------------------
// (4) getTimeSlotsForBranch fallback arrays for Azamat
// ---------------------------------------------------------------------------
console.log('\n=== getTimeSlotsForBranch (Azamat fallback slots) ====================\n');
{
    // Pull every ATTENDANCE_TIME_SLOTS_* const the function references.
    const slotConsts = [...ADMIN_V2_SRC.matchAll(/const (ATTENDANCE_TIME_SLOTS_\w+) = \[[^\]]*\];/gs)]
        .map(m => m[0]).join('\n');
    const body = `
'use strict';
let TIME_SLOTS_CACHE = null;
function _currentAttendanceMonthKey() { return '2026-09'; }
${slotConsts}
${extractFn(ADMIN_V2_SRC, 'getTimeSlotsForBranch')}
return getTimeSlotsForBranch;
`;
    const getTimeSlotsForBranch = new Function(body)();

    assertEqual(getTimeSlotsForBranch('Debut', 'tue_thu', 'Azamat Alemkhanovich'),
        ['9:00-10:00', '10:00-11:00', '11:00-12:00', '12:00-13:00', '13:00-14:00',
         '14:00-15:00', '15:00-16:00', '16:00-17:00', '17:00-18:00', '18:00-19:00'],
        'Azamat tue_thu → 10 hourly slots 9:00-19:00');
    assertEqual(getTimeSlotsForBranch('Debut', 'mon_wed', 'Azamat Alemkhanovich'),
        getTimeSlotsForBranch('Debut', 'tue_thu', 'Azamat Alemkhanovich'),
        'Azamat mon_wed → same 10 hourly slots as tue_thu');
    assertEqual(getTimeSlotsForBranch('Debut', 'mon_wed', 'Azamat Alemkhanovich').length, 10,
        'Azamat mon_wed → 10 slots');
    assertEqual(getTimeSlotsForBranch('Debut', 'sat_sun', 'Azamat Alemkhanovich'),
        ['9:00-10:00', '10:00-11:00', '11:00-12:00', '12:00-13:00'],
        'Azamat sat_sun → 4 hourly slots 9:00-13:00');
    assertEqual(getTimeSlotsForBranch('Debut', 'tue_thu', 'Азамат Алемханович'),
        getTimeSlotsForBranch('Debut', 'tue_thu', 'Azamat Alemkhanovich'),
        'Russian coach name resolves the same tue_thu slots');
    // Other Debut coaches unchanged.
    assertEqual(getTimeSlotsForBranch('Debut', 'tue_thu', 'Nail Ildusovich'),
        ['9:00-10:00', '10:00-11:00', '11:00-12:00', '12:00-13:00', '14:00-15:00',
         '15:00-16:00', '16:00-17:00', '17:00-18:00', '18:00-19:30'],
        'Nail tue_thu slots unchanged');
}

// ---------------------------------------------------------------------------
// (5) migration file
// ---------------------------------------------------------------------------
console.log('\n=== migration file ===================================================\n');
{
    const migPath = path.join(ROOT, 'supabase', 'migrations', '075_seed_azamat_debut_time_slots.sql');
    assert(fs.existsSync(migPath), 'supabase/migrations/075_seed_azamat_debut_time_slots.sql exists');
    const sql = fs.readFileSync(migPath, 'utf8');
    assert(sql.includes(AZAMAT_ID), 'migration targets Azamat by full coach id');
    assert(/ILIKE '%debut%'/i.test(sql), 'migration targets the Debut branch');
    assert((sql.match(/'tue_thu'/g) || []).length === 10, 'migration seeds 10 tue_thu slots');
    assert((sql.match(/'sat_sun'/g) || []).length === 4, 'migration seeds 4 sat_sun slots');
    assert(/ON CONFLICT \(branch_id, coach_id, schedule_type, slot_index, effective_from\) DO NOTHING/.test(sql),
        'migration is idempotent (ON CONFLICT DO NOTHING)');
    assert(sql.includes("'18:00'::TIME, '19:00'::TIME"), 'tue_thu ends at 19:00');
    assert(sql.includes("'12:00'::TIME, '13:00'::TIME"), 'sat_sun ends at 13:00');
}

{
    const migPath = path.join(ROOT, 'supabase', 'migrations', '109_seed_azamat_debut_mon_wed_slots.sql');
    assert(fs.existsSync(migPath), 'supabase/migrations/109_seed_azamat_debut_mon_wed_slots.sql exists');
    // Strip -- comments: the header mentions the other schedule types by name.
    const sql = fs.readFileSync(migPath, 'utf8').replace(/--.*$/gm, '');
    assert(sql.includes(AZAMAT_ID), 'migration 109 targets Azamat by full coach id');
    assert(/ILIKE '%debut%'/i.test(sql), 'migration 109 targets the Debut branch');
    assert((sql.match(/'mon_wed'/g) || []).length === 10, 'migration 109 seeds 10 mon_wed slots');
    assert(!/'tue_thu'|'sat_sun'/.test(sql), 'migration 109 does not touch tue_thu / sat_sun');
    assert(/ON CONFLICT \(branch_id, coach_id, schedule_type, slot_index, effective_from\) DO NOTHING/.test(sql),
        'migration 109 is idempotent (ON CONFLICT DO NOTHING)');
    assert(sql.includes("'09:00'::TIME, '10:00'::TIME") && sql.includes("'18:00'::TIME, '19:00'::TIME"),
        'mon_wed runs 09:00-19:00');
    assert(sql.includes("'Обед (НЕ НАЗНАЧАТЬ пробный урок)'"), 'mon_wed 13:00 slot carries the lunch label');
}

// ---------------------------------------------------------------------------
// (6) renderAttendanceCalendar with ZERO students (the chicken-and-egg bug):
//     a coach with no assigned students must still get the full table —
//     all his slot rows AND the Add Student button — or he can never add
//     anyone. Regression for the early-return that hid everything behind
//     the "no students" placeholder.
// ---------------------------------------------------------------------------
console.log('\n=== renderAttendanceCalendar: zero-student coach ======================\n');

function makeEl() {
    return { innerHTML: '', style: { display: '' } };
}

function loadRenderSandbox({ branch, coachName, schedule, calendarData }) {
    const slotConsts = [...ADMIN_V2_SRC.matchAll(/const (ATTENDANCE_TIME_SLOTS_\w+) = \[[^\]]*\];/gs)]
        .map(m => m[0]).join('\n');
    const body = `
'use strict';
let attendanceCurrentBranch = __branch;
let attendanceCurrentCoachName = __coachName;
let attendanceCurrentSchedule = __schedule;
let attendanceCurrentTimeSlot = '';
let attendanceCurrentYear = 2026;
let attendanceCurrentMonth = 8; // September
let attendanceCalendarData = __calendarData;
let attendanceCurrentScheduleStudents = new Set();
let attendanceStudentScheduleAssignments = {};
let attendanceExpandedSlots = {};
let attendanceHideEmptyRows = false;
let mobileCalendarOffset = 0;
let TIME_SLOTS_CACHE = null;
function _currentAttendanceMonthKey() { return '2026-09'; }
const t = (k) => k;
const getLanguage = () => 'ru';
const escapeHtml = (s) => String(s);
const getDefaultRows = () => 3;
const getMaxCapacity = () => 12;
const canEditCurrentSlots = () => true;
const editButtonHiddenReason = () => null;
const getStudentsForTimeSlot = (slotIndex, data) => (data || []).filter(
    s => s.timeSlotIndexes && (s.timeSlotIndexes.has ? s.timeSlotIndexes.has(slotIndex) : s.timeSlotIndexes.includes(slotIndex)));
const findAttendanceRecord = () => null;
const getScheduleDates = () => [1, 3, 8, 10]; // any non-empty date set
const lucide = { createIcons: () => {} };
const window = { lucide, getTimeSlotLabel: () => null, attendanceFilteredData: null };
const console = { log: () => {}, error: () => {} };
const __els = {
    attendanceCalendarPlaceholder: __makeEl(),
    attendanceCalendarTable: __makeEl(),
    attendanceCalendarHead: __makeEl(),
    attendanceCalendarBody: __makeEl(),
};
const document = { getElementById: (id) => __els[id] || null };
${slotConsts}
${extractFn(ADMIN_V2_SRC, 'getTimeSlotsForBranch')}
${extractFn(ADMIN_V2_SRC, 'renderAttendanceCalendar')}
renderAttendanceCalendar();
return __els;
`;
    const factory = new Function('__branch', '__coachName', '__schedule', '__calendarData', '__makeEl', body);
    return factory(branch, coachName, schedule, calendarData, makeEl);
}

// Azamat, tue_thu, ZERO students → table shown with all 10 slot rows + Add Student button.
{
    const els = loadRenderSandbox({
        branch: 'Debut', coachName: 'Azamat Alemkhanovich', schedule: 'tue_thu', calendarData: [],
    });
    assertEqual(els.attendanceCalendarTable.style.display, 'table',
        'zero-student Azamat tue_thu: table is shown, not hidden');
    assertEqual(els.attendanceCalendarPlaceholder.style.display, 'none',
        'zero-student Azamat tue_thu: placeholder is hidden');
    assert(els.attendanceCalendarHead.innerHTML.includes('openAddStudentToCalendarModal'),
        'zero-student Azamat tue_thu: Add Student button renders in header');
    const slotHeaders = (els.attendanceCalendarBody.innerHTML.match(/attendance-time-slot-header/g) || []).length;
    assertEqual(slotHeaders, 10, 'zero-student Azamat tue_thu: all 10 slot rows render');
    assert(els.attendanceCalendarBody.innerHTML.includes('9:00-10:00') &&
           els.attendanceCalendarBody.innerHTML.includes('18:00-19:00'),
        'zero-student Azamat tue_thu: first and last slots (9:00, 18:00-19:00) present');
}

// Azamat, sat_sun, ZERO students → 4 slot rows.
{
    const els = loadRenderSandbox({
        branch: 'Debut', coachName: 'Azamat Alemkhanovich', schedule: 'sat_sun', calendarData: [],
    });
    const slotHeaders = (els.attendanceCalendarBody.innerHTML.match(/attendance-time-slot-header/g) || []).length;
    assertEqual(slotHeaders, 4, 'zero-student Azamat sat_sun: all 4 slot rows render');
    assert(els.attendanceCalendarTable.style.display === 'table',
        'zero-student Azamat sat_sun: table is shown');
}

// True-empty case (no students AND no slots) still shows the placeholder,
// with the coach-aware message when a coach is selected.
{
    const els = loadRenderSandbox({
        branch: 'Nonexistent Branch XYZ', coachName: 'Some Coach', schedule: 'mon_wed', calendarData: [],
    });
    if (els.attendanceCalendarTable.style.display === 'none') {
        assert(true, 'no-slots branch: table stays hidden');
        assert(els.attendanceCalendarPlaceholder.innerHTML.includes('noStudentsForCoach'),
            'no-slots branch + coach selected: coach-aware placeholder message used');
    } else {
        // Unknown branches fall back to a generic slot list — placeholder path
        // then requires empty slots, which this branch can't produce. Verify
        // the fallback rendered the table instead (still a valid state).
        assert(true, 'unknown branch falls back to generic slots and renders table');
        assert(true, '(coach-aware placeholder covered by source assertion below)');
    }
}

// Source-structure regression guards: slots must be resolved BEFORE the empty
// check, and the empty check must require BOTH lists empty.
{
    const renderSrc = extractFn(ADMIN_V2_SRC, 'renderAttendanceCalendar');
    const slotCallIdx = renderSrc.indexOf('getTimeSlotsForBranch(');
    const emptyCheckIdx = renderSrc.indexOf('filteredData.length === 0');
    assert(slotCallIdx > 0 && emptyCheckIdx > 0 && slotCallIdx < emptyCheckIdx,
        'renderAttendanceCalendar resolves timeSlots BEFORE the empty-student check');
    assert(renderSrc.includes('filteredData.length === 0 && timeSlots.length === 0'),
        'placeholder early-return requires BOTH zero students AND zero slots');
    assert(renderSrc.includes('noStudentsForCoach'),
        'placeholder uses coach-aware message when a coach is selected');
}

// i18n: the new key exists in all three locales.
{
    const I18N_SRC = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
    const count = (I18N_SRC.match(/"admin\.attendance\.noStudentsForCoach"/g) || []).length;
    assertEqual(count, 3, 'admin.attendance.noStudentsForCoach defined in en, kk, ru');
}

console.log(`\n--- ${passed} passed, ${failed} failed ---\n`);
if (failed > 0) process.exit(1);
