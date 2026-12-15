-- The pit map: where each team's pit is on the event's map image, found automatically from the
-- team numbers printed on it (see src/lib/pitMap.ts), so the map can highlight teams that have
-- been pit scouted. Stored as {"imageUrl": <the map it was found on>, "boxes": {"254": {x, y, w, h}}}
-- with the boxes as fractions of the image's width and height.

ALTER TABLE events ADD COLUMN IF NOT EXISTS pit_map_layout JSONB;

-- Whoever first opens the map after it's uploaded (or changed) finds the boxes and saves them, so
-- anyone may save a layout, but only one for the event's current map, and only while it has none
-- for that map (a found layout can't be overwritten by someone else's)
CREATE OR REPLACE FUNCTION public.save_pit_map_layout(p_event_id uuid, p_layout jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF jsonb_typeof(p_layout -> 'boxes') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'A pit map layout needs its boxes';
  END IF;
  UPDATE events SET pit_map_layout = p_layout
  WHERE id = p_event_id
    AND scouting_map_url IS NOT NULL
    AND p_layout ->> 'imageUrl' = scouting_map_url
    AND (pit_map_layout IS NULL OR pit_map_layout ->> 'imageUrl' IS DISTINCT FROM scouting_map_url);
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_pit_map_layout(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_pit_map_layout(uuid, jsonb) TO authenticated;

-- Pit scouting submissions are sent live, so the pit map (and the manager's pit tab) update as
-- teams are scouted
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pit_scouting_submissions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pit_scouting_submissions;
  END IF;
END $$;
