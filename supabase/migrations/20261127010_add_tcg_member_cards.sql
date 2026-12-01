-- Member cards: a card of a person on the team instead of a team. card_kind says which; a
-- member card's team_name is the member's name and team_number is their team. The photo ships
-- with the app (public/tcg/members/), so image_url is a path on the app's own origin.
ALTER TABLE tcg_cards ADD COLUMN IF NOT EXISTS card_kind TEXT NOT NULL DEFAULT 'team'
  CHECK (card_kind IN ('team', 'member'));

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind)
VALUES ('mttd26-m-julian-hackos', 'mttd26', 10035, 5026, 'Julian Hackos', 'Iron Panthers',
  '/tcg/members/julian-hackos.jpg', 'double_rare', 'member')
ON CONFLICT (id) DO NOTHING;

-- Renumber as 20261123020 does (Commons first, rarest last), with a rarity's member cards after
-- its team cards. Card ids stay the same, so nobody's binder changes.
UPDATE tcg_cards SET number = number + 10000 WHERE number < 10000;

UPDATE tcg_cards c
SET number = r.n
FROM (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY pack_id
      ORDER BY array_position(ARRAY['common', 'uncommon', 'rare', 'double_rare', 'ultra_rare'], rarity),
        card_kind = 'member', team_number, team_name
    ) AS n
  FROM tcg_cards
) r
WHERE c.id = r.id;
