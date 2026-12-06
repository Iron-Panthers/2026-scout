-- Once an event has ended, clear the match assignments nobody scouted, so scouts aren't left
-- with leftover matches. An assignment is kept if that scout submitted for that match and role
-- (scouting_submissions for robot roles, qual_scouting_submissions for qualRed/qualBlue).
--
-- "Ended" means the event's end_date is before today in California (the team's time zone). It
-- runs once a day at 09:00 UTC (1–2am in California, after the last day is fully over), and
-- once now for events that have already ended.
--
-- Clearing doesn't send scouts "removed from a match" push notifications: the function sets
-- app.skip_assignment_notifications for its transaction, which notify_match_assignment_push()
-- now checks.
--
-- Verify the cron job:
--   SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname = 'clear-ended-event-assignments';
--
-- Monitor recent runs:
--   SELECT * FROM cron.job_run_details WHERE jobname = 'clear-ended-event-assignments' ORDER BY start_time DESC LIMIT 20;

-- The assignment notification trigger, unchanged except that it can be switched off for a transaction
CREATE OR REPLACE FUNCTION public.notify_match_assignment_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  scouter_columns TEXT[] := ARRAY[
    'red1_scouter_id', 'red2_scouter_id', 'red3_scouter_id', 'qual_red_scouter_id',
    'blue1_scouter_id', 'blue2_scouter_id', 'blue3_scouter_id', 'qual_blue_scouter_id',
    'red1_scouter_id_2', 'red2_scouter_id_2', 'red3_scouter_id_2', 'qual_red_scouter_id_2',
    'blue1_scouter_id_2', 'blue2_scouter_id_2', 'blue3_scouter_id_2', 'qual_blue_scouter_id_2'
  ];
  col            TEXT;
  old_value      UUID;
  new_value      UUID;
  payload        JSONB;
  supabase_url   TEXT;
  svc_role_key   TEXT;
  edge_fn_url    TEXT;
BEGIN
  -- Bulk cleanups (clear_ended_event_assignments) don't notify anyone
  IF current_setting('app.skip_assignment_notifications', true) = 'on' THEN
    RETURN NEW;
  END IF;

  supabase_url := current_setting('app.settings.supabase_url', true);
  svc_role_key := current_setting('app.settings.service_role_key', true);

  -- Skip silently if pg_net URL/key have not been configured yet
  IF supabase_url IS NULL OR svc_role_key IS NULL THEN
    RETURN NEW;
  END IF;

  edge_fn_url := supabase_url || '/functions/v1/send-match-assignment-notification';

  FOREACH col IN ARRAY scouter_columns LOOP
    EXECUTE format('SELECT ($1).%I', col) INTO old_value USING OLD;
    EXECUTE format('SELECT ($1).%I', col) INTO new_value USING NEW;

    -- Scout was assigned (new assignment or replacement)
    IF new_value IS NOT NULL AND (old_value IS NULL OR old_value <> new_value) THEN
      payload := jsonb_build_object(
        'type',        'assigned',
        'userId',      new_value,
        'matchId',     NEW.id,
        'matchNumber', NEW.match_number,
        'eventId',     NEW.event_id,
        'role',        col
      );
      PERFORM net.http_post(
        url     := edge_fn_url,
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'Authorization', 'Bearer ' || svc_role_key
        ),
        body := payload
      );
    END IF;

    -- Scout was removed (cleared or replaced by someone else)
    IF old_value IS NOT NULL AND (new_value IS NULL OR old_value <> new_value) THEN
      payload := jsonb_build_object(
        'type',        'removed',
        'userId',      old_value,
        'matchId',     NEW.id,
        'matchNumber', NEW.match_number,
        'eventId',     NEW.event_id,
        'role',        col
      );
      PERFORM net.http_post(
        url     := edge_fn_url,
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'Authorization', 'Bearer ' || svc_role_key
        ),
        body := payload
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

-- Clears every unscouted assignment in events that have ended; returns how many it cleared
CREATE OR REPLACE FUNCTION public.clear_ended_event_assignments()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Each assignment column, and the submission role that counts as scouting it
  cols TEXT[][] := ARRAY[
    ['red1_scouter_id', 'red1'], ['red2_scouter_id', 'red2'], ['red3_scouter_id', 'red3'],
    ['blue1_scouter_id', 'blue1'], ['blue2_scouter_id', 'blue2'], ['blue3_scouter_id', 'blue3'],
    ['qual_red_scouter_id', 'qualRed'], ['qual_blue_scouter_id', 'qualBlue'],
    ['red1_scouter_id_2', 'red1'], ['red2_scouter_id_2', 'red2'], ['red3_scouter_id_2', 'red3'],
    ['blue1_scouter_id_2', 'blue1'], ['blue2_scouter_id_2', 'blue2'], ['blue3_scouter_id_2', 'blue3'],
    ['qual_red_scouter_id_2', 'qualRed'], ['qual_blue_scouter_id_2', 'qualBlue']
  ];
  i INTEGER;
  col TEXT;
  role_name TEXT;
  submissions TEXT;
  changed INTEGER;
  cleared INTEGER := 0;
  today DATE := (now() AT TIME ZONE 'America/Los_Angeles')::date;
BEGIN
  PERFORM set_config('app.skip_assignment_notifications', 'on', true);

  FOR i IN 1 .. array_length(cols, 1) LOOP
    col := cols[i][1];
    role_name := cols[i][2];
    submissions := CASE WHEN role_name LIKE 'qual%' THEN 'qual_scouting_submissions' ELSE 'scouting_submissions' END;
    EXECUTE format(
      'UPDATE matches m SET %1$I = NULL
       FROM events e
       WHERE e.id = m.event_id
         AND e.end_date IS NOT NULL
         AND e.end_date < $1
         AND m.%1$I IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM %2$I s
           WHERE s.match_id = m.id AND s.role = $2 AND s.scouter_id = m.%1$I
         )',
      col, submissions
    ) USING today, role_name;
    GET DIAGNOSTICS changed = ROW_COUNT;
    cleared := cleared + changed;
  END LOOP;

  PERFORM set_config('app.skip_assignment_notifications', 'off', true);
  RETURN cleared;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_ended_event_assignments() FROM PUBLIC, anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Remove any existing job (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'clear-ended-event-assignments') THEN
    PERFORM cron.unschedule('clear-ended-event-assignments');
  END IF;
END;
$$;

-- Daily at 09:00 UTC (1–2am in California)
SELECT cron.schedule(
  'clear-ended-event-assignments',
  '0 9 * * *',
  $$ SELECT public.clear_ended_event_assignments() $$
);

-- Clear events that have already ended
SELECT public.clear_ended_event_assignments();
