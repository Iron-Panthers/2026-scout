-- A per-user points cap: with game_profiles.points_cap set, points never rise above it, however
-- they're earned (scouting, achievements, bets, packs, or a write from the browser). Points already
-- over the cap aren't taken away, but can't go up. Spending still works as usual.
-- Only a manager (or a change with no signed-in user: the SQL editor, the service role) can set
-- or clear a cap, since users can otherwise update their own game profile.

ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS points_cap INTEGER;

CREATE OR REPLACE FUNCTION public.enforce_points_cap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller UUID := auth.uid();
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.points_cap IS DISTINCT FROM OLD.points_cap
     AND v_caller IS NOT NULL AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = v_caller AND is_manager) THEN
    RAISE EXCEPTION 'Only managers can change a points cap' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND v_caller IS NOT NULL AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = v_caller AND is_manager) THEN
    NEW.points_cap := NULL;
  END IF;

  IF NEW.points_cap IS NOT NULL AND NEW.points > NEW.points_cap THEN
    -- Never above the cap, or above what they already had if that was over it
    NEW.points := GREATEST(NEW.points_cap, LEAST(NEW.points, CASE WHEN TG_OP = 'UPDATE' THEN OLD.points ELSE NEW.points_cap END));
  END IF;
  RETURN NEW;
END;
$function$;

-- Named to run after the other BEFORE triggers (they fire in name order), e.g. signup-day points
DROP TRIGGER IF EXISTS game_profiles_points_cap ON game_profiles;
CREATE TRIGGER game_profiles_points_cap
  BEFORE INSERT OR UPDATE ON game_profiles
  FOR EACH ROW EXECUTE FUNCTION enforce_points_cap();

-- Shoan Deb: capped at 67 points
UPDATE game_profiles SET points_cap = 67 WHERE user_id = '335456bc-a6fb-4d8c-87e0-13a0225a4d6e';
