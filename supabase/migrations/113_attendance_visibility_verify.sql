-- Migration 113 verification — READ-ONLY (SELECTs only, safe to run anytime).
--
-- student_slot_exclusions.effective_from exists (nullable date) with the
-- keep-earliest trigger, get_attendance_history_students exists as SECURITY
-- DEFINER with search_path = public, authenticated may execute it and anon may
-- not. Every row must have ok = true.

WITH fns(sig) AS (
    VALUES ('public.get_attendance_history_students(uuid,text,date)')
),
checks AS (
    SELECT 'student_slot_exclusions.effective_from exists (nullable date)' AS check_name,
           EXISTS (SELECT 1 FROM information_schema.columns c
                   WHERE c.table_schema = 'public' AND c.table_name = 'student_slot_exclusions'
                     AND c.column_name = 'effective_from'
                     AND c.data_type = 'date' AND c.is_nullable = 'YES') AS ok
    UNION ALL
    SELECT 'keep-earliest trigger on student_slot_exclusions',
           EXISTS (SELECT 1 FROM pg_trigger t
                   WHERE t.tgrelid = to_regclass('public.student_slot_exclusions')
                     AND t.tgname = 'trg_student_slot_exclusions_keep_earliest'
                     AND NOT t.tgisinternal)
    UNION ALL
    SELECT sig || ' is SECURITY DEFINER',
           COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure(sig)), FALSE)
    FROM fns
    UNION ALL
    SELECT sig || ' sets search_path = public',
           COALESCE((SELECT 'search_path=public' = ANY (p.proconfig)
                     FROM pg_proc p WHERE p.oid = to_regprocedure(sig)), FALSE)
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
