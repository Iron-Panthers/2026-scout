-- "Dedication" (dedication): every card in the Iron Panthers pack (ip26), recorded by the app.
-- Keep the points in sync with ACHIEVEMENT_POINTS in src/lib/achievements.ts.
INSERT INTO achievement_rewards (achievement_id, points) VALUES
  ('dedication', 10000)
ON CONFLICT (achievement_id) DO UPDATE SET points = EXCLUDED.points;
