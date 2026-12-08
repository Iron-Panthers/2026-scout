-- Six more secret rare item cards in the Secret Rares set, past games' gamepieces. Each item's
-- description (shown on its strip) is kept in `location`.
INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES
  ('secret-t-coral', 'secret', 20055, 0, 'Coral', 'Gamepiece from REEFSCAPE (2025)', '/tcg/tools/coral.jpg', 'secret_rare', 'tool', NULL, NULL, NULL),
  ('secret-t-algae', 'secret', 20056, 0, 'Algae', 'Gamepiece from REEFSCAPE (2025)', '/tcg/tools/algae.jpg', 'secret_rare', 'tool', NULL, NULL, NULL),
  ('secret-t-note', 'secret', 20057, 0, 'Note', 'Gamepiece from CRESCENDO (2024)', '/tcg/tools/note.jpg', 'secret_rare', 'tool', NULL, NULL, NULL),
  ('secret-t-cube', 'secret', 20058, 0, 'Cube', 'Gamepiece from CHARGED UP (2023)', '/tcg/tools/cube.jpg', 'secret_rare', 'tool', NULL, NULL, NULL),
  ('secret-t-cone', 'secret', 20059, 0, 'Cone', 'Gamepiece from CHARGED UP (2023)', '/tcg/tools/cone.jpg', 'secret_rare', 'tool', NULL, NULL, NULL),
  ('secret-t-cargo', 'secret', 20060, 0, 'Cargo', 'Gamepiece from RAPID REACT (2022)', '/tcg/tools/cargo.jpg', 'secret_rare', 'tool', NULL, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- Renumber each set (Commons first; within a rarity, team cards, member cards, mentor cards, then
-- items, by name); card ids stay
UPDATE tcg_cards SET number = number + 100000 WHERE number < 100000;
UPDATE tcg_cards c
SET number = r.n
FROM (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY pack_id
      ORDER BY array_position(ARRAY['common', 'uncommon', 'rare', 'double_rare', 'ultra_rare', 'secret_rare'], rarity),
        array_position(ARRAY['team', 'member', 'tool'], card_kind), is_mentor, team_number, team_name
    ) AS n
  FROM tcg_cards
) r
WHERE c.id = r.id;
