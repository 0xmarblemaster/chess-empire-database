#!/usr/bin/env node
/**
 * READ-ONLY audit: does the student card agree with the attendance table?
 *
 * The attendance table (admin-v2.js loadTimeSlotsCache + getTimeSlotsForBranch)
 * falls back to hard-coded slot lists when a (branch, coach, schedule) bucket
 * has no time_slots rows. The student card / students list (supabase-data.js
 * resolveStudentScheduleSlots + filterExcludedSlots + mapStudentScheduleTimes)
 * only reads time_slots. When they disagree a student shows in a group in
 * attendance but "Не назначено" on the card (2026-11-30: Temirlan Akimguzhin,
 * Almaty-1 / Emir / Sat-Sun — fixed by migration 110).
 *
 * For every active student's visible slot in the month this replays both
 * screens and reports:
 *   - MISMATCH      card time !== attendance time
 *   - FALLBACK      the attendance side came from a hard-coded list (a bucket
 *                   with no time_slots rows) — the root-cause condition, flagged
 *                   even when the times happen to agree.
 *
 * The card side and the fallback lists are loaded from the real app sources;
 * only the attendance bucket build mirrors loadTimeSlotsCache.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/audit-schedule-card-sync.js [--month 2026-11] [--json out.json]
 * Exits 1 when any MISMATCH or FALLBACK is found. Run after every deploy that
 * touches attendance/schedule code or time_slots data.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function extractFunction(src, name) {
    const start = src.search(new RegExp(`(async )?function ${name}\\(`));
    if (start === -1) throw new Error(`function ${name} not found`);
    const open = src.indexOf('{', src.indexOf(')', start));
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`unbalanced braces in ${name}`);
}

// Real resolvers from the app sources, evaluated in a sandbox.
function loadResolvers(root = ROOT) {
    const dataSrc = fs.readFileSync(path.join(root, 'supabase-data.js'), 'utf8');
    const adminSrc = fs.readFileSync(path.join(root, 'admin-v2.js'), 'utf8');
    const consts = [...adminSrc.matchAll(/^const ATTENDANCE_TIME_SLOTS_\w+ = \[[\s\S]*?^\];/gm)].map(m => m[0]);
    if (!consts.length) throw new Error('ATTENDANCE_TIME_SLOTS_* lists not found in admin-v2.js');
    const src = [
        'var TIME_SLOTS_CACHE = null;',
        ...consts,
        ...['resolveStudentScheduleSlots', 'filterExcludedSlots', 'mapStudentScheduleTimes'].map(n => extractFunction(dataSrc, n)),
        extractFunction(adminSrc, 'getTimeSlotsForBranch'),
        'this.lib = { resolveStudentScheduleSlots, filterExcludedSlots, mapStudentScheduleTimes, getTimeSlotsForBranch };'
    ].join('\n\n');
    const ctx = vm.createContext({ window: { branches: [] } });
    vm.runInContext(src, ctx);
    return ctx.lib;
}

const fmt = t => { const [h, m] = String(t).split(':'); return `${parseInt(h, 10)}:${m}`; };
const minutes = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t); return m ? +m[1] * 60 + +m[2] : 1e9; };

/**
 * Pure comparison. Inputs are raw table rows already limited to the month:
 * assignments and timeSlots with effective_from <= month end, ordered
 * effective_from DESC, updated_at DESC (as the app queries them).
 */
