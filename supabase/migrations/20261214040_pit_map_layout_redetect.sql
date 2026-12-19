-- A pit map layout can also be replaced by one found a newer way (a higher "version"), or, found
-- the same way, by one with more teams on it: so a map read before pits were read box by box is
-- read again, and a better read wins. Still never one for another map, nor one with fewer teams.
CREATE OR REPLACE FUNCTION public.save_pit_map_layout(p_event_id uuid, p_layout jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_new_version integer := COALESCE((p_layout ->> 'version')::integer, 1);
  v_new_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF jsonb_typeof(p_layout -> 'boxes') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'A pit map layout needs its boxes';
  END IF;
  SELECT count(*) INTO v_new_count FROM jsonb_object_keys(p_layout -> 'boxes');

  UPDATE events e SET pit_map_layout = p_layout
  WHERE e.id = p_event_id
    AND e.scouting_map_url IS NOT NULL
    AND p_layout ->> 'imageUrl' = e.scouting_map_url
    AND (
      e.pit_map_layout IS NULL
      OR e.pit_map_layout ->> 'imageUrl' IS DISTINCT FROM e.scouting_map_url
      OR (
        v_new_count >= (SELECT count(*) FROM jsonb_object_keys(COALESCE(e.pit_map_layout -> 'boxes', '{}'::jsonb)))
        AND (
          v_new_version > COALESCE((e.pit_map_layout ->> 'version')::integer, 1)
          OR (v_new_version = COALESCE((e.pit_map_layout ->> 'version')::integer, 1)
            AND v_new_count > (SELECT count(*) FROM jsonb_object_keys(COALESCE(e.pit_map_layout -> 'boxes', '{}'::jsonb))))
        )
      )
    );
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_pit_map_layout(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_pit_map_layout(uuid, jsonb) TO authenticated;
