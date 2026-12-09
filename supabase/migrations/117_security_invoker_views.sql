-- Migration 117: clear the 5 security_definer_view advisor errors.
--
-- These views ran with the owner's (postgres) rights, so RLS on their base
-- tables never applied to API callers:
--   student_attendance_rates  -> attendance        (SELECT USING true for all)
--   student_best_survival     -> survival_scores   (SELECT USING true for all)
--   student_bot_progress      -> bot_battles       (SELECT USING true for all)
--   student_current_ratings   -> student_ratings   (SELECT USING true, anon + authenticated)
--   unified_uploads           -> tournaments_uploads, rating_uploads
--                                (admin / can_manage_* / coach only)
--
-- security_invoker = true makes each view use the caller's RLS. The first
-- four return the same rows to everyone as before. unified_uploads stops
-- leaking every upload row (filenames, uploader ids) to the anon key;
-- admins and coaches still see all of it (Upload History tab).
--
-- The views are aggregates / UNION and can't be written through, so the
-- leftover INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER grants are
-- dropped too. anon loses unified_uploads entirely.

BEGIN;

ALTER VIEW public.student_attendance_rates SET (security_invoker = true);
ALTER VIEW public.student_best_survival    SET (security_invoker = true);
ALTER VIEW public.student_bot_progress     SET (security_invoker = true);
ALTER VIEW public.student_current_ratings  SET (security_invoker = true);
ALTER VIEW public.unified_uploads          SET (security_invoker = true);

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.student_attendance_rates,
       public.student_best_survival,
       public.student_bot_progress,
       public.student_current_ratings,
       public.unified_uploads
    FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.unified_uploads FROM anon;

COMMIT;
