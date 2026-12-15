-- A pit scouting assignment is done once its team is pit scouted: it's removed when the team's
-- submission comes in. (Only a rescout submit cleared it before, so an assignment carried on past
-- an ordinary submit and the pit map took it for a rescout nobody had assigned.) A rescout is a
-- new assignment made after the submission, so it isn't touched; and edits to a submission (an
-- update, not a new one) leave a pending rescout alone.

CREATE OR REPLACE FUNCTION public.clear_pit_assignment_on_submit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  DELETE FROM pit_scouting_assignments WHERE event_id = NEW.event_id AND team_number = NEW.team_num;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS pit_scouting_submissions_clear_assignment ON pit_scouting_submissions;
CREATE TRIGGER pit_scouting_submissions_clear_assignment
  AFTER INSERT ON pit_scouting_submissions
  FOR EACH ROW EXECUTE FUNCTION clear_pit_assignment_on_submit();

-- Assignments already done (made before their team's latest submission, so not a pending rescout)
DELETE FROM pit_scouting_assignments a
WHERE EXISTS (
  SELECT 1 FROM pit_scouting_submissions s
  WHERE s.event_id = a.event_id AND s.team_num = a.team_number
  GROUP BY s.event_id, s.team_num
  HAVING max(s.updated_at) >= a.updated_at
);
