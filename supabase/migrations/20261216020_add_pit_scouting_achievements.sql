-- Pit scouting achievements, worked out from a scouter's pit scouting submissions (each team at
-- each event counts once) and recorded by the app once reached. Keep the points in sync with
-- ACHIEVEMENT_POINTS in src/lib/achievements.ts.
--   pit_1          "Cat ears?":                    pit scout 1 team
--   pit_10         "Cat ears...":                  pit scout 10 teams
--   pit_100        "Cat ears!!!":                  pit scout 100 teams
--   pit_event_10   "Need... More... Questions...": pit scout 10 teams at one event
INSERT INTO achievement_rewards (achievement_id, points) VALUES
  ('pit_1', 25),
  ('pit_10', 250),
  ('pit_100', 2500),
  ('pit_event_10', 500)
ON CONFLICT (achievement_id) DO UPDATE SET points = EXCLUDED.points;
