-- A new common item in the Iron Panthers pack (ip26): the FTC Field Mat (stored as card_kind 'tool',
-- like every item). No ability for now (abilities are cleared; see 20261130070).

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, description, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES ('ip26-t-ftc-field-mat', 'ip26', 20078, 0, 'FTC Field Mat', NULL, '/tcg/tools/ftc-field-mat.jpg', 'common', 'tool', NULL, NULL, NULL)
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
