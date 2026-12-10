-- Lower Epic to 7% and Legendary to 0.5% per card, with the difference going to Common (52.5%)
UPDATE tcg_packs
SET odds = odds || '{"common": 0.525, "double_rare": 0.07, "ultra_rare": 0.005}'::jsonb
WHERE id IN ('ip26', 'mttd26');
