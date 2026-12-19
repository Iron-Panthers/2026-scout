-- 2026 Madtown Throwdown robots' scoring powers (2813 Gear Heads not set yet: it scores 0).
UPDATE tcg_cards c
SET scoring_power = p.power
FROM (VALUES
  (4414, 10),
  (254, 9),
  (581, 8), (5940, 8),
  (1323, 7), (841, 7),
  (1678, 6), (971, 6), (4698, 6),
  (2073, 5), (5026, 5), (1868, 5), (8033, 5),
  (973, 4), (1538, 4), (7421, 4), (4635, 4),
  (2135, 3), (3970, 3), (5817, 3), (5924, 3), (7419, 3),
  (114, 2), (649, 2), (1671, 2), (3256, 2),
  (6305, 1), (6619, 1), (6657, 1), (8048, 1), (8768, 1), (9470, 1), (9584, 1)
) AS p(team_number, power)
WHERE c.pack_id = 'mttd26' AND c.card_kind = 'team' AND c.team_number = p.team_number;
