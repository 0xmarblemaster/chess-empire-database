-- Migration 108 — Supabase security advisor fixes (alert of 2026-12-06)
--
-- 1. rls_disabled_in_public: student_ratings had RLS OFF, so its policies were
--    ignored and anon (the public key) could read/insert/update/delete/TRUNCATE
--    every rating. Its policies were also wide open to anon writes.
--    Now: RLS on; anyone may read (public student pages and leaderboards read
--    ratings with the anon key); only staff may write (same predicate as
--    attendance, plus the ratings/tournaments permissions used by uploads).
-- 2. attendance_dedupe_063_log and student_ratings_backup_2026_05_26_floor_fix
--    are one-off audit/backup tables that the app never reads. RLS on with no
--    policies, so only postgres/service_role can access them.
-- 3. auth_users_exposed: public.users (migration 042) had picked up ALL grants
--    for anon. The view filters to admins internally, but anon must not have
--    it at all. Grants are back to 042's: SELECT for authenticated + service_role.

BEGIN;

-- 1. student_ratings ---------------------------------------------------------
ALTER TABLE public.student_ratings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anonymous delete"     ON public.student_ratings;
DROP POLICY IF EXISTS "Allow anonymous insert"     ON public.student_ratings;
DROP POLICY IF EXISTS "Allow anonymous update"     ON public.student_ratings;
DROP POLICY IF EXISTS "Allow authenticated delete" ON public.student_ratings;
DROP POLICY IF EXISTS "Allow authenticated insert" ON public.student_ratings;
DROP POLICY IF EXISTS "Allow authenticated update" ON public.student_ratings;
-- "Allow anonymous read" and "Allow authenticated read" (USING true) stay.

CREATE POLICY "Staff insert student_ratings" ON public.student_ratings
    FOR INSERT TO authenticated
    WITH CHECK (EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid()
          AND (ur.role IN ('admin', 'coach')
               OR ur.can_edit_students = true
               OR ur.can_manage_ratings = true
               OR ur.can_manage_tournaments = true)));

CREATE POLICY "Staff update student_ratings" ON public.student_ratings
    FOR UPDATE TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid()
          AND (ur.role IN ('admin', 'coach')
               OR ur.can_edit_students = true
               OR ur.can_manage_ratings = true
               OR ur.can_manage_tournaments = true)))
    WITH CHECK (EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid()
          AND (ur.role IN ('admin', 'coach')
               OR ur.can_edit_students = true
               OR ur.can_manage_ratings = true
               OR ur.can_manage_tournaments = true)));

CREATE POLICY "Staff delete student_ratings" ON public.student_ratings
    FOR DELETE TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid()
          AND (ur.role = 'admin'
               OR ur.can_manage_ratings = true
               OR ur.can_manage_tournaments = true)));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.student_ratings FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.student_ratings FROM authenticated;

-- 2. one-off audit/backup tables -------------------------------------------
ALTER TABLE public.attendance_dedupe_063_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_ratings_backup_2026_05_26_floor_fix ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_dedupe_063_log FROM anon, authenticated;
REVOKE ALL ON public.student_ratings_backup_2026_05_26_floor_fix FROM anon, authenticated;

-- 3. public.users view -----------------------------------------------------
REVOKE ALL ON public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.users TO authenticated;
GRANT SELECT ON public.users TO service_role;

COMMIT;
