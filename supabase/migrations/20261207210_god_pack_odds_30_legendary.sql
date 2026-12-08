-- God packs: each card is 69% Epic, 30% Legendary and 1% Secret Rare (were 89/10/1).
UPDATE tcg_packs
SET odds = jsonb_set(odds, '{god_pack_odds}', '{"double_rare": 0.69, "ultra_rare": 0.3, "secret_rare": 0.01}'::jsonb)
WHERE odds ? 'god_pack_odds';
