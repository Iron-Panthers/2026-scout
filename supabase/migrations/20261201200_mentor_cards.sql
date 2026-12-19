-- Mentor cards: a new category, shown as "MENTOR" on the card. For now they work exactly like
-- member cards (they're stored as card_kind 'member' with is_mentor set, so the match engine
-- treats them as member cards: one per robot, it stays on, it counts toward the member-card
-- tiebreaker, at most 2 copies per deck). Within a rarity they're numbered after member cards.
--
-- The first: Ian1, a Legendary mentor card. No ability for now (abilities are cleared; see
-- 20261130070).

ALTER TABLE tcg_cards ADD COLUMN IF NOT EXISTS is_mentor BOOLEAN NOT NULL DEFAULT false;

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability, is_mentor)
VALUES ('mttd26-m-ian1', 'mttd26', 20028, 5026, 'Ian1', 'Iron Panthers', '/tcg/members/ian1.jpg', 'ultra_rare', 'member', NULL, NULL, NULL, true)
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
