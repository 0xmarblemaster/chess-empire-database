/**
 * Attendance transfer between day-groups — pure JS mirror of the mapping rule
 * in migration 111 (transfer_student_schedule). The SQL function is the single
 * source of truth; this mirror exists for tests and preview rendering only.
 * See PRD_ATTENDANCE_TRANSFER.md.
 *
 * Browser: exposes window.attendanceTransfer. Node: module.exports.
 */
(function (root) {
    'use strict';

    // JS getDay() / Postgres extract(dow) numbering (Sunday = 0). Must match
    // getScheduleDates in admin-v2.js.
    const TRANSFER_SCHEDULE_WEEKDAYS = {
        mon_wed: [1, 3],
        mon_wed_fri: [1, 3, 5],
        tue_thu: [2, 4],
        wed_fri: [3, 5],
        sat_sun: [0, 6],
        mon_fri: [1, 2, 3, 4, 5]
    };

    function isoDate(y, m, d) {
        return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    // Every date in the month of monthStart ('YYYY-MM-DD') whose weekday is in
    // the schedule's weekday set, ascending, as 'YYYY-MM-DD'.
    function scheduleDatesInMonth(scheduleType, monthStart) {
        const days = TRANSFER_SCHEDULE_WEEKDAYS[scheduleType];
        if (!days) throw new Error(`Unknown schedule type: ${scheduleType}`);
        const [y, m] = String(monthStart).split('-').map(Number);
        const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const out = [];
        for (let d = 1; d <= daysInMonth; d++) {
            if (days.includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay())) out.push(isoDate(y, m - 1, d));
        }
        return out;
    }

    /**
     * Pair source marks with free target dates.
     * @param {Array} sourceMarks [{ attendance_id, status, attendance_date, created_at }]
     *   — the student's marks in the source schedule; filtered to the month here.
     * @param {string} targetSchedule e.g. 'tue_thu'
     * @param {string} monthStart 'YYYY-MM-01' (any day of the month works)
     * @param {Array<string>} occupiedTargetDates dates where the student already
     *   has a mark in the target schedule — skipped as targets.
     * @returns {{ moved: Array, overflow: Array, moved_count: number, overflow_count: number }}
     */
    function computeTransferMapping(sourceMarks, targetSchedule, monthStart, occupiedTargetDates) {
        const monthPrefix = String(monthStart).slice(0, 7);
        const occupied = new Set(occupiedTargetDates || []);
        const targets = scheduleDatesInMonth(targetSchedule, monthStart).filter(d => !occupied.has(d));
        const marks = (sourceMarks || [])
            .filter(m => String(m.attendance_date).slice(0, 7) === monthPrefix)
            .slice()
            .sort((a, b) =>
                String(a.attendance_date).localeCompare(String(b.attendance_date)) ||
                String(a.created_at || '').localeCompare(String(b.created_at || '')));

        const moved = [];
        const overflow = [];
        marks.forEach((m, i) => {
            const entry = { attendance_id: m.attendance_id, status: m.status, from_date: m.attendance_date };
            if (i < targets.length) moved.push({ ...entry, to_date: targets[i] });
            else overflow.push(entry);
        });
        return { moved, overflow, moved_count: moved.length, overflow_count: overflow.length };
    }

    const api = { TRANSFER_SCHEDULE_WEEKDAYS, scheduleDatesInMonth, computeTransferMapping };

    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.attendanceTransfer = api;
})(typeof window !== 'undefined' ? window : null);
