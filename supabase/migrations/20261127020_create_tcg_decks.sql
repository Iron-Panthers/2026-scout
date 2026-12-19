-- ScouTCG decks: the cards a player takes into a match, built on the ScouTCG page's Decks tab.
-- card_ids lists one entry per copy (a card twice is two copies). The deck rules (size, robot
-- count, no duplicate robots, only cards you own) are checked by the app now and will be checked
-- again on the server when a match starts, since a binder can change after a deck is saved.
CREATE TABLE IF NOT EXISTS tcg_decks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  card_ids TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(card_ids) <= 25),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tcg_decks_user_idx ON tcg_decks (user_id);

ALTER TABLE tcg_decks ENABLE ROW LEVEL SECURITY;

-- Decks are your own: nobody else can see what you're bringing to a match
DROP POLICY IF EXISTS "Users manage their own decks" ON tcg_decks;
CREATE POLICY "Users manage their own decks" ON tcg_decks FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION touch_tcg_deck() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tcg_decks_touch ON tcg_decks;
CREATE TRIGGER tcg_decks_touch BEFORE UPDATE ON tcg_decks FOR EACH ROW EXECUTE FUNCTION touch_tcg_deck();
