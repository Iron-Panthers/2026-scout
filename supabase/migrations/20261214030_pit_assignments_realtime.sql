-- Pit scouting assignments are sent live too, so the pit map knows straight away which teams are
-- assigned to someone else (and the manager's pit tab, which listens for them, updates)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pit_scouting_assignments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pit_scouting_assignments;
  END IF;
END $$;
