-- Pit scouting data is edited only by managers, or by the scout a rescout of that team is assigned
-- to (matching the pit scouting page). Scouts could edit their own past submissions before, from
-- outside the app. The other update policies stay:
--   "Managers can update any pit scouting submission"
--   "Assigned scouters can update pit scouting submissions" (the rescout's scout; the page saves
--   before it clears the assignment)
DROP POLICY IF EXISTS "Users can update own pit scouting submissions" ON pit_scouting_submissions;
