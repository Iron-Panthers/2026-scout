-- A new uncommon item in the Iron Panthers pack (ip26): the XRP Robot (stored as card_kind 'tool',
-- like every item). No ability for now (abilities are cleared; see 20261130070).

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, description, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES ('ip26-t-xrp-robot', 'ip26', 20077, 0, 'XRP Robot', NULL, '/tcg/tools/xrp-robot.jpg', 'uncommon', 'tool', NULL, NULL, NULL)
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
