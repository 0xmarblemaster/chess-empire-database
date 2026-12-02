-- Migration 114 verification — READ-ONLY (SELECTs only, safe to run anytime).
--
-- The engine no longer writes attendance and reports marks_stay, the pending
-- offer is empty, and grants are unchanged from 112. Every row must have
-- ok = true.

WITH engine AS (
    SELECT p.prosrc, p.prosecdef, p.proconfig FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.attendance_transfer_run(text,uuid,uuid,text,jsonb,uuid,text,integer,uuid,uuid,boolean,date,boolean,boolean)')
),
pending AS (
    SELECT p.prosrc, p.prosecdef, p.proconfig, p.oid FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.get_pending_mark_transfer(uuid,uuid,text,date)')
),
checks AS (
    SELECT 'attendance_transfer_run never updates attendance' AS check_name,
           COALESCE((SELECT prosrc !~* 'update\s+attendance\s' FROM engine), FALSE) AS ok
    UNION ALL
    SELECT 'attendance_transfer_run never inserts into attendance / attendance_transfer_marks',
           COALESCE((SELECT prosrc !~* 'insert\s+into\s+attendance(_transfer_marks)?\s' FROM engine), FALSE)
    UNION ALL
    SELECT 'attendance_transfer_run never deletes from attendance',
           COALESCE((SELECT prosrc !~* 'delete\s+from\s+attendance\s' FROM engine), FALSE)
    UNION ALL
    SELECT 'attendance_transfer_run returns marks_stay',
           COALESCE((SELECT prosrc LIKE '%''marks_stay''%' FROM engine), FALSE)
    UNION ALL
    SELECT 'attendance_transfer_run is SECURITY DEFINER with search_path = public',
           COALESCE((SELECT prosecdef AND 'search_path=public' = ANY (proconfig) FROM engine), FALSE)
    UNION ALL
    SELECT 'authenticated cannot execute attendance_transfer_run',
           EXISTS (SELECT 1 FROM engine)
           AND NOT has_function_privilege('authenticated',
             to_regprocedure('public.attendance_transfer_run(text,uuid,uuid,text,jsonb,uuid,text,integer,uuid,uuid,boolean,date,boolean,boolean)'), 'EXECUTE')
    UNION ALL
    SELECT 'get_pending_mark_transfer returns an empty array',
           COALESCE((SELECT prosrc LIKE '%RETURN ''[]''::jsonb%' AND prosrc !~* 'from\s+attendance' FROM pending), FALSE)
    UNION ALL
    SELECT 'get_pending_mark_transfer is SECURITY DEFINER with search_path = public',
           COALESCE((SELECT prosecdef AND 'search_path=public' = ANY (proconfig) FROM pending), FALSE)
    UNION ALL
    SELECT 'authenticated can execute get_pending_mark_transfer, anon cannot',
           COALESCE((SELECT has_function_privilege('authenticated', oid, 'EXECUTE')
                        AND NOT has_function_privilege('anon', oid, 'EXECUTE') FROM pending), FALSE)
)
SELECT check_name, ok FROM checks;
