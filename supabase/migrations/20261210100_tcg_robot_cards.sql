-- Robot cards: a card of one of the Iron Panthers' robots (card_kind 'robot'), shown as "ROBOT" with
-- its description underneath, like an item's. The eight robots in the secret set were item cards;
-- their photos move to /tcg/robots. In decks they count like items (not as "robots", which are the
-- team cards). Card ids stay, so nobody loses a card.
ALTER TABLE tcg_cards DROP CONSTRAINT IF EXISTS tcg_cards_card_kind_check;
ALTER TABLE tcg_cards ADD CONSTRAINT tcg_cards_card_kind_check CHECK (card_kind IN ('team', 'member', 'robot', 'tool'));

UPDATE tcg_cards
SET card_kind = 'robot', image_url = replace(image_url, '/tcg/tools/', '/tcg/robots/')
WHERE id IN ('secret-t-guillotine', 'secret-t-jukebox', 'secret-t-lawnmower', 'secret-t-mothership',
  'secret-t-troubleshooter', 'secret-t-simba', 'secret-t-grim-reefer', 'secret-t-sprintbot');

-- Renumber the set (Commons first; within a rarity, team cards, member cards, mentor cards, robots,
-- then items); card ids stay
UPDATE tcg_cards SET number = number + 100000 WHERE number < 100000;
UPDATE tcg_cards c
SET number = r.n
FROM (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY pack_id
      ORDER BY array_position(ARRAY['common', 'uncommon', 'rare', 'double_rare', 'ultra_rare', 'secret_rare'], rarity),
        array_position(ARRAY['team', 'member', 'robot', 'tool'], card_kind), is_mentor, team_number, team_name
    ) AS n
  FROM tcg_cards
) r
WHERE c.id = r.id;
