-- Migration 110: seed time_slots for the 5 buckets still on the hard-coded fallback
--
-- CONTEXT (2026-11-30)
-- --------------------
-- The attendance table (admin-v2.js loadTimeSlotsCache) falls back to the
-- hard-coded getTimeSlotsForBranch list when a (branch, coach, schedule) bucket
-- has no time_slots rows. The student card / students list
-- (supabase-data.js mapStudentScheduleTimes) only reads time_slots, so for
-- those buckets it drops the slot and shows "Не назначено" while attendance
-- shows the student in a real group (e.g. Temirlan Akimguzhin, Almaty-1 /
-- Emir / Sat-Sun 11:00-12:00).
--
-- The Nov-2026 audit (scripts/audit-schedule-card-sync.js) found 5 such buckets
-- with active students:
--   Almaty-1     / Emir Maksatovich    / sat_sun  (27 students)
--   Almaty-1     / Nail Ildusovich     / sat_sun  (1)
--   Halyk Arena  / Assylkhan Agbaevich / sat_sun  (2)
--   Halyk Arena  / Nail Ildusovich     / sat_sun  (1)
--   Gagarin Park / Assylkhan Agbaevich / tue_thu  (1)
--
-- This materializes exactly the fallback list each bucket renders today, at
-- slot_index = fallback position, effective_from 1970-01-01 — the same thing
-- add_time_slot_versioned (migration 078) does with p_seed_slots when a
-- fallback bucket gets its first slot. Attendance renders identically; the
-- card now resolves the slot by (branch, coach, schedule, slot_index).
--
-- Idempotent via ON CONFLICT DO NOTHING on the
-- (branch_id, coach_id, schedule_type, slot_index, effective_from) unique key.
--
-- NOTE ON APPLICATION: like 075/109, applied via idempotent REST inserts with
-- the service-role key (equivalent to the statement below).

BEGIN;

INSERT INTO time_slots (branch_id, coach_id, schedule_type, slot_index, start_time, end_time, label, effective_from)
SELECT v.branch_id::UUID, v.coach_id::UUID, v.schedule_type, v.slot_index, v.start_time::TIME, v.end_time::TIME, NULL, DATE '1970-01-01'
FROM (VALUES
    -- Almaty-1 / Emir Maksatovich / sat_sun
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', 'eba2fdb6-77aa-407d-be93-d6a2244fdd2a', 'sat_sun', 0, '09:00', '10:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', 'eba2fdb6-77aa-407d-be93-d6a2244fdd2a', 'sat_sun', 1, '10:00', '11:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', 'eba2fdb6-77aa-407d-be93-d6a2244fdd2a', 'sat_sun', 2, '11:00', '12:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', 'eba2fdb6-77aa-407d-be93-d6a2244fdd2a', 'sat_sun', 3, '12:00', '13:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', 'eba2fdb6-77aa-407d-be93-d6a2244fdd2a', 'sat_sun', 4, '13:00', '14:00'),
    -- Almaty-1 / Nail Ildusovich / sat_sun
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 0, '09:00', '10:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 1, '10:00', '11:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 2, '11:00', '12:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 3, '12:00', '13:00'),
    ('7d1946c8-183b-4ad9-8f49-77402bac2210', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 4, '13:00', '14:00'),
    -- Halyk Arena / Assylkhan Agbaevich / sat_sun
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 0, '10:00', '11:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 1, '11:00', '12:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 2, '12:00', '13:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 3, '14:00', '15:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 4, '15:00', '16:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 5, '16:00', '17:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 6, '17:00', '18:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'sat_sun', 7, '18:00', '19:00'),
    -- Halyk Arena / Nail Ildusovich / sat_sun
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 0, '10:00', '11:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 1, '11:00', '12:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 2, '12:00', '13:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 3, '14:00', '15:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 4, '15:00', '16:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 5, '16:00', '17:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 6, '17:00', '18:00'),
    ('b146c01e-4a37-440e-84e7-4540358a21b9', '06993b49-2d2c-4534-ae3d-73e581a8560a', 'sat_sun', 7, '18:00', '19:00'),
    -- Gagarin Park / Assylkhan Agbaevich / tue_thu
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 0, '09:00', '10:00'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 1, '10:00', '11:30'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 2, '11:30', '12:30'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 3, '12:30', '13:30'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 4, '14:00', '15:00'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 5, '15:00', '16:00'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 6, '16:00', '17:30'),
    ('93bbd1be-8c11-4623-943f-d283894b2f91', 'ac27ed8b-ccbf-431a-97b4-1ccd92d6709a', 'tue_thu', 7, '17:30', '19:00')
) AS v(branch_id, coach_id, schedule_type, slot_index, start_time, end_time)
ON CONFLICT (branch_id, coach_id, schedule_type, slot_index, effective_from) DO NOTHING;

COMMIT;
