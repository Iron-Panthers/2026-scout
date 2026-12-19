-- Ian2, a Legendary mentor card in the Iron Panthers pack (ip26): a member card shown as
-- "MENTOR" (see 20261201200). No ability for now (abilities are cleared; see 20261130070).

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability, is_mentor)
VALUES ('ip26-m-ian2', 'ip26', 20047, 5026, 'Ian2', 'Iron Panthers', '/tcg/members/ian2.jpg', 'ultra_rare', 'member', NULL, NULL, NULL, true)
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
      ORDER BY array_position(ARRAY['common', 'uncommon', 'rare', 'double_rare', 'ultra_rare'], rarity),
        array_position(ARRAY['team', 'member', 'tool'], card_kind), is_mentor, team_number, team_name
    ) AS n
  FROM tcg_cards
) r
WHERE c.id = r.id;
