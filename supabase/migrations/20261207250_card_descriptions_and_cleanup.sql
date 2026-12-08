-- Item cards get a proper `description` column for the short text on their strip (e.g. "Gamepiece
-- from REBUILT (2026)"), instead of keeping it in `location`, which is now only the location of a
-- team or member card's team.
ALTER TABLE tcg_cards ADD COLUMN IF NOT EXISTS description TEXT;

UPDATE tcg_cards
SET description = location, location = NULL
WHERE card_kind = 'tool' AND location IS NOT NULL;

-- The copy of every card's ability saved when abilities were cleared (20261130070) isn't needed any more
DROP TABLE IF EXISTS tcg_card_abilities_backup;
