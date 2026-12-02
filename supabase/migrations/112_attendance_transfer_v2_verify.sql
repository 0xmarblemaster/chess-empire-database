-- Migration 112 verification — READ-ONLY (SELECTs only, safe to run anytime).
--
-- New columns exist, the v2 / wrapper / undo / pending functions exist as
-- SECURITY DEFINER with search_path = public, authenticated may execute the
-- entry points and anon may not, and nobody but the owner may call the engine.
-- Every row must have ok = true.

WITH fns(sig) AS (
    VALUES ('public.transfer_student_v2(uuid,uuid,text,jsonb,uuid,uuid,text,integer,uuid,date,boolean,boolean)'),
           ('public.transfer_student_schedule(uuid,uuid,text,jsonb,text,integer,uuid,uuid,date,boolean,boolean)'),
           ('public.undo_attendance_transfer(uuid)'),
           ('public.get_pending_mark_transfer(uuid,uuid,text,date)'),
           ('public.attendance_transfer_assert_placement_permission(uuid)')
),
engine(sig) AS (
    VALUES ('public.attendance_transfer_run(text,uuid,uuid,text,jsonb,uuid,text,integer,uuid,uuid,boolean,date,boolean,boolean)')
),
cols(tbl, col) AS (
    VALUES ('attendance_transfers', 'from_branch_id'),
           ('attendance_transfers', 'to_branch_id'),
           ('attendance_transfers', 'from_coach_id'),
           ('attendance_transfers', 'to_coach_id'),
           ('attendance_transfer_marks', 'from_branch_id'),
           ('attendance_transfer_marks', 'to_branch_id')
),
checks AS (
    SELECT tbl || '.' || col || ' exists (nullable uuid)' AS check_name,
           EXISTS (SELECT 1 FROM information_schema.columns c
                   WHERE c.table_schema = 'public' AND c.table_name = tbl AND c.column_name = col
                     AND c.data_type = 'uuid' AND c.is_nullable = 'YES') AS ok
    FROM cols
    UNION ALL
    SELECT sig || ' is SECURITY DEFINER',
           COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure(sig)), FALSE)
    FROM (SELECT sig FROM fns UNION ALL SELECT sig FROM engine) s
    UNION ALL
    SELECT sig || ' sets search_path = public',
           COALESCE((SELECT 'search_path=public' = ANY (p.proconfig)
                     FROM pg_proc p WHERE p.oid = to_regprocedure(sig)), FALSE)
    FROM (SELECT sig FROM fns UNION ALL SELECT sig FROM engine) s
    UNION ALL
    SELECT 'authenticated can execute ' || sig,
           to_regprocedure(sig) IS NOT NULL
           AND has_function_privilege('authenticated', to_regprocedure(sig), 'EXECUTE')
    FROM fns
    UNION ALL
    SELECT 'anon cannot execute ' || sig,
           to_regprocedure(sig) IS NOT NULL
           AND NOT has_function_privilege('anon', to_regprocedure(sig), 'EXECUTE')
    FROM (SELECT sig FROM fns UNION ALL SELECT sig FROM engine) s
    UNION ALL
    SELECT 'authenticated cannot execute ' || sig,
           to_regprocedure(sig) IS NOT NULL
           AND NOT has_function_privilege('authenticated', to_regprocedure(sig), 'EXECUTE')
    FROM engine
    UNION ALL
    SELECT 'transfer_student_schedule is a wrapper over attendance_transfer_run',
           COALESCE((SELECT p.prosrc LIKE '%attendance_transfer_run(%'
                     FROM pg_proc p WHERE p.oid = to_regprocedure(
                       'public.transfer_student_schedule(uuid,uuid,text,jsonb,text,integer,uuid,uuid,date,boolean,boolean)')), FALSE)
)
SELECT check_name, ok FROM checks;
