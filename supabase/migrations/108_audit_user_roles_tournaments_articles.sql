-- Migration 108: audit can_manage_tournaments / can_manage_articles changes
-- =========================================================
-- audit_user_roles_changes() (trigger trg_audit_user_roles on user_roles)
-- was created directly in the database and never committed, so when 087
-- (can_manage_tournaments) and 106 (can_manage_articles) added new App
-- Access toggles nobody extended it: changes to those two flags were not
-- written to audit_log.
--
-- This migration brings the function into the repo. The body is the live
-- prod definition as of 2026-11-29, unchanged except for two new blocks
-- that log can_manage_tournaments and can_manage_articles updates.
-- Settings preserved: plpgsql, SECURITY DEFINER, no explicit search_path,
-- owner postgres. No permissions or data are changed.
-- =========================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.audit_user_roles_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_user_id UUID;
    v_user_email TEXT;
    v_target_email TEXT;
BEGIN
    v_user_id := auth.uid();
    SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;

    IF TG_OP = 'INSERT' THEN
        SELECT email INTO v_target_email FROM auth.users WHERE id = NEW.user_id;
        INSERT INTO audit_log (entity_type, entity_id, action, field_name, new_value, changed_by, changed_by_email, changed_at)
        VALUES ('user_roles', NEW.id, 'CREATE', 'role',
                COALESCE(v_target_email, NEW.user_id::TEXT) || ' → ' || NEW.role,
                v_user_id, v_user_email, NOW());
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT email INTO v_target_email FROM auth.users WHERE id = OLD.user_id;
        INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, changed_by, changed_by_email, changed_at)
        VALUES ('user_roles', OLD.id, 'DELETE', 'role',
                COALESCE(v_target_email, OLD.user_id::TEXT) || ' → ' || OLD.role,
                v_user_id, v_user_email, NOW());
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        SELECT email INTO v_target_email FROM auth.users WHERE id = NEW.user_id;
        IF OLD.role IS DISTINCT FROM NEW.role THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'role',
                    COALESCE(v_target_email, '') || ' | ' || OLD.role,
                    COALESCE(v_target_email, '') || ' | ' || NEW.role,
                    v_user_id, v_user_email, NOW());
        END IF;
        -- Track permission changes
        IF OLD.can_view_all_students IS DISTINCT FROM NEW.can_view_all_students THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_view_all_students', OLD.can_view_all_students::TEXT, NEW.can_view_all_students::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_edit_students IS DISTINCT FROM NEW.can_edit_students THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_edit_students', OLD.can_edit_students::TEXT, NEW.can_edit_students::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_branches IS DISTINCT FROM NEW.can_manage_branches THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_branches', OLD.can_manage_branches::TEXT, NEW.can_manage_branches::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_coaches IS DISTINCT FROM NEW.can_manage_coaches THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_coaches', OLD.can_manage_coaches::TEXT, NEW.can_manage_coaches::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_app_access IS DISTINCT FROM NEW.can_manage_app_access THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_app_access', OLD.can_manage_app_access::TEXT, NEW.can_manage_app_access::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_ratings IS DISTINCT FROM NEW.can_manage_ratings THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_ratings', OLD.can_manage_ratings::TEXT, NEW.can_manage_ratings::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_tournaments IS DISTINCT FROM NEW.can_manage_tournaments THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_tournaments', OLD.can_manage_tournaments::TEXT, NEW.can_manage_tournaments::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_articles IS DISTINCT FROM NEW.can_manage_articles THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_articles', OLD.can_manage_articles::TEXT, NEW.can_manage_articles::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_data IS DISTINCT FROM NEW.can_manage_data THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_data', OLD.can_manage_data::TEXT, NEW.can_manage_data::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        IF OLD.can_manage_attendance IS DISTINCT FROM NEW.can_manage_attendance THEN
            INSERT INTO audit_log (entity_type, entity_id, action, field_name, old_value, new_value, changed_by, changed_by_email, changed_at)
            VALUES ('user_roles', NEW.id, 'UPDATE', 'can_manage_attendance', OLD.can_manage_attendance::TEXT, NEW.can_manage_attendance::TEXT, v_user_id, v_user_email, NOW());
        END IF;
        RETURN NEW;
    END IF;
    RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_audit_user_roles ON public.user_roles;
CREATE TRIGGER trg_audit_user_roles
    AFTER INSERT OR DELETE OR UPDATE ON public.user_roles
    FOR EACH ROW EXECUTE FUNCTION public.audit_user_roles_changes();

COMMIT;
