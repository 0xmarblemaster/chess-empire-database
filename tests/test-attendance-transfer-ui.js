/**
 * PRD_ATTENDANCE_TRANSFER.md P2 + P3 — attendance-page wiring (static /
 * DOM-light).
 * Run: node tests/test-attendance-transfer-ui.js
 *
 * Menu item wired, modal markup + script tag, RPC names, undo button, P3 hook
 * after the add, i18n keys in ru/kk/en, preview rendering, and
 * upsertAttendance passing time_slot_id.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ADMIN = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'admin-v2.html'), 'utf8');
const COACH_HTML = fs.readFileSync(path.join(ROOT, 'coach.html'), 'utf8');
const I18N = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

// Source of a top-level `function name(` / `async function name(` up to the
// next top-level declaration.
function fnSource(name) {
    const m = ADMIN.match(new RegExp(`\\n(?:async )?function ${name}\\(`));
    if (!m) return '';
    const rest = ADMIN.slice(m.index + 1);
    const next = rest.slice(1).search(/\n(?:async function|function|let|const|\/\/ =+)\s/);
    return next === -1 ? rest : rest.slice(0, next + 1);
}

console.log('\nRow menu item');
{
    const menuStart = ADMIN.indexOf('class="student-action-menu"');
    const menu = ADMIN.slice(menuStart, ADMIN.indexOf('</div>', menuStart));
    assert(/openTransferStudentModal\('\$\{student\.id\}', '\$\{firstName\} \$\{lastName\}', \$\{slotIndex\}\)/.test(menu),
        'menu button opens the transfer modal for this student + slot');
    assert(/closeStudentMenu\('\$\{student\.id\}', \$\{slotIndex\}\)/.test(menu.slice(menu.indexOf('openTransferStudentModal'))),
        'transfer button closes the menu');
    assert(menu.includes("t('admin.attendance.transfer.menu')"), 'menu label via i18n');
    assert(menu.indexOf('openTransferStudentModal') < menu.indexOf('deleteStudentFromCalendar'), 'sits next to the delete button');
}

console.log('\nModal markup + script');
{
    for (const id of ['transferStudentModal', 'transferScheduleSelect', 'transferCoachSelect',
        'transferTimeSlotSelect', 'transferPreview', 'transferConfirmBtn', 'transferStudentName']) {
        assert(HTML.includes(`id="${id}"`), `admin-v2.html has #${id}`);
    }
    assert(/id="transferCoachSelect"[^>]*onchange="onTransferCoachChange\(\)"/.test(HTML), 'coach change re-derives schedules');
    assert(/id="transferScheduleSelect"[^>]*onchange="onTransferScheduleChange\(\)"/.test(HTML), 'schedule change refreshes slots + preview');
    assert(/onclick="submitTransferStudent\(\)"/.test(HTML), 'confirm wired');
    const transferTag = HTML.indexOf('src="attendance-transfer.js');
    assert(transferTag !== -1 && transferTag < HTML.indexOf('src="admin-v2.js'), 'attendance-transfer.js loaded before admin-v2.js');
    assert(!/attendanceCalendar|admin-v2\.js/.test(COACH_HTML),
        'coach.html has no attendance page (coaches use admin-v2.html, so they get the same UI)');
}

console.log('\nModal behaviour');
{
    const open = fnSource('openTransferStudentModal');
    assert(/_assignmentChainsBySlot\[`\$\{studentId\}:\$\{slotIndex\}`\]/.test(open), 'source chains from _assignmentChainsBySlot');
    assert(/getSlotIndexForPosition\(/.test(open) && /getLogicalSlotIdForPosition\(/.test(open), 'falls back to the displayed position chain');
    assert(/_transferMonthStart\(attendanceCurrentYear, attendanceCurrentMonth\)/.test(open), 'month = displayed month');
    assert(/c\.branchIds && c\.branchIds\.includes\(branch\.id\)/.test(fnSource('onTransferBranchChange')),
        'coach list = coaches of the branch');
    assert(/student\?\.coachId/.test(open), "defaults to the student's coach");

    const coachChange = fnSource('onTransferCoachChange');
    assert(/getAddStudentScheduleTypes\(/.test(coachChange), 'schedules from the Add-Student sources');
    assert(!/ty !== _transferCtx\.fromSchedule/.test(coachChange), 'current schedule offered (v2: other coach / branch, same days)');
    assert(/TRANSFER_SCHEDULE_WEEKDAYS/.test(coachChange), 'only schedules the transfer mapping knows');

    const schedTypes = fnSource('getAddStudentScheduleTypes');
    assert(/getHalykScheduleTypesForCoach/.test(schedTypes) && /getDebutScheduleTypesForCoach/.test(schedTypes),
        'Halyk / Debut stay coach-aware');

    assert(/getTimeSlotsForBranch\(/.test(fnSource('onTransferScheduleChange')), 'slots via getTimeSlotsForBranch');

    const params = fnSource('buildTransferRpcParams');
    for (const p of ['p_student_id', 'p_from_branch_id', 'p_to_branch_id', 'p_from_schedule', 'p_from_chains', 'p_to_schedule', 'p_to_slot_index',
        'p_to_logical_slot_id', 'p_to_coach_id', 'p_month', 'p_dry_run', 'p_marks_only']) {
        assert(params.includes(`${p}:`), `RPC params include ${p}`);
    }

    const preview = fnSource('refreshTransferPreview');
    assert(/rpc\('transfer_student_v2', buildTransferRpcParams\(true\)\)/.test(preview), 'preview = dry run');
    assert(/seq !== _transferPreviewSeq/.test(preview), 'stale previews are dropped');

    const submit = fnSource('submitTransferStudent');
    assert(/rpc\('transfer_student_v2', buildTransferRpcParams\(false\)\)/.test(submit), 'confirm = live RPC');
    assert(/MAX_TIME_SLOT_CAPACITY/.test(submit) && /DEBUT_MAX_TIME_SLOT_CAPACITY/.test(submit) &&
        /VASILY_MAX_TIME_SLOT_CAPACITY/.test(submit), 'capacity check copied from the add flow');
    assert(submit.indexOf('studentsInSlot.length >= maxCapacity') < submit.indexOf("rpc('transfer_student_v2'"),
        'capacity checked before the RPC');
    assert(/showTransferUndoToast\(data, ctx\.studentName, \{/.test(submit) && /await loadAttendanceData\(\)/.test(submit),
        'success → undo toast → reload');

    const toast = fnSource('showTransferUndoToast');
    assert(/t\('admin\.attendance\.transfer\.undo'\)/.test(toast), 'toast has an Undo button');
    assert(/rpc\('undo_attendance_transfer', \{\s*p_transfer_id: result\?\.transfer_id/.test(toast), 'Undo calls undo_attendance_transfer');
    assert(/textContent = t\('admin\.attendance\.transfer\.success'/.test(toast), 'student name rendered as text, not HTML');
}

console.log('\nP3 — delete + re-add hook');
{
    const add = fnSource('submitAddStudentToCalendar');
    const moveIdx = add.indexOf("rpc('move_student_slot_manual'");
    const hookIdx = add.indexOf('offerPendingMarkTransfer(');
    assert(moveIdx !== -1 && hookIdx > moveIdx, 'hook runs after move_student_slot_manual');
    assert(hookIdx > add.indexOf('if (addError)'), 'only after the add succeeded');
    assert(/if \(addedSlot\)/.test(add), 'only when the add RPC actually ran');

    const offer = fnSource('offerPendingMarkTransfer');
    assert(/rpc\('get_pending_mark_transfer'/.test(offer), 'calls get_pending_mark_transfer');
    assert(/confirm\(message\)/.test(offer) && /transfer\.pendingConfirm/.test(offer), 'asks before moving');
    assert(/p_marks_only: true/.test(offer) && /p_from_chains: \[\]/.test(offer) && /p_dry_run: false/.test(offer),
        'transfer is marks-only with no source chains');
    assert(/catch \(e\)[\s\S]*showToast\(t\('admin\.attendance\.transfer\.error'\), 'error'\)/.test(offer), 'failure only toasts');
    assert(!/hide_student_versioned|move_student_slot_manual|undo_attendance_transfer/.test(offer), 'never undoes the add');
    assert(/await loadAttendanceData\(\)/.test(offer), 'reloads after moving');
}

console.log('\ni18n ru / kk / en');
const translations = (() => {
    const ctx = { window: {}, document: { addEventListener() {}, querySelectorAll() { return []; }, getElementById() { return null; } },
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }, navigator: { language: 'en' }, console };
    vm.createContext(ctx);
    vm.runInContext(`${I18N}\n;this.__translations = translations;`, ctx);
    return ctx.__translations;
})();
const KEYS = ['menu', 'title', 'targetSchedule', 'targetCoach', 'confirm', 'noSchedules', 'loading', 'marksToMove',
    'noMarks', 'overflow', 'weekdaysShort', 'success', 'undo', 'undone', 'undoError', 'error', 'pendingConfirm']
    .map(k => `admin.attendance.transfer.${k}`);
for (const key of KEYS) {
    assert(['en', 'ru', 'kk'].every(l => translations[l][key] !== undefined), `${key} in en/ru/kk`);
}
for (const key of KEYS.filter(k => !k.endsWith('weekdaysShort'))) {
    assert(['ru', 'kk'].every(l => translations[l][key] !== translations.en[key]), `${key} translated (not the English text)`);
}
assert(['en', 'ru', 'kk'].every(l => Array.isArray(translations[l]['admin.attendance.transfer.weekdaysShort']) &&
    translations[l]['admin.attendance.transfer.weekdaysShort'].length === 7), 'weekdaysShort has 7 names (Sunday first)');
assert(translations.ru['admin.attendance.transfer.menu'] === 'Перевести', 'ru menu label is "Перевести"');
assert(translations.ru['admin.attendance.transfer.undo'] === 'Отменить', 'ru undo label is "Отменить"');
for (const key of KEYS) {
    const used = ADMIN.includes(`'${key}'`) || HTML.includes(`"${key}"`);
    assert(used, `${key} is used`);
}

console.log('\nPreview rendering');
{
    const lang = 'ru';
    const t = (key, params) => {
        let v = translations[lang][key];
        if (v === undefined) v = translations.en[key];
        if (typeof v === 'string' && params) for (const [k, val] of Object.entries(params)) v = v.split(`{${k}}`).join(val);
        return v;
    };
    const ctx = { t, scheduleTypeI18nKey: (s) => ({ mon_wed: 'admin.attendance.monWed', tue_thu: 'admin.attendance.tueThu' })[s] };
    vm.createContext(ctx);
    const start = ADMIN.indexOf('const TRANSFER_STATUS_ICONS');
    const end = ADMIN.indexOf('async function submitTransferStudent(');
    vm.runInContext(`${ADMIN.slice(start, end)}\n;this.render = renderTransferPreview;`, ctx);

    const html = ctx.render({
        moved: [
            { attendance_id: 'a', status: 'present', from_date: '2026-12-07', to_date: '2026-12-01' },
            { attendance_id: 'b', status: 'absent', from_date: '2026-12-09', to_date: '2026-12-03' }
        ],
        overflow: [{ attendance_id: 'c', status: 'excused', from_date: '2026-12-30' }]
    }, 'mon_wed');
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert(text.includes('Отметок к переносу: 2'), 'count line');
    assert(text.includes('Пн 7 → Вт 1') && text.includes('Ср 9 → Чт 3'), 'PRD example: Пн 7 → Вт 1, Ср 9 → Чт 3');
    assert(html.includes('✓') && html.includes('✗'), 'status icons rendered');
    assert(text.includes('Не поместилось отметок: 1') && text.includes('Пн-Ср'), 'overflow warning names the old schedule');
    assert(/отметок нет/.test(ctx.render({ moved: [], overflow: [] }, 'mon_wed')), 'empty month message');
}

console.log('\nupsertAttendance passes time_slot_id');
(async () => {
    const upserts = [];
    const builder = {
        upsert(rows) { upserts.push(rows[0]); return this; },
        select() { return this; },
        single() { return Promise.resolve({ data: { id: 'x' }, error: null }); }
    };
    global.window = { supabaseClient: { from: () => builder } };
    const file = path.join(ROOT, 'supabase-data.js');
    delete require.cache[require.resolve(file)];
    require(file);
    const sd = global.window.supabaseData;
    const base = { studentId: 's', branchId: 'b', attendanceDate: '2026-12-01', scheduleType: 'tue_thu', status: 'present' };
    await sd.upsertAttendance({ ...base, timeSlotId: 'lsid-1' });
    await sd.upsertAttendance({ ...base });
    assert(upserts[0].time_slot_id === 'lsid-1', 'time_slot_id written when provided');
    assert(!('time_slot_id' in upserts[1]), 'time_slot_id omitted when not provided (no null overwrite)');

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
