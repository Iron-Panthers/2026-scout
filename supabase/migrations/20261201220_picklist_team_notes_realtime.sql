-- Live updates for personal picklist notes, so the live picklist host's note icons on each
-- team card refresh when someone saves a note (RLS still limits who receives which rows:
-- the host gets everyone's for their event, everyone else only their own). Skipped if
-- already published.
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE picklist_team_notes;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END;
$$;