function compareScheduleViews({ students, branches, coaches, assignments, timeSlots, exclusions }, lib) {
    const B = new Map(branches.map(b => [b.id, b]));
    const C = new Map(coaches.map(c => [c.id, `${c.first_name || ''} ${c.last_name || ''}`.trim()]));
    const ordered = [...timeSlots].sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));

    // Attendance buckets — mirrors loadTimeSlotsCache: latest version per
    // (branch, coach, schedule, slot_index), tombstones dropped, sorted by start.
    const seen = new Set();
    const buckets = new Map();
    for (const r of ordered) {
        const k = `${r.branch_id}|${r.coach_id}|${r.schedule_type}|${r.slot_index}`;
        if (seen.has(k)) continue;
        seen.add(k);
        if (r.deleted_at) continue;
        const bk = `${r.branch_id}|${r.coach_id}|${r.schedule_type}`;
        if (!buckets.has(bk)) buckets.set(bk, []);
        buckets.get(bk).push({ time: `${fmt(r.start_time)}-${fmt(r.end_time)}`, slotIndex: r.slot_index, logicalSlotId: r.logical_slot_id });
    }
    for (const v of buckets.values()) v.sort((a, b) => (minutes(a.time) - minutes(b.time)) || (a.slotIndex - b.slotIndex));
    const logicalCoach = new Map();
    for (const r of ordered) if (r.logical_slot_id && !logicalCoach.has(r.logical_slot_id)) logicalCoach.set(r.logical_slot_id, r.coach_id);

    const rowsBy = new Map();
    for (const a of assignments) {
        if (!rowsBy.has(a.student_id)) rowsBy.set(a.student_id, []);
        rowsBy.get(a.student_id).push(a);
    }

    const results = [];
    for (const st of students) {
        const slots = lib.filterExcludedSlots(lib.resolveStudentScheduleSlots(rowsBy.get(st.id) || []), exclusions);
        for (const slot of slots) {
            const br = B.get(slot.branchId);
            if (br && br.is_online) continue;
            const cardRow = lib.mapStudentScheduleTimes([slot], timeSlots, st.coach_id || null)[0];
            const card = cardRow ? `${fmt(cardRow.startTime)}-${fmt(cardRow.endTime)}` : null;

            const viewCoach = (slot.logicalSlotId && logicalCoach.get(slot.logicalSlotId)) || st.coach_id;
            const bucket = buckets.get(`${slot.branchId}|${viewCoach}|${slot.scheduleType}`);
            let att;
            let fallback = false;
            if (bucket && bucket.length) {
                // logical id → its slot; legacy row → slot_index; a miss falls
                // back to the raw index as a render position (admin-v2.js).
                let pos = slot.logicalSlotId
                    ? bucket.findIndex(x => x.logicalSlotId === slot.logicalSlotId)
                    : bucket.findIndex(x => x.slotIndex === slot.timeSlotIndex);
                if (pos < 0) pos = slot.timeSlotIndex;
                att = bucket[pos] ? bucket[pos].time : null;
            } else {
                fallback = true;
                att = lib.getTimeSlotsForBranch(br ? br.name : null, slot.scheduleType, C.get(viewCoach) || null)[slot.timeSlotIndex] || null;
            }
            results.push({
                studentId: st.id,
                student: `${st.first_name || ''} ${st.last_name || ''}`.trim(),
                branch: br ? br.name : slot.branchId,
                coach: C.get(viewCoach) || '(none)',
                scheduleType: slot.scheduleType,
                timeSlotIndex: slot.timeSlotIndex,
                attendance: att,
                card,
                fallback,
                ok: att === card && !fallback
            });
        }
    }
    return results;
}

async function fetchAll(baseUrl, key, pathAndQuery) {
    const out = [];
    for (let off = 0; ; off += 1000) {
        const r = await fetch(`${baseUrl}/rest/v1/${pathAndQuery}`, {
            headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${off}-${off + 999}` }
        });
        if (!r.ok) throw new Error(`${pathAndQuery}: ${r.status} ${await r.text()}`);
        const d = await r.json();
        out.push(...d);
        if (d.length < 1000) return out;
    }
}

async function main() {
    const arg = name => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
    const url = (process.env.SUPABASE_URL || 'https://papgcizhfkngubwofjuo.supabase.co').replace(/\/$/, '');
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (!key) { console.error('SUPABASE_SERVICE_KEY is required (read-only use).'); process.exit(2); }
    const now = new Date();
    const month = arg('--month') || `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const [y, m] = month.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

    const [students, branches, coaches, assignments, timeSlots, exclusions] = await Promise.all([
        fetchAll(url, key, 'students?select=id,first_name,last_name,coach_id&status=eq.active&order=id'),
        fetchAll(url, key, 'branches?select=id,name,is_online&order=id'),
        fetchAll(url, key, 'coaches?select=id,first_name,last_name&order=id'),
        fetchAll(url, key, `student_time_slot_assignments?select=student_id,branch_id,schedule_type,time_slot_index,effective_from,hidden,logical_slot_id,updated_at&effective_from=lte.${monthEnd}&order=effective_from.desc,updated_at.desc,id.asc`),
        fetchAll(url, key, `time_slots?select=branch_id,coach_id,schedule_type,slot_index,start_time,end_time,effective_from,deleted_at,logical_slot_id&effective_from=lte.${monthEnd}&order=effective_from.desc,id.asc`),
        fetchAll(url, key, 'student_slot_exclusions?select=student_id,branch_id,schedule_type,logical_slot_id,time_slot_index&active=eq.true&order=id')
    ]);

    const results = compareScheduleViews({ students, branches, coaches, assignments, timeSlots, exclusions }, loadResolvers());
    const bad = results.filter(r => !r.ok);
    if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(results, null, 1));

    console.log(`Schedule card/attendance audit for ${month}: ${students.length} active students, ${results.length} visible slots, ${results.length - bad.length} OK, ${bad.length} flagged`);
    for (const r of bad) {
        const why = r.fallback ? 'FALLBACK' : 'MISMATCH';
        console.log(`  ${why}  ${r.branch} / ${r.coach} / ${r.scheduleType} #${r.timeSlotIndex}  ${r.student}  attendance=${r.attendance} card=${r.card || 'Не назначено'}`);
    }
    process.exit(bad.length ? 1 : 0);
}

if (require.main === module) main().catch(e => { console.error('ERR', e.message); process.exit(2); });

module.exports = { loadResolvers, compareScheduleViews, extractFunction };
