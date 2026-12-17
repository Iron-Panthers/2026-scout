-- A user can update their own profile (name, avatar, team years...), but the row's permission
-- columns were open too: anyone signed in could make themselves a manager or developer (the /dev
-- page even had buttons for it), and then use the manager dashboard for real. Now:
--   - is_manager and role change only for someone who's already a manager;
--   - is_developer changes only for someone who's already a developer;
--   - a new profile starts as a plain scout, whatever the insert asks for.
-- Changes with no signed-in user (the SQL editor, the service role, signup triggers) are allowed,
-- so permissions are still granted from Supabase.

CREATE OR REPLACE FUNCTION public.guard_profile_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller UUID := auth.uid();
  v_manager BOOLEAN;
  v_developer BOOLEAN;
BEGIN
  IF v_caller IS NULL OR COALESCE(auth.jwt() ->> 'role', '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_manager := false;
    NEW.is_developer := false;
    NEW.role := 'scout';
    RETURN NEW;
  END IF;

  SELECT p.is_manager, p.is_developer INTO v_manager, v_developer FROM profiles p WHERE p.id = v_caller;

  IF (NEW.is_manager IS DISTINCT FROM OLD.is_manager OR NEW.role IS DISTINCT FROM OLD.role)
     AND NOT COALESCE(v_manager, false) THEN
    RAISE EXCEPTION 'Only managers can change manager permissions' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_developer IS DISTINCT FROM OLD.is_developer AND NOT COALESCE(v_developer, false) THEN
    RAISE EXCEPTION 'Only developers can change developer permissions' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS profiles_guard_permissions ON profiles;
CREATE TRIGGER profiles_guard_permissions
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION guard_profile_permissions();
