/**
 * PRD_ATTENDANCE_TRANSFER_V2.md P2 + PRD_TRANSFER_DISPLAY_ONLY.md — Transfer
 * modal across coaches and branches; no mark-move offers (DOM-light).
 * Run: node tests/test-attendance-transfer-v2-ui.js
 *
 * Runs the real transfer section of admin-v2.js in a vm against fake <select>s:
 * Branch → Coach → Days → Time slot cascade, defaults, no-op guard, preview
 * header + marks-stay line, RPC args, students refresh + undo, profile save
 * without a mark-move prompt, i18n keys.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ADMIN = fs.readFileSync(path.join(ROOT, 'admin-v2.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'admin-v2.html'), 'utf8');
const I18N = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
const { TRANSFER_SCHEDULE_WEEKDAYS } = require(path.join(ROOT, 'attendance-transfer.js'));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (cond) { passed++; console.log(`  ✓ ${msg}`); }
    else { failed++; console.error(`  ✗ FAIL: ${msg}`); }
}

function fnSource(name) {
    const m = ADMIN.match(new RegExp(`\\n(?:async )?function ${name}\\(`));
    if (!m) return '';
    const rest = ADMIN.slice(m.index + 1);
    const next = rest.slice(1).search(/\n(?:async function|function|let|const|\/\/ =+)\s/);
    return next === -1 ? rest : rest.slice(0, next + 1);
}

const translations = (() => {
    const ctx = { window: {}, document: { addEventListener() {}, querySelectorAll() { return []; }, getElementById() { return null; } },
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }, navigator: { language: 'en' }, console };
    vm.createContext(ctx);
    vm.runInContext(`${I18N}\n;this.__translations = translations;`, ctx);
    return ctx.__translations;
})();

// ---------------------------------------------------------------------------
// Fake DOM: <select>s keep their option values; everything else is a bag.
// ---------------------------------------------------------------------------
class FakeSelect {
    constructor() { this.options = []; this._value = null; this.disabled = false; }
    set innerHTML(html) {
        this.options = [...String(html).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map(m => ({ value: m[1], text: m[2].trim() }));
        this._value = null;
    }
    get innerHTML() { return this.options.map(o => o.value).join(','); }
    get value() {
        if (this._value !== null) return this._value;
        return this.options.length ? this.options[0].value : '';
    }
    set value(v) { if (this.options.some(o => o.value === String(v))) this._value = String(v); }
    get values() { return this.options.map(o => o.value); }
}

function makeEl() {
    return { innerHTML: '', textContent: '', disabled: false, style: {}, classList: { add() {}, remove() {} } };
}

const BR = {
    debut: { id: 'br-debut', name: 'Debut' },
    gagarin: { id: 'br-gagarin', name: 'Gagarin Park' },
    online: { id: 'br-online', name: 'Online', is_online: true }
};
const CO = {
    azamat: { id: 'co-azamat', firstName: 'Azamat', lastName: 'Alemkhanovich', branchIds: ['br-debut'] },
    chingis: { id: 'co-chingis', firstName: 'Chingis', lastName: 'K', branchIds: ['br-debut'] },
    vasily: { id: 'co-vasily', firstName: 'Vasily', lastName: 'V', branchIds: ['br-gagarin'] }
};

function setup({ lang = 'ru', rpcResult = null } = {}) {
    const els = {};
    for (const id of ['transferBranchSelect', 'transferCoachSelect', 'transferScheduleSelect', 'transferTimeSlotSelect']) {
        els[id] = new FakeSelect();
    }
    for (const id of ['transferStudentModal', 'transferStudentName', 'transferPreview', 'transferConfirmBtn']) {
        els[id] = makeEl();
    }
    const rpcCalls = [];
    const toasts = [];
    const student = { id: 'st-1', firstName: 'Aru', lastName: 'B', branchId: BR.debut.id, branch: 'Debut',
        coachId: CO.azamat.id, coach: 'Azamat Alemkhanovich', status: 'active', timeSlotAssignments: {} };
    const t = (key, params) => {
        let v = translations[lang][key];
        if (v === undefined) v = translations.en[key];
        if (v === undefined) return key;
        if (typeof v === 'string' && params) for (const [k, val] of Object.entries(params)) v = v.split(`{{${k}}}`).join(val);
        return v;
    };
    const ctx = {
        console,
        t,
        i18n: { translateBranchName: (n) => n },
        showToast: (msg, type) => toasts.push({ msg, type }),
        loadAttendanceData: async () => {},
        lucide: undefined,
        document: { getElementById: (id) => els[id] || null },
        window: {
            branches: Object.values(BR),
            coaches: Object.values(CO),
            students: [student],
            attendanceTransfer: { TRANSFER_SCHEDULE_WEEKDAYS },
            supabaseClient: {
                rpc: async (name, params) => { rpcCalls.push({ name, params }); return { data: rpcResult, error: null }; }
            }
        },
        getTimeSlotsForBranch: (branch, schedule) => ['16:00', '17:30'],
        getSlotIndexForPosition: (b, s, c, pos) => pos,
        getLogicalSlotIdForPosition: (b, s, c, pos) => `lsid-${b}-${s}-${pos}`
    };
    vm.createContext(ctx);
    const prelude = `
        var attendanceCurrentBranch = 'Debut', attendanceCurrentSchedule = 'mon_wed';
        var attendanceCurrentCoach = 'co-azamat', attendanceCurrentCoachName = 'Azamat Alemkhanovich';
        var attendanceCurrentYear = 2026, attendanceCurrentMonth = 11, attendanceRoleInfo = null;
        var _assignmentChainsBySlot = {};
        var HALYK_COACH_ALEKSANDR_ID = 'zz-a', HALYK_COACH_ANDREI_ID = 'zz-b', DEBUT_COACH_AZAMAT_ID = 'co-azamat';
        var MAX_TIME_SLOT_CAPACITY = 12, DEBUT_MAX_TIME_SLOT_CAPACITY = 8, VASILY_MAX_TIME_SLOT_CAPACITY = 6;
        function isHalykBranch(n) { return /halyk/i.test(n || ''); }
        function isVasilyCoach(n) { return /vasily/i.test(n || ''); }
    `;
    const helpers = ['escapeHtml', 'scheduleTypeI18nKey', 'getHalykScheduleTypesForCoach',
        'getDebutScheduleTypesForCoach', 'scheduleOptionsHtml'].map(fnSource).join('\n');
    const start = ADMIN.indexOf('// TRANSFER STUDENT (');
    const end = ADMIN.indexOf('// Update attendance rate for a specific student row');
    vm.runInContext(`${prelude}\n${helpers}\n${ADMIN.slice(start, end)}\n;this.__ctx = () => _transferCtx;`, ctx);
    // Record the toast instead of building DOM.
    const undoToasts = [];
    ctx.showTransferUndoToast = (data, name, opts) => undoToasts.push({ data, name, opts });
    return { ctx, els, rpcCalls, toasts, undoToasts, student };
}

const flush = () => new Promise(r => setImmediate(r));

(async () => {
    console.log('\nModal markup: Branch → Coach → Days → Time slot');
    {
        const order = ['transferBranchSelect', 'transferCoachSelect', 'transferScheduleSelect', 'transferTimeSlotSelect']
            .map(id => HTML.indexOf(`id="${id}"`));
        assert(order.every(i => i > 0) && order.every((v, i) => i === 0 || v > order[i - 1]), 'selects in cascade order');
        assert(/id="transferBranchSelect"[^>]*onchange="onTransferBranchChange\(\)"/.test(HTML), 'branch change repopulates coaches');
        assert(/id="transferTimeSlotSelect"[^>]*onchange="refreshTransferPreview\(\)"/.test(HTML), 'slot change refreshes the preview');
        assert(!/transferMarksOnlyNote|marksOnlyNote/.test(HTML + ADMIN), 'marks-only note removed');
        assert(!/coachSelect\.disabled = true/.test(ADMIN), 'P0 coach lock removed');
    }

    console.log('\nDefaults = the student\'s current placement');
    {
        const { ctx, els, rpcCalls } = setup();
        ctx.openTransferStudentModal('st-1', 'Aru B', 0);
        await flush();
        assert(els.transferBranchSelect.values.join() === 'br-debut,br-gagarin', 'branches the user may manage (online excluded)');
        assert(els.transferBranchSelect.value === 'br-debut', 'branch defaults to the student\'s');
        assert(els.transferCoachSelect.values.join() === 'co-azamat,co-chingis', 'coaches of the branch');
        assert(els.transferCoachSelect.value === 'co-azamat', 'coach defaults to the student\'s');
        assert(els.transferScheduleSelect.values.join() === 'mon_wed,tue_thu,sat_sun', 'days from getAddStudentScheduleTypes (current included)');
        assert(els.transferScheduleSelect.value === 'mon_wed', 'days default to the current schedule');
        assert(els.transferTimeSlotSelect.value === '0', 'slot defaults to the current slot');
        assert(els.transferPreview.textContent === translations.ru['admin.attendance.transfer.nothingToChange'] &&
            els.transferConfirmBtn.disabled === true && rpcCalls.length === 0, 'unchanged selection: hint, confirm disabled, no RPC');

        console.log('\nCascade');
        els.transferCoachSelect.value = 'co-chingis';
        ctx.onTransferCoachChange();
        await flush();
        assert(els.transferScheduleSelect.value === 'mon_wed', 'same days kept for another coach');
        assert(els.transferTimeSlotSelect.value === '', 'slot reset for another coach');
        assert(els.transferConfirmBtn.disabled === false && rpcCalls.length === 1, 'other coach → dry run');

        els.transferBranchSelect.value = 'br-gagarin';
        ctx.onTransferBranchChange();
        await flush();
        assert(els.transferCoachSelect.values.join() === 'co-vasily' && els.transferCoachSelect.value === 'co-vasily',
            'branch change repopulates coaches');
        const p = rpcCalls[rpcCalls.length - 1];
        assert(p.name === 'transfer_student_v2', 'preview calls transfer_student_v2');
        const expected = {
            p_student_id: 'st-1', p_from_branch_id: 'br-debut', p_from_schedule: 'mon_wed',
            p_to_branch_id: 'br-gagarin', p_to_coach_id: 'co-vasily', p_to_schedule: 'mon_wed',
            p_to_slot_index: null, p_to_logical_slot_id: null, p_month: '2026-12-01', p_dry_run: true
        };
        assert(Object.entries(expected).every(([k, v]) => p.params[k] === v), 'dry-run args: from/to branch, coach, schedule, month');
        assert(!('p_marks_only' in p.params), 'p_marks_only not sent (defaults to FALSE, a no-op since 114)');
        assert(JSON.stringify(p.params.p_from_chains) === JSON.stringify([{ index: 0, logical: 'lsid-Debut-mon_wed-0' }]),
            'source chain from the displayed slot');
    }

    console.log('\nPreview header + marks stay');
    {
        const result = {
            from: { branch_id: 'br-debut', branch_name: 'Debut', coach_id: 'co-azamat', coach_name: 'Azamat Alemkhanovich', schedule: 'mon_wed' },
            to: { branch_id: 'br-gagarin', branch_name: 'Gagarin Park', coach_id: 'co-vasily', coach_name: 'Vasily V', schedule: 'tue_thu' },
            moved: [], overflow: [], moved_count: 0, overflow_count: 0, marks_stay: 2
        };
        const { ctx } = setup();
        assert(ctx.formatTransferHeader(result) === 'Debut · Azamat → Gagarin Park · Vasily, Пн-Ср → Вт-Чт',
            'PRD header: "Debut · Azamat → Gagarin Park · Vasily, Пн-Ср → Вт-Чт"');
        const html = ctx.renderTransferPreview(result);
        const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        assert(text.includes('Gagarin Park · Vasily') &&
            text.includes('Отметки (2) останутся у прежнего тренера и будут видны в новой таблице только для просмотра.'),
            'header + one marks-stay line');
        assert(!/Пн 7|поместилось|переносу/.test(text), 'no per-mark move list or overflow warning');
        const evil = { ...result, to: { ...result.to, branch_name: '<img onerror=x>' } };
        assert(!ctx.renderTransferPreview(evil).includes('<img'), 'header is HTML-escaped');
        assert(ctx.formatTransferHeader({ moved: [] }) === '', 'no header without from/to');
    }

    console.log('\nSubmit: RPC, students refresh, undo, open target');
    {
        const { ctx, els, rpcCalls, undoToasts, student } = setup({ rpcResult: { transfer_id: 'tr-1', moved_count: 2 } });
        ctx.openTransferStudentModal('st-1', 'Aru B', 0);
        els.transferBranchSelect.value = 'br-gagarin';
        ctx.onTransferBranchChange();
        els.transferScheduleSelect.value = 'tue_thu';
        ctx.onTransferScheduleChange();
        els.transferTimeSlotSelect.value = '1';
        await ctx.submitTransferStudent();
        const live = rpcCalls.find(c => c.params.p_dry_run === false);
        assert(live && live.name === 'transfer_student_v2' && live.params.p_to_slot_index === 1 &&
            live.params.p_to_logical_slot_id === 'lsid-Gagarin Park-tue_thu-1' && live.params.p_to_schedule === 'tue_thu',
            'live transfer_student_v2 with the target slot');
        assert(student.coachId === 'co-vasily' && student.branchId === 'br-gagarin' && student.branch === 'Gagarin Park' &&
            student.coach === 'Vasily V', 'window.students entry refreshed (coach/branch)');
        assert(undoToasts.length === 1 && undoToasts[0].data.transfer_id === 'tr-1', 'toast with Undo');
        assert(typeof undoToasts[0].opts.openTarget === 'function', 'offers to open the target table');
        undoToasts[0].opts.onUndone();
        assert(student.coachId === 'co-azamat' && student.branchId === 'br-debut', 'undo restores the students entry');

        const open = fnSource('openTransferTargetTable');
        assert(/attendanceCurrentBranch = branchName/.test(open) && /attendanceCurrentCoach = coachId/.test(open) &&
            /attendanceCurrentSchedule = schedule/.test(open) && /await loadAttendanceData\(\)/.test(open), 'open target switches the table');
    }

    console.log('\nSubmit guards');
    {
        const { ctx, els, rpcCalls, toasts } = setup();
        ctx.openTransferStudentModal('st-1', 'Aru B', 0);
        await ctx.submitTransferStudent();
        assert(!rpcCalls.some(c => c.params.p_dry_run === false) &&
            toasts.some(x => x.msg === translations.ru['admin.attendance.transfer.nothingToChange']), 'no-op never reaches the RPC');
        els.transferCoachSelect.value = 'co-chingis';
        ctx.onTransferCoachChange();
        await ctx.submitTransferStudent();
        assert(!rpcCalls.some(c => c.params.p_dry_run === false), 'full transfer requires a slot');
        const submit = fnSource('submitTransferStudent');
        assert(/studentsInSlot\.length >= maxCapacity/.test(submit) && !/marksOnly/.test(submit) &&
            /s\.branchId === branch\.id/.test(submit), 'capacity check against the target branch, always');
    }

    console.log('\nUndo error: placement changed since');
    {
        const toast = fnSource('showTransferUndoToast');
        assert(/changed again/.test(toast) && /undoPlacementChanged/.test(toast), 'clear message when undo is refused');
        assert(/t\('admin\.attendance\.transfer\.openTarget'\)/.test(toast), 'Open table button');
    }

    console.log('\nProfile save: no mark-move prompt');
    {
        const save = fnSource('submitEditStudent');
        assert(save.includes('await updateStudent(studentId, studentData)'), 'profile save still updates the student');
        assert(!/offerProfileMarkTransfer|confirm\(/.test(save), 'no "move marks?" prompt after the save');
        assert(!/offerProfileMarkTransfer|almatyMonthStart|marksOnly/.test(ADMIN), 'profile-hook / marks-only code removed');
        const { ctx } = setup();
        assert(ctx.openTransferStudentModal.length === 3, 'modal opens only from the row menu (no prefill)');
    }

    console.log('\nDelete + re-add: no mark-move offer');
    {
        assert(!/offerPendingMarkTransfer|get_pending_mark_transfer/.test(ADMIN), 'pending offer removed');
        assert(!/p_marks_only/.test(ADMIN), 'no marks-only call anywhere');
    }

    console.log('\ni18n ru / kk / en');
    const KEYS = ['targetBranch', 'nothingToChange', 'openTarget', 'undoPlacementChanged', 'marksStay']
        .map(k => `admin.attendance.transfer.${k}`);
    for (const key of KEYS) {
        assert(['en', 'ru', 'kk'].every(l => typeof translations[l][key] === 'string' && translations[l][key]), `${key} in en/ru/kk`);
        assert(ADMIN.includes(`'${key}'`) || HTML.includes(`"${key}"`), `${key} is used`);
    }
    for (const key of KEYS.filter(k => !k.endsWith('targetBranch'))) {
        assert(['ru', 'kk'].every(l => translations[l][key] !== translations.en[key]), `${key} translated`);
    }
    assert(translations.ru['admin.attendance.transfer.targetSchedule'] === 'Дни', 'ru "Days" label');
    assert(translations.ru['admin.attendance.transfer.marksStay'] ===
        'Отметки ({{count}}) останутся у прежнего тренера и будут видны в новой таблице только для просмотра.', 'ru marksStay = PRD text');
    for (const k of ['marksOnlyNote', 'profileConfirm']) {
        assert(['en', 'ru', 'kk'].every(l => translations[l][`admin.attendance.transfer.${k}`] === undefined), `${k} removed`);
    }

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
