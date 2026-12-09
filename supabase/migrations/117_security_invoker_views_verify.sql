-- Verify migration 117. Every row should say ok = true.

SELECT c.relname AS view,
       'security_invoker=true' = ANY(c.reloptions) AS ok
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('student_attendance_rates', 'student_best_survival',
                    'student_bot_progress', 'student_current_ratings',
                    'unified_uploads')
UNION ALL
-- no write grants left on the views for API roles
SELECT 'no write grants', count(*) = 0
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('student_attendance_rates', 'student_best_survival',
                     'student_bot_progress', 'student_current_ratings',
                     'unified_uploads')
  AND grantee IN ('anon', 'authenticated')
  AND privilege_type <> 'SELECT'
UNION ALL
-- anon can't read upload history
SELECT 'anon blocked from unified_uploads',
       NOT has_table_privilege('anon', 'public.unified_uploads', 'SELECT')
UNION ALL
-- staff still can
SELECT 'authenticated can read unified_uploads',
       has_table_privilege('authenticated', 'public.unified_uploads', 'SELECT');
