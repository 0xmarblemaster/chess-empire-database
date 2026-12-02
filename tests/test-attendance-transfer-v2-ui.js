/**
 * PRD_ATTENDANCE_TRANSFER_V2.md P2 + P3 — Transfer modal across coaches and
 * branches, and the profile-edit hook (DOM-light).
 * Run: node tests/test-attendance-transfer-v2-ui.js
 *
 * Runs the real transfer section of admin-v2.js in a vm against fake <select>s:
 * Branch → Coach → Days → Time slot cascade, defaults, no-op guard, preview
 * header, RPC args, students refresh + undo, the profile hook, i18n keys.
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

function setup({ lang = 'ru', rpcResult = null, attendanceRows = [], confirmAnswer = true } = {}) {
    const els = {};
    for (const id of ['transferBranchSelect', 'transferCoachSelect', 'transferScheduleSelect', 'transferTimeSlotSelect']) {
        els[id] = new FakeSelect();
    }
    for (const id of ['transferStudentModal', 'transferStudentName', 'transferPreview', 'transferConfirmBtn', 'transferMarksOnlyNote']) {
        els[id] = makeEl();
    }
    const rpcCalls = [];
    const fromCalls = [];
    const toasts = [];
    const confirms = [];
    const student = { id: 'st-1', firstName: 'Aru', lastName: 'B', branchId: BR.debut.id, branch: 'Debut',
        coachId: CO.azamat.id, coach: 'Azamat Alemkhanovich', status: 'active', timeSlotAssignments: {} };
    const t = (key, params) => {
        let v = translations[lang][key];
        if (v === undefined) v = translations.en[key];
        if (v === undefined) return key;
        if (typeof v === 'string' && params) for (const [k, val] of Object.entries(params)) v = v.split(`{${k}}`).join(val);
        return v;
    };
    const queryBuilder = {
        select(cols) { fromCalls.push(['select', cols]); return this; },
        eq(c, v) { fromCalls.push(['eq', c, v]); return this; },
        gte(c, v) { fromCalls.push(['gte', c, v]); return this; },
        lt(c, v) { fromCalls.push(['lt', c, v]); return Promise.resolve({ data: attendanceRows, error: null }); }
    };
    const ctx = {
        console,
        t,
        i18n: { translateBranchName: (n) => n },
        confirm: (msg) => { confirms.push(msg); return confirmAnswer; },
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
                rpc: async (name, params) => { rpcCalls.push({ name, params }); return { data: rpcResult, error: null }; },
                from: (table) => { fromCalls.push(['from', table]); return queryBuilder; }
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
    const start = ADMIN.indexOf('// TRANSFER STUDENT (PRD_ATTENDANCE_TRANSFER.md');
    const end = ADMIN.indexOf('// Update attendance rate for a specific student row');
    vm.runInContext(`${prelude}\n${helpers}\n${ADMIN.slice(start, end)}\n;this.__ctx = () => _transferCtx;`, ctx);
    // Record the toast instead of building DOM.
    const undoToasts = [];
    ctx.showTransferUndoToast = (data, name, opts) => undoToasts.push({ data, name, opts });
    return { ctx, els, rpcCalls, fromCalls, toasts, confirms, undoToasts, student };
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
        assert(/id="transferMarksOnlyNote"[^>]*data-i18n="admin\.attendance\.transfer\.marksOnlyNote"/.test(HTML), 'marks-only note');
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
            p_to_slot_index: null, p_to_logical_slot_id: null, p_month: '2026-12-01', p_dry_run: true, p_marks_only: false
        };
        assert(Object.entries(expected).every(([k, v]) => p.params[k] === v), 'dry-run args: from/to branch, coach, schedule, month');
        assert(JSON.stringify(p.params.p_from_chains) === JSON.stringify([{ index: 0, logical: 'lsid-Debut-mon_wed-0' }]),
            'source chain from the displayed slot');
    }

    console.log('\nPreview header');
    {
        const result = {
            from: { branch_id: 'br-debut', branch_name: 'Debut', coach_id: 'co-azamat', coach_name: 'Azamat Alemkhanovich', schedule: 'mon_wed' },
            to: { branch_id: 'br-gagarin', branch_name: 'Gagarin Park', coach_id: 'co-vasily', coach_name: 'Vasily V', schedule: 'tue_thu' },
            moved: [{ attendance_id: 'a', status: 'present', from_date: '2026-12-07', to_date: '2026-12-01' }],
            overflow: [{ attendance_id: 'b', status: 'absent', from_date: '2026-12-30' }],
            moved_count: 1, overflow_count: 1
        };
        const { ctx } = setup();
        assert(ctx.formatTransferHeader(result) === 'Debut · Azamat → Gagarin Park · Vasily, Пн-Ср → Вт-Чт',
            'PRD header: "Debut · Azamat → Gagarin Park · Vasily, Пн-Ср → Вт-Чт"');
        const html = ctx.renderTransferPreview(result, 'mon_wed');
        const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        assert(text.includes('Gagarin Park · Vasily') && text.includes('Пн 7 → Вт 1') && text.includes('Не поместилось отметок: 1'),
            'header + per-mark list + overflow warning');
        const evil = { ...result, to: { ...result.to, branch_name: '<img onerror=x>' } };
        assert(!ctx.renderTransferPreview(evil, 'mon_wed').includes('<img'), 'header is HTML-escaped');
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
        assert(/if \(!ctx\.marksOnly\) \{[\s\S]*studentsInSlot\.length >= maxCapacity/.test(submit) &&
            /s\.branchId === branch\.id/.test(submit), 'capacity check against the target branch');
    }

    console.log('\nUndo error: placement changed since');
    {
        const toast = fnSource('showTransferUndoToast');
        assert(/changed again/.test(toast) && /undoPlacementChanged/.test(toast), 'clear message when undo is refused');
        assert(/t\('admin\.attendance\.transfer\.openTarget'\)/.test(toast), 'Open table button');
    }

    console.log('\nP3 — profile hook');
    {
        const rows = [{ schedule_type: 'mon_wed' }, { schedule_type: 'mon_wed' }, { schedule_type: 'mon_wed' }, { schedule_type: 'tue_thu' }];
        const { ctx, els, rpcCalls, fromCalls, confirms } = setup({ attendanceRows: rows, rpcResult: { moved: [], overflow: [] } });
        // Profile already saved: the student is now Vasily @ Gagarin Park.
        ctx.window.students[0].coachId = 'co-vasily';
        ctx.window.students[0].branchId = 'br-gagarin';
        await ctx.offerProfileMarkTransfer('st-1', 'Aru B',
            { branchId: 'br-debut', coachId: 'co-azamat' }, { branchId: 'br-gagarin', coachId: 'co-vasily' });
        await flush();
        assert(fromCalls.some(c => c[0] === 'from' && c[1] === 'attendance') &&
            fromCalls.some(c => c[0] === 'eq' && c[1] === 'branch_id' && c[2] === 'br-debut') &&
            fromCalls.some(c => c[0] === 'gte' && c[1] === 'attendance_date' && /^\d{4}-\d{2}-01$/.test(c[2])),
            'counts this month\'s marks in the old branch');
        assert(confirms.length === 1 && confirms[0].includes('Перенести 3 отметок'), '"Перенести N отметок?" with the largest group');
        const c = ctx.__ctx();
        assert(c && c.marksOnly && c.fromBranchObj.id === 'br-debut' && c.fromSchedule === 'mon_wed' &&
            c.fromChains.length === 0, 'modal opens on the marks-only path from the old placement');
        assert(els.transferBranchSelect.value === 'br-gagarin' && els.transferCoachSelect.value === 'co-vasily',
            'pre-filled with the new branch and coach');
        assert(els.transferMarksOnlyNote.style.display === '', 'marks-only note visible');
        const p = rpcCalls[rpcCalls.length - 1];
        assert(p && p.name === 'transfer_student_v2' && p.params.p_marks_only === true && p.params.p_from_branch_id === 'br-debut' &&
            p.params.p_to_branch_id === 'br-gagarin', 'preview is a marks-only v2 dry run');
    }
    {
        const { ctx, fromCalls, confirms } = setup({ attendanceRows: [{ schedule_type: 'mon_wed' }], confirmAnswer: false });
        await ctx.offerProfileMarkTransfer('st-1', 'Aru B',
            { branchId: 'br-debut', coachId: 'co-azamat' }, { branchId: 'br-debut', coachId: 'co-azamat' });
        assert(fromCalls.length === 0 && confirms.length === 0, 'no coach/branch change → nothing asked');
        await ctx.offerProfileMarkTransfer('st-1', 'Aru B',
            { branchId: 'br-debut', coachId: 'co-azamat' }, { branchId: 'br-debut', coachId: 'co-chingis' });
        assert(confirms.length === 1 && ctx.__ctx() === null, 'declining keeps today\'s behaviour (no modal)');
    }
    {
        const { ctx, confirms } = setup({ attendanceRows: [] });
        await ctx.offerProfileMarkTransfer('st-1', 'Aru B',
            { branchId: 'br-debut', coachId: 'co-azamat' }, { branchId: 'br-gagarin', coachId: 'co-vasily' });
        assert(confirms.length === 0, 'no marks this month → nothing asked');
        assert(ctx.almatyMonthStart(new Date('2026-11-30T19:30:00Z')) === '2026-12-01', 'month is the Almaty month (UTC+5)');
    }
    {
        const save = fnSource('submitEditStudent');
        const updateIdx = save.indexOf('await updateStudent(studentId, studentData)');
        const beforeIdx = save.indexOf('const before = { branchId: student.branchId, coachId: student.coachId }');
        const hookIdx = save.indexOf('await offerProfileMarkTransfer(');
        assert(beforeIdx !== -1 && beforeIdx < updateIdx, 'old placement captured before the save');
        assert(hookIdx > updateIdx && hookIdx > save.indexOf('if (result.success)') &&
            hookIdx < save.indexOf('showToast(result.error'), 'hook runs after a successful save only');
    }

    console.log('\nDelete + re-add hook uses v2 across branches');
    {
        const offer = fnSource('offerPendingMarkTransfer');
        assert(/rpc\('transfer_student_v2'/.test(offer) && /p_from_branch_id: fromBranchId/.test(offer) &&
            /p\.branch_id \|\| branchId/.test(offer), 'marks-only v2 from the pending branch');
    }

    console.log('\ni18n ru / kk / en');
    const KEYS = ['targetBranch', 'nothingToChange', 'openTarget', 'undoPlacementChanged', 'marksOnlyNote', 'profileConfirm']
        .map(k => `admin.attendance.transfer.${k}`);
    for (const key of KEYS) {
        assert(['en', 'ru', 'kk'].every(l => typeof translations[l][key] === 'string' && translations[l][key]), `${key} in en/ru/kk`);
        assert(ADMIN.includes(`'${key}'`) || HTML.includes(`"${key}"`), `${key} is used`);
    }
    for (const key of KEYS.filter(k => !k.endsWith('targetBranch'))) {
        assert(['ru', 'kk'].every(l => translations[l][key] !== translations.en[key]), `${key} translated`);
    }
    assert(translations.ru['admin.attendance.transfer.targetSchedule'] === 'Дни', 'ru "Days" label');
    assert(/Перенести \{count\} отметок\?/.test(translations.ru['admin.attendance.transfer.profileConfirm']), 'ru "Перенести N отметок?"');

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
