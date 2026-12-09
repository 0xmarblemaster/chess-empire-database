-- 109: clear the last auth_users_exposed advisor lint.
--
-- public.users (id, email from auth.users) was still SELECT-able by
-- `authenticated` after 108. The view filters rows to admins internally, but
-- the linter flags any auth.users-backed view readable by API roles. Its only
-- client consumer is the Upload History tab in admin-v2.js, which maps
-- uploaded_by ids to emails.
--
-- Replace that read with an admin-only SECURITY DEFINER RPC and take the view
-- away from `authenticated`. service_role keeps SELECT on the view.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_get_user_emails(p_ids uuid[])
RETURNS TABLE(id uuid, email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT u.id, u.email::text
    FROM auth.users u
    WHERE u.id = ANY(p_ids)
      AND EXISTS (
          SELECT 1 FROM public.user_roles ur
          WHERE ur.user_id = auth.uid() AND ur.role = 'admin'
      );
$$;

REVOKE ALL ON FUNCTION public.admin_get_user_emails(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_user_emails(uuid[]) TO authenticated, service_role;

REVOKE ALL ON public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.users TO service_role;

COMMIT;
