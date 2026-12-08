-- The mentor cards Mark Noworolski and Larry Zitnick go by their first names: "Mark" and "Larry".
-- Card ids (and photos) stay.
UPDATE tcg_cards SET team_name = 'Mark' WHERE id = 'ip26-m-mark-noworolski';
UPDATE tcg_cards SET team_name = 'Larry' WHERE id = 'ip26-m-larry-zitnick';

-- Renumber each set (names sort within a rarity, so the new names can move them); card ids stay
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
