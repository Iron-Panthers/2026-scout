-- Half as many Epics and Legendaries per pack: their odds in the 4th and 5th cards (ip26) / 2nd and
-- 3rd (mttd26) are halved, with the difference going to Uncommon.
--   4th: 83.75% Uncommon, 12.5% Rare, 3.5% Epic, 0.25% Legendary
--   5th: 45% Uncommon, 40% Rare, 14% Epic, 1% Legendary
UPDATE tcg_packs
SET odds = jsonb_set(
  jsonb_set(odds, ARRAY['slots', (jsonb_array_length(odds -> 'slots') - 2)::text],
    '{"uncommon": 0.8375, "rare": 0.125, "double_rare": 0.035, "ultra_rare": 0.0025}'::jsonb),
  ARRAY['slots', (jsonb_array_length(odds -> 'slots') - 1)::text],
  '{"uncommon": 0.45, "rare": 0.4, "double_rare": 0.14, "ultra_rare": 0.01}'::jsonb)
WHERE id IN ('ip26', 'mttd26');
