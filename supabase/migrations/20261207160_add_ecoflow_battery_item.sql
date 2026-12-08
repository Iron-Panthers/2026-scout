-- A new epic item in the Iron Panthers pack (ip26): the Ecoflow Battery (stored as card_kind 'tool', like every item). No
-- ability for now (abilities are cleared; see 20261130070): it can be put on a robot like any
-- item, and stays there.

INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES ('ip26-t-ecoflow-battery', 'ip26', 20050, 0, 'Ecoflow Battery', NULL, '/tcg/tools/ecoflow-battery.jpg', 'double_rare', 'tool', NULL, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- Renumber the set (Commons first; within a rarity, team cards, then member cards (members
-- before mentors), then items); card ids stay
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
