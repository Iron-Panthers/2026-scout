-- Sprintbot, a Secret Rare robot card (the secret set, pulled as the extra card on the end of
-- a pack): the Iron Panthers' REEFSCAPE sprint bot (in bumpers numbered 9991). An item card, like the set's gamepieces. No ability.

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability, is_mentor, description)
VALUES ('secret-t-sprintbot', 'secret', 20075, 0, 'Sprintbot', NULL, '/tcg/tools/sprintbot.jpg', 'secret_rare', 'tool', NULL, NULL, NULL, false, 'Iron Panthers'' sprint bot from REEFSCAPE (2025)')
ON CONFLICT (id) DO NOTHING;

-- Renumber the set (Commons first; within a rarity, team cards, member cards, mentor cards, then
-- items); card ids stay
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
