-- Migration 108 verification — READ-ONLY (SELECTs only, safe to run anytime).
--
-- Checks that audit_user_roles_changes() logs every can_* permission column
-- on user_roles and that trg_audit_user_roles is attached. Every row must
-- have ok = true. The last check fails if a future migration adds a can_*
-- column without extending the audit function.

WITH fn AS (
    SELECT p.prosrc, p.prosecdef
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'audit_user_roles_changes'
), checks AS (
    SELECT 'audit_user_roles_changes is SECURITY DEFINER' AS check_name,
           COALESCE((SELECT prosecdef FROM fn), false) AS ok
    UNION ALL
    SELECT 'logs can_manage_tournaments',
           EXISTS (SELECT 1 FROM fn WHERE prosrc LIKE '%''can_manage_tournaments''%')
    UNION ALL
    SELECT 'logs can_manage_articles',
           EXISTS (SELECT 1 FROM fn WHERE prosrc LIKE '%''can_manage_articles''%')
    UNION ALL
    SELECT 'trg_audit_user_roles is attached and enabled',
           EXISTS (SELECT 1 FROM pg_trigger
                   WHERE tgname = 'trg_audit_user_roles'
                     AND tgrelid = 'public.user_roles'::regclass
                     AND tgenabled = 'O')
    UNION ALL
    SELECT 'every user_roles.can_* column is audited',
           NOT EXISTS (SELECT 1 FROM information_schema.columns c
                       WHERE c.table_schema = 'public' AND c.table_name = 'user_roles'
                         AND c.column_name LIKE 'can\_%'
                         AND NOT EXISTS (SELECT 1 FROM fn
                                         WHERE prosrc LIKE '%''' || c.column_name || '''%'))
)
SELECT check_name, ok FROM checks;
