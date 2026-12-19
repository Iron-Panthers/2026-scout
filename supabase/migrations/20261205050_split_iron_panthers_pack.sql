-- Splits the set in two: the 2026 Madtown Throwdown pack keeps only the robot (team) cards and
-- holds 3 cards; every member, mentor and item card moves to a new "Iron Panthers" pack ("ip26",
-- set code "IP 26") of 5 cards, at the same price and odds. Card ids (and rarities) stay, so
-- binders and decks keep every card.

INSERT INTO tcg_packs (id, name, cost, cards_per_pack, active, sort_order, odds)
SELECT 'ip26', 'Iron Panthers', cost, 5, true, sort_order + 1, odds
FROM tcg_packs
WHERE id = 'mttd26'
ON CONFLICT (id) DO NOTHING;

UPDATE tcg_packs SET cards_per_pack = 3 WHERE id = 'mttd26';

UPDATE tcg_cards SET pack_id = 'ip26' WHERE pack_id = 'mttd26' AND card_kind IN ('member', 'tool');

-- Renumber each set (Commons first; within a rarity, team cards, member cards, mentor cards, then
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
