-- A scout picking a team on the pit scouting page claims it: the team shows yellow on everyone's pit
-- map ("being pit scouted by ..."), live, so two people don't scout the same team. A scout holds
-- one claim per event (picking another team moves it), it's dropped when they leave or the team's
-- submitted, and it lapses on its own if not renewed (the page renews it while open), so a closed
-- tab can't leave a team claimed. Separate from managers' assignments.

CREATE TABLE IF NOT EXISTS pit_scouting_claims (
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_number INTEGER NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scouter_name TEXT,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, team_number)
);

CREATE INDEX IF NOT EXISTS pit_scouting_claims_user_idx ON pit_scouting_claims (event_id, user_id);

ALTER TABLE pit_scouting_claims ENABLE ROW LEVEL SECURITY;

-- Everyone signed in sees who's on what; changes only through the functions below
DROP POLICY IF EXISTS "Signed-in users can see pit scouting claims" ON pit_scouting_claims;
CREATE POLICY "Signed-in users can see pit scouting claims" ON pit_scouting_claims
  FOR SELECT TO authenticated USING (true);

-- How long a claim lasts without being renewed
CREATE OR REPLACE FUNCTION public.pit_claim_lifetime()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT interval '20 minutes' $function$;

-- Claims (or renews) a team for the signed-in scout, dropping their claim on any other team at the
-- event. Returns null when it's theirs, or the name of whoever else holds it (nothing changes).
-- A team that's already been pit scouted isn't claimed.
CREATE OR REPLACE FUNCTION public.claim_pit_team(p_event_id uuid, p_team_number integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_holder pit_scouting_claims%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Someone else's live claim stands
  SELECT * INTO v_holder FROM pit_scouting_claims
    WHERE event_id = p_event_id AND team_number = p_team_number
    FOR UPDATE;
  IF FOUND AND v_holder.user_id <> v_user AND v_holder.claimed_at > now() - pit_claim_lifetime() THEN
    RETURN COALESCE(v_holder.scouter_name, 'another scout');
  END IF;

  -- One team at a time
  DELETE FROM pit_scouting_claims
    WHERE event_id = p_event_id AND user_id = v_user AND team_number <> p_team_number;

  IF EXISTS (SELECT 1 FROM pit_scouting_submissions WHERE event_id = p_event_id AND team_num = p_team_number) THEN
    RETURN NULL;
  END IF;

  INSERT INTO pit_scouting_claims (event_id, team_number, user_id, scouter_name, claimed_at)
    VALUES (p_event_id, p_team_number, v_user, (SELECT name FROM profiles WHERE id = v_user), now())
    ON CONFLICT (event_id, team_number) DO UPDATE
      SET user_id = EXCLUDED.user_id, scouter_name = EXCLUDED.scouter_name, claimed_at = now();
  RETURN NULL;
END;
$function$;

-- Drops the signed-in scout's claim at an event (they picked nothing, or left)
CREATE OR REPLACE FUNCTION public.release_pit_team(p_event_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  DELETE FROM pit_scouting_claims WHERE event_id = p_event_id AND user_id = auth.uid();
$function$;

REVOKE ALL ON FUNCTION public.claim_pit_team(uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.release_pit_team(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_pit_team(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_pit_team(uuid) TO authenticated;

-- Once a team's pit scouted, its claim is done with
CREATE OR REPLACE FUNCTION public.clear_pit_claim_on_submit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  DELETE FROM pit_scouting_claims WHERE event_id = NEW.event_id AND team_number = NEW.team_num;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS pit_scouting_submissions_clear_claim ON pit_scouting_submissions;
CREATE TRIGGER pit_scouting_submissions_clear_claim
  AFTER INSERT ON pit_scouting_submissions
  FOR EACH ROW EXECUTE FUNCTION clear_pit_claim_on_submit();

-- Sent live, so the yellow shows on everyone's map straight away
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pit_scouting_claims'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pit_scouting_claims;
  END IF;
END $$;
