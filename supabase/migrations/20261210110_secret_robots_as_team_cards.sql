-- The secret set's robots are robot cards like the Madtown Throwdown set's: team cards (card_kind
-- 'team') for team 5026 in Burlingame, with a scoring power (10, the most: they're Secret Rares, above
-- the Legendary teams' 9-10). Their description (game and year) stays stored. The separate 'robot'
-- kind (20261210100) goes away again. Card ids stay, so nobody loses a card.
UPDATE tcg_cards
SET card_kind = 'team', team_number = 5026, location = 'Burlingame, California', scoring_power = 10
WHERE card_kind = 'robot';

ALTER TABLE tcg_cards DROP CONSTRAINT IF EXISTS tcg_cards_card_kind_check;
ALTER TABLE tcg_cards ADD CONSTRAINT tcg_cards_card_kind_check CHECK (card_kind IN ('team', 'member', 'tool'));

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
