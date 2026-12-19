-- New pull rates for the card packs: each card is 50% Common, 25% Uncommon, 15% Rare, 8% Epic and
-- 2% Legendary; a pack's extra Secret Rare is 0.08%, and a god pack is 0.4%. (The god pack's own
-- odds stay as they were.)
UPDATE tcg_packs
SET odds = odds || '{"common": 0.5, "uncommon": 0.25, "rare": 0.15, "double_rare": 0.08, "ultra_rare": 0.02, "secret_rare": 0.0008, "god_pack": 0.004}'::jsonb
WHERE id IN ('ip26', 'mttd26');
