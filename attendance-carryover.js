/**
 * Attendance carry-over (display only) — see PRD_ATTENDANCE_CARRYOVER.md.
 *
 * A student who moved to another branch/schedule shows, in the NEW table, the
 * marks saved in the OLD table for the last month he had marks there. Pure
 * functions only: nothing here (or in its callers) writes attendance rows.
 *
 * Browser: exposes window.AttendanceCarryover. Node: module.exports.
 */
(function (root) {
    'use strict';

    // Same table as getScheduleDaysOfWeek in admin-v2.js (Sunday = 0).
    function getScheduleDaysOfWeek(scheduleType) {
        switch (scheduleType) {
            case 'mon_wed': return [1, 3];
            case 'mon_wed_fri': return [1, 3, 5];
            case 'tue_thu': return [2, 4];
            case 'wed_fri': return [3, 5];
            case 'sat_sun': return [0, 6];
            case 'mon_fri': return [1, 2, 3, 4, 5];
            default: return [];
        }
    }

    const DAY_MS = 86400000;
    const toTime = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    const toIso = time => new Date(time).toISOString().slice(0, 10);
    const monthKey = (year, month) => `${year}-${String(month).padStart(2, '0')}`;
    // Position in a Monday-start week: Mon = 0 … Sun = 6.
    const weekPos = dow => (dow + 6) % 7;

    // Lesson dates of `scheduleType` in month (1-12), ascending ISO strings.
    function lessonDatesInMonth(scheduleType, year, month) {
        const days = getScheduleDaysOfWeek(scheduleType);
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const out = [];
        for (let d = 1; d <= last; d++) {
            const time = Date.UTC(year, month - 1, d);
            if (days.includes(new Date(time).getUTCDay())) out.push(toIso(time));
        }
        return out;
    }

    /**
     * Map source lesson dates (ascending) onto target lesson dates of month M.
     * `taken` (Set of ISO dates) holds own marks; mapped dates are added to it.
     * Returns one target date per source date, or null when it was dropped.
     */
    function mapDates({ sourceDates, sourceSchedule, targetSchedule, year, month, taken = new Set() }) {
        const targets = lessonDatesInMonth(targetSchedule, year, month);
        const sourceOrder = getScheduleDaysOfWeek(sourceSchedule).map(weekPos).sort((a, b) => a - b);
        const targetOrder = getScheduleDaysOfWeek(targetSchedule).map(weekPos).sort((a, b) => a - b);

        return sourceDates.map(src => {
            const srcTime = toTime(src);
            let candidate = null;
            if (sourceSchedule === targetSchedule) {
                candidate = src;
            } else {
                const pos = weekPos(new Date(srcTime).getUTCDay());
                const k = sourceOrder.indexOf(pos);
                if (k !== -1 && k < targetOrder.length) {
                    candidate = toIso(srcTime + (targetOrder[k] - pos) * DAY_MS);
                }
            }
            let chosen = candidate && targets.includes(candidate) && !taken.has(candidate) ? candidate : null;
            if (!chosen) {
                const anchor = candidate ? toTime(candidate) : srcTime;
                let best = Infinity;
                for (const date of targets) {
                    if (taken.has(date)) continue;
                    const dist = Math.abs(toTime(date) - anchor);
                    if (dist < best) { best = dist; chosen = date; } // ascending → tie keeps earlier
                }
            }
            if (chosen) taken.add(chosen);
            return chosen;
        });
    }

    /**
     * Marks to DISPLAY in table T = (branchId, scheduleType) for month M (1-12).
     * `marks` holds every mark of the listed (current) students dated >= the
     * first of M, across all branches/schedules, in updated_at order.
     * Returns { studentId: [{ date, status, sourceDate, sourceBranchId, sourceSchedule }] }.
     */
    function computeCarriedMarks({ branchId, scheduleType, year, month, students = [], marks = [], hides = [] }) {
        const M = monthKey(year, month);
        const monthStart = `${M}-01`;
        const result = {};

        for (const { id } of students) {
            const own = [];
            const foreign = new Map(); // 'branch|schedule' → Map(date → mark)
            for (const m of marks) {
                if (m.student_id !== id || !m.attendance_date || m.attendance_date < monthStart) continue;
                if (m.branch_id === branchId && m.schedule_type === scheduleType) {
                    own.push(m.attendance_date);
                    continue;
                }
                const key = `${m.branch_id}|${m.schedule_type}`;
                if (!foreign.has(key)) foreign.set(key, new Map());
                foreign.get(key).set(m.attendance_date, m); // later row wins per date
            }

            const taken = new Set(own.filter(d => d.startsWith(M)));
            const carried = [];
            for (const byDate of foreign.values()) {
                const sample = byDate.values().next().value;
                const b = sample.branch_id;
                const s = sample.schedule_type;
                const lastF = [...byDate.keys()].sort().pop();
                if (!lastF.startsWith(M)) continue;

                const departed = b !== branchId ||
                    own.some(d => d > lastF) ||
                    hides.some(h => h.student_id === id && h.branch_id === b && h.schedule_type === s &&
                        (!h.effective_from || h.effective_from >= monthStart));
                if (!departed) continue;
                if (own.some(d => d.startsWith(M) && d <= lastF)) continue;

                const sources = [...byDate.values()]
                    .filter(m => m.attendance_date.startsWith(M))
                    .sort((x, y) => (x.attendance_date < y.attendance_date ? -1 : 1));
                const mapped = mapDates({
                    sourceDates: sources.map(m => m.attendance_date),
                    sourceSchedule: s, targetSchedule: scheduleType, year, month, taken
                });
                sources.forEach((m, i) => {
                    if (!mapped[i]) return;
                    carried.push({
                        date: mapped[i], status: m.status,
                        sourceDate: m.attendance_date, sourceBranchId: b, sourceSchedule: s
                    });
                });
            }
            if (carried.length) result[id] = carried.sort((x, y) => (x.date < y.date ? -1 : 1));
        }
        return result;
    }

    const api = { getScheduleDaysOfWeek, lessonDatesInMonth, mapDates, computeCarriedMarks };

    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.AttendanceCarryover = api;
})(typeof window !== 'undefined' ? window : null);
