-- Only scouts added to an event (its `users`), managers and developers can submit scouting for
-- its matches. Everyone can still read events, their strategy dashboards and bet on them; this
-- only stops a submission (match or qualitative scouting) from anyone else. The app checks the
-- same first (src/lib/eventAccess.ts), so this is the backstop.

CREATE OR REPLACE FUNCTION public.can_scout_event(p_event_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
    -- Managers (by flag or role) and developers
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = auth.uid()
        AND (p.is_manager OR p.is_developer OR p.role IN ('manager', 'admin'))
    )
    -- Scouts added to the event
    OR EXISTS (
      SELECT 1 FROM events e
      WHERE e.id = p_event_id
        AND COALESCE(e.users::jsonb, '[]'::jsonb) ? auth.uid()::text
    )
  );
$function$;

GRANT EXECUTE ON FUNCTION public.can_scout_event(uuid) TO authenticated;

-- Before a submission is saved (new, or replacing one): its match's event has to be one the
-- submitter can scout. Not checked without a signed-in user (the server's own jobs).
CREATE OR REPLACE FUNCTION public.require_event_scouter()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_event uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT event_id INTO v_event FROM matches WHERE id = NEW.match_id;
  IF v_event IS NULL OR can_scout_event(v_event) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'You haven''t been added to this event, so you can''t submit scouting for it. Ask a manager to add you.'
    USING ERRCODE = '42501';
END;
$function$;

DROP TRIGGER IF EXISTS scouting_submissions_require_event_scouter ON scouting_submissions;
CREATE TRIGGER scouting_submissions_require_event_scouter
  BEFORE INSERT OR UPDATE OF match_id, scouting_data ON scouting_submissions
  FOR EACH ROW EXECUTE FUNCTION require_event_scouter();

DROP TRIGGER IF EXISTS qual_scouting_submissions_require_event_scouter ON qual_scouting_submissions;
CREATE TRIGGER qual_scouting_submissions_require_event_scouter
  BEFORE INSERT OR UPDATE OF match_id, scouting_data ON qual_scouting_submissions
  FOR EACH ROW EXECUTE FUNCTION require_event_scouter();
