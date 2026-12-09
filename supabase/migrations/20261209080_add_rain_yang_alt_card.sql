-- Rain Yang (alternate art): a Legendary member card in the Iron Panthers pack (ip26). It's the
-- same person as the existing Rain Yang card (mttd26-m-rain-yang) with a different photo, and a
-- card of its own everywhere: its own id, number, copies, upgrades and deck slot. No ability for
-- now (abilities are cleared; see 20261130070).

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability, is_mentor)
VALUES ('ip26-m-rain-yang-alt', 'ip26', 20076, 5026, 'Rain Yang', 'Iron Panthers', '/tcg/members/rain-yang-alt.jpg', 'ultra_rare', 'member', NULL, NULL, NULL, false)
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
