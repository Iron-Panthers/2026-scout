-- God packs are rarer: 0.08% of 2026 Madtown Throwdown packs (was 0.5%). What's in one is unchanged
-- (90% Epic, 10% Legendary per card).
UPDATE tcg_packs SET odds = jsonb_set(odds, '{god_pack}', '0.0008') WHERE id = 'mttd26';
