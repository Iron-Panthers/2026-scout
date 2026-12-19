-- Nathan Situ (Baller), a Legendary member card. No ability for now (abilities are cleared; see
-- 20261130070): he can be attached to a robot like any member card and counts toward the
-- member-card tiebreaker.

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES ('mttd26-m-nathan-situ', 'mttd26', 20006, 5026, 'Nathan Situ (Baller)', 'Iron Panthers', '/tcg/members/nathan-situ.jpg', 'ultra_rare', 'member', NULL, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- Renumber the set (Commons first; within a rarity, team cards, then member cards, then tools); card ids stay
UPDATE tcg_cards SET number = number + 100000 WHERE number < 100000;
UPDATE tcg_cards c
SET number = r.n
FROM (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY pack_id
      ORDER BY array_position(ARRAY['common', 'uncommon', 'rare', 'double_rare', 'ultra_rare'], rarity),
        array_position(ARRAY['team', 'member', 'tool'], card_kind), team_number, team_name
    ) AS n
  FROM tcg_cards
) r
WHERE c.id = r.id;
