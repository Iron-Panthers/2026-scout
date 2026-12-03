-- Clears every card's ability for now: its name, text, effect and battery cost. Everything else
-- about the cards (names, photos, rarity, scoring power, numbers) stays. With no abilities, robot,
-- member and tool cards just play for their scoring power (member cards and tools can still be
-- attached; they do nothing).
--
-- The abilities are kept in tcg_card_abilities_backup so they can be put back with:
--   UPDATE tcg_cards c SET ability_name = b.ability_name, ability_text = b.ability_text,
--     ability = b.ability, battery_cost = b.battery_cost
--   FROM tcg_card_abilities_backup b WHERE c.id = b.card_id;

CREATE TABLE IF NOT EXISTS tcg_card_abilities_backup (
  card_id TEXT PRIMARY KEY REFERENCES tcg_cards (id) ON DELETE CASCADE,
  ability_name TEXT,
  ability_text TEXT,
  ability JSONB,
  battery_cost INTEGER,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE tcg_card_abilities_backup ENABLE ROW LEVEL SECURITY;

INSERT INTO tcg_card_abilities_backup (card_id, ability_name, ability_text, ability, battery_cost)
SELECT id, ability_name, ability_text, ability, battery_cost FROM tcg_cards
WHERE ability_name IS NOT NULL OR ability_text IS NOT NULL OR ability IS NOT NULL OR battery_cost IS NOT NULL
ON CONFLICT (card_id) DO NOTHING;

UPDATE tcg_cards SET ability_name = NULL, ability_text = NULL, ability = NULL, battery_cost = NULL;
