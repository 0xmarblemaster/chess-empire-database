-- Migration 109: seed mon_wed time_slots for Azamat Alemkhanovich @ Debut
--
-- CONTEXT
-- -------
-- Azamat Alemkhanovich (28c56c39-7318-41f1-8f8b-a996dd721f02) now also works
-- Mon-Wed at Debut, with the same hours as his Tue-Thu (migration 075):
-- 09:00-19:00, 10 hourly slots. getDebutScheduleTypesForCoach in admin-v2.js
-- now returns ['mon_wed', 'tue_thu', 'sat_sun'] for him.
--
-- Only the times are copied from tue_thu, plus the 13:00 lunch label. The
-- tue_thu group labels ("Группа Д", "Grupa s", ...) belong to Tue-Thu students
-- and are NOT copied, so empty Mon-Wed slots don't look taken.
--
-- Baseline rows (effective_from 1970-01-01) so the slots show in every month.
-- Idempotent via ON CONFLICT DO NOTHING on the
-- (branch_id, coach_id, schedule_type, slot_index, effective_from) unique key.
--
-- NOTE ON APPLICATION: like 075, applied via direct idempotent REST inserts
-- into time_slots with the service-role key (equivalent to the statement
-- below). Kept here as the versioned artifact.

BEGIN;

-- Azamat mon_wed — Debut full-day baseline (09:00-19:00, 10 hourly slots)
INSERT INTO time_slots (branch_id, coach_id, schedule_type, slot_index, start_time, end_time, label, effective_from)
SELECT b.id, c.id, v.schedule_type, v.slot_index, v.start_time, v.end_time, v.label, DATE '1970-01-01'
FROM (SELECT id FROM branches WHERE name ILIKE '%debut%' OR name ILIKE '%дебют%' LIMIT 1) b
CROSS JOIN (SELECT id FROM coaches WHERE id = '28c56c39-7318-41f1-8f8b-a996dd721f02') c
CROSS JOIN (VALUES
    ('mon_wed', 0, '09:00'::TIME, '10:00'::TIME, NULL),
    ('mon_wed', 1, '10:00'::TIME, '11:00'::TIME, NULL),
    ('mon_wed', 2, '11:00'::TIME, '12:00'::TIME, NULL),
    ('mon_wed', 3, '12:00'::TIME, '13:00'::TIME, NULL),
    ('mon_wed', 4, '13:00'::TIME, '14:00'::TIME, 'Обед (НЕ НАЗНАЧАТЬ пробный урок)'),
    ('mon_wed', 5, '14:00'::TIME, '15:00'::TIME, NULL),
    ('mon_wed', 6, '15:00'::TIME, '16:00'::TIME, NULL),
    ('mon_wed', 7, '16:00'::TIME, '17:00'::TIME, NULL),
    ('mon_wed', 8, '17:00'::TIME, '18:00'::TIME, NULL),
    ('mon_wed', 9, '18:00'::TIME, '19:00'::TIME, NULL)
) AS v(schedule_type, slot_index, start_time, end_time, label)
ON CONFLICT (branch_id, coach_id, schedule_type, slot_index, effective_from) DO NOTHING;

COMMIT;
