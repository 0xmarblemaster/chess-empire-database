-- Migration 111 verification — READ-ONLY (SELECTs only, safe to run anytime).
--
-- Tables exist with RLS on and a SELECT policy, functions exist as SECURITY
-- DEFINER, authenticated may execute them and anon may not. Every row must
-- have ok = true.

WITH fns(sig) AS (
    VALUES ('public.transfer_student_schedule(uuid,uuid,text,jsonb,text,integer,uuid,uuid,date,boolean,boolean)'),
           ('public.undo_attendance_transfer(uuid)'),
           ('public.get_pending_mark_transfer(uuid,uuid,text,date)')
),
checks AS (
    SELECT 'table ' || t || ' exists with RLS' AS check_name,
           COALESCE((SELECT c.relrowsecurity FROM pg_class c
                     WHERE c.oid = to_regclass('public.' || t)), FALSE) AS ok
    FROM (VALUES ('attendance_transfers'), ('attendance_transfer_marks')) v(t)
    UNION ALL
    SELECT 'SELECT policy on ' || t,
           EXISTS (SELECT 1 FROM pg_policies p
                   WHERE p.schemaname = 'public' AND p.tablename = t AND p.cmd = 'SELECT')
    FROM (VALUES ('attendance_transfers'), ('attendance_transfer_marks')) v(t)
    UNION ALL
    SELECT 'no write policy on ' || t,
           NOT EXISTS (SELECT 1 FROM pg_policies p
                       WHERE p.schemaname = 'public' AND p.tablename = t AND p.cmd <> 'SELECT')
    FROM (VALUES ('attendance_transfers'), ('attendance_transfer_marks')) v(t)
    UNION ALL
    SELECT sig || ' is SECURITY DEFINER',
           COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure(sig)), FALSE)
    FROM fns
    UNION ALL
    SELECT 'authenticated can execute ' || sig,
           to_regprocedure(sig) IS NOT NULL
           AND has_function_privilege('authenticated', to_regprocedure(sig), 'EXECUTE')
    FROM fns
    UNION ALL
    SELECT 'anon cannot execute ' || sig,
           to_regprocedure(sig) IS NOT NULL
           AND NOT has_function_privilege('anon', to_regprocedure(sig), 'EXECUTE')
    FROM fns
)
SELECT check_name, ok FROM checks;
