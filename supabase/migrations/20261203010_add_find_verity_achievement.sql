-- "Find Verity." (find_verity): a secret achievement for clicking the Uncommon Crate's
-- legendary dot in the Shop, which also gives the Verity decoration and Verity Mode theme
-- (granted by the app). Keep the points in sync with ACHIEVEMENT_POINTS in src/lib/achievements.ts.
INSERT INTO achievement_rewards (achievement_id, points) VALUES
  ('find_verity', 200)
ON CONFLICT (achievement_id) DO UPDATE SET points = EXCLUDED.points;
