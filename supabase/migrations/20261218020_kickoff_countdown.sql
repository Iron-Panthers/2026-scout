-- 2026 Kickoff Countdown (Dec 19, 2026 – Jan 9, 2027, Pacific time): a daily login reward. Each
-- day someone opens the app during it, they get the next reward in line (day 1's on their first
-- day, day 2's on their second...), so with 22 days and 22 rewards, missing a day means never
-- reaching the last ones. Rewards are given here, on the server; the app only shows them
-- (src/config/kickoffCountdown.ts lists the same rewards; keep the two in step).
--
-- Also adds two kinds of credit to game profiles, used by the rewards:
--   free_crates      {"uncommon": 1}: Shop crates to open for free, by crate tier
--   bonus_tcg_packs  {"ip26": 1}: ScouTCG packs to open for free, by pack id (open_tcg_pack p_bonus)

ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS free_crates JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS bonus_tcg_packs JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS kickoff_countdown_claims (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Rewards claimed so far (the last one is day `days_claimed`'s)
  days_claimed INTEGER NOT NULL DEFAULT 0 CHECK (days_claimed BETWEEN 0 AND 22),
  -- The (Pacific) day of the last claim: one a day
  last_claim_day DATE,
  -- Day 14's card, still to be picked (pick_kickoff_card)
  card_pick_pending BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE kickoff_countdown_claims ENABLE ROW LEVEL SECURITY;
-- Written only by the functions below
DROP POLICY IF EXISTS "Users can view their own kickoff countdown" ON kickoff_countdown_claims;
CREATE POLICY "Users can view their own kickoff countdown"
  ON kickoff_countdown_claims FOR SELECT USING (auth.uid() = user_id);

-- Adds `amount` to a game profile's counter in a JSONB map (free_crates, bonus_tcg_packs)
CREATE OR REPLACE FUNCTION public.jsonb_count_add(p_map JSONB, p_key TEXT, p_amount INTEGER)
 RETURNS JSONB
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT COALESCE(p_map, '{}'::jsonb) || jsonb_build_object(p_key, GREATEST(0, COALESCE((p_map ->> p_key)::INTEGER, 0) + p_amount));
$function$;

-- Claims today's Kickoff Countdown reward for the signed-in user, if they haven't yet today.
-- Returns {active, day, new, card_pick_pending}: `day` is the latest reward they have (0 for
-- none), `new` whether it was just given now.
CREATE OR REPLACE FUNCTION public.claim_kickoff_countdown()
 RETURNS JSONB
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_today DATE := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_row kickoff_countdown_claims%ROWTYPE;
  v_day INTEGER;
  v_points INTEGER := 0;
  v_cosmetics TEXT[] := '{}';
  v_crate TEXT;
  v_pack TEXT;
  v_card TEXT;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  INSERT INTO kickoff_countdown_claims (user_id) VALUES (v_user) ON CONFLICT DO NOTHING;
  SELECT * INTO v_row FROM kickoff_countdown_claims WHERE user_id = v_user FOR UPDATE;

  IF v_today < DATE '2026-12-19' OR v_today > DATE '2027-01-09'
     OR v_row.last_claim_day = v_today OR v_row.days_claimed >= 22 THEN
    RETURN jsonb_build_object(
      'active', v_today BETWEEN DATE '2026-12-19' AND DATE '2027-01-09',
      'day', v_row.days_claimed, 'new', false, 'card_pick_pending', v_row.card_pick_pending);
  END IF;

  v_day := v_row.days_claimed + 1;
  CASE v_day
    WHEN 1 THEN v_cosmetics := ARRAY['decoration_snowman'];
    WHEN 2 THEN v_points := 100;
    WHEN 3 THEN v_crate := 'uncommon';
    WHEN 4 THEN v_points := 100;
    WHEN 5 THEN v_pack := 'ip26';
    WHEN 6 THEN v_points := 200;
    WHEN 7 THEN v_cosmetics := ARRAY['theme_blizzard', 'decoration_christmas_tree'];
    WHEN 8 THEN v_crate := 'rare';
    WHEN 9, 10 THEN v_points := 200;
    WHEN 11, 12 THEN v_points := 500;
    WHEN 13 THEN v_card := 'ip26-m-pranav-bajaj'; v_points := 500;
    WHEN 14 THEN NULL; -- a card of their choosing: card_pick_pending, below
    WHEN 15, 16, 17, 18, 19, 20, 21 THEN v_points := 1000;
    WHEN 22 THEN v_cosmetics := ARRAY['theme_chill_out'];
  END CASE;

  -- Their game profile, made if they don't have one yet
  INSERT INTO game_profiles (user_id) VALUES (v_user) ON CONFLICT (user_id) DO NOTHING;
  UPDATE game_profiles SET
    points = points + v_points,
    owned_cosmetics = ARRAY(SELECT DISTINCT unnest(owned_cosmetics || v_cosmetics)),
    free_crates = CASE WHEN v_crate IS NULL THEN free_crates ELSE jsonb_count_add(free_crates, v_crate, 1) END,
    bonus_tcg_packs = CASE WHEN v_pack IS NULL THEN bonus_tcg_packs ELSE jsonb_count_add(bonus_tcg_packs, v_pack, 1) END
  WHERE user_id = v_user;
  IF v_card IS NOT NULL THEN
    INSERT INTO user_tcg_cards (user_id, card_id, count) VALUES (v_user, v_card, 1)
      ON CONFLICT (user_id, card_id) DO UPDATE SET count = user_tcg_cards.count + 1;
  END IF;

  UPDATE kickoff_countdown_claims SET
    days_claimed = v_day,
    last_claim_day = v_today,
    card_pick_pending = card_pick_pending OR v_day = 14,
    updated_at = now()
  WHERE user_id = v_user
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('active', true, 'day', v_day, 'new', true, 'card_pick_pending', v_row.card_pick_pending);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_kickoff_countdown() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_kickoff_countdown() TO authenticated;

-- Day 14: the card they picked (any Common to Legendary card in a pack on sale; not a secret rare)
CREATE OR REPLACE FUNCTION public.pick_kickoff_card(p_card_id TEXT)
 RETURNS TEXT
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_pending BOOLEAN;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  SELECT card_pick_pending INTO v_pending FROM kickoff_countdown_claims WHERE user_id = v_user FOR UPDATE;
  IF NOT COALESCE(v_pending, false) THEN
    RAISE EXCEPTION 'You don''t have a card to pick';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM tcg_cards c JOIN tcg_packs p ON p.id = c.pack_id
    WHERE c.id = p_card_id AND p.active AND c.rarity IN ('common', 'uncommon', 'rare', 'double_rare', 'ultra_rare')
  ) THEN
    RAISE EXCEPTION 'That card can''t be picked';
  END IF;

  INSERT INTO user_tcg_cards (user_id, card_id, count) VALUES (v_user, p_card_id, 1)
    ON CONFLICT (user_id, card_id) DO UPDATE SET count = user_tcg_cards.count + 1;
  UPDATE kickoff_countdown_claims SET card_pick_pending = false, updated_at = now() WHERE user_id = v_user;
  RETURN p_card_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.pick_kickoff_card(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pick_kickoff_card(TEXT) TO authenticated;

-- open_tcg_pack, now also opening a bonus pack (p_bonus: one of game_profiles.bonus_tcg_packs for
-- this pack, e.g. the Kickoff Countdown's free Iron Panthers pack). Otherwise as before.
DROP FUNCTION IF EXISTS public.open_tcg_pack(text, boolean);
CREATE OR REPLACE FUNCTION public.open_tcg_pack(p_pack_id text, p_free boolean DEFAULT false, p_bonus boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_pack tcg_packs%ROWTYPE;
  v_points INTEGER;
  v_roll DOUBLE PRECISION;
  v_rarity TEXT;
  v_card TEXT;
  v_new BOOLEAN;
  v_cards JSONB := '[]'::jsonb;
  -- A god pack (rolled once per pack), and the odds its cards roll from
  v_god BOOLEAN;
  v_odds JSONB;
  -- The odds the current card rolls from (its slot's, when the pack has odds per slot)
  v_slot_odds JSONB;
  -- The last day this user opened a free pack
  v_last_free DATE;
  -- Bonus packs they have, by pack id
  v_bonus JSONB;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_pack FROM tcg_packs WHERE id = p_pack_id AND active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That pack isn''t available';
  END IF;

  -- Locked so two packs opened at once can't both spend the same points (or the same free pack)
  SELECT points, last_free_tcg_pack, bonus_tcg_packs INTO v_points, v_last_free, v_bonus
    FROM game_profiles WHERE user_id = v_user FOR UPDATE;
  IF p_bonus THEN
    -- A bonus pack of this pack, used up
    IF COALESCE((v_bonus ->> p_pack_id)::INTEGER, 0) < 1 THEN
      RAISE EXCEPTION 'You don''t have a free % pack', v_pack.name;
    END IF;
    UPDATE game_profiles SET bonus_tcg_packs = jsonb_count_add(bonus_tcg_packs, p_pack_id, -1) WHERE user_id = v_user;
  ELSIF p_free THEN
    -- The day's free pack: one a day (Pacific time), whichever pack it's spent on
    IF v_points IS NULL THEN
      RAISE EXCEPTION 'No game profile yet';
    END IF;
    IF v_last_free IS NOT NULL AND v_last_free >= tcg_free_pack_day() THEN
      RAISE EXCEPTION 'You''ve already opened today''s free pack. Come back tomorrow!';
    END IF;
    UPDATE game_profiles SET last_free_tcg_pack = tcg_free_pack_day() WHERE user_id = v_user;
  ELSE
    IF v_points IS NULL OR v_points < v_pack.cost THEN
      RAISE EXCEPTION 'Not enough points. You need % but have %.', v_pack.cost, COALESCE(v_points, 0);
    END IF;
    UPDATE game_profiles SET points = points - v_pack.cost WHERE user_id = v_user
      RETURNING points INTO v_points;
  END IF;

  -- A god pack given to this user (by a developer) comes first, and is used up; otherwise the roll
  DELETE FROM tcg_granted_god_packs WHERE user_id = v_user AND v_pack.odds ? 'god_pack_odds' RETURNING true INTO v_god;
  v_god := COALESCE(v_god, false) OR (v_pack.odds ? 'god_pack_odds' AND random() < COALESCE((v_pack.odds ->> 'god_pack')::DOUBLE PRECISION, 0));
  v_odds := CASE WHEN v_god THEN v_pack.odds -> 'god_pack_odds' ELSE v_pack.odds END;

  FOR i IN 1..v_pack.cards_per_pack LOOP
    -- Each card's place in the pack can have its own odds (odds.slots, one per card, the last
    -- one repeating); a god pack's cards all roll from its own
    v_slot_odds := CASE
      WHEN jsonb_typeof(v_odds -> 'slots') = 'array' AND jsonb_array_length(v_odds -> 'slots') > 0
        THEN v_odds -> 'slots' -> (LEAST(i, jsonb_array_length(v_odds -> 'slots')) - 1)
      ELSE v_odds
    END;
    -- The rarity whose share of the odds the roll lands in (rarest last; never Secret Rare)
    v_roll := random();
    SELECT o.rarity INTO v_rarity
    FROM (
      SELECT r.rarity, SUM(COALESCE((v_slot_odds ->> r.rarity)::numeric, 0)) OVER (ORDER BY r.ord) AS upto
      FROM (VALUES ('common', 1), ('uncommon', 2), ('rare', 3), ('double_rare', 4), ('ultra_rare', 5)) r(rarity, ord)
    ) o
    WHERE v_roll < o.upto
    ORDER BY o.upto
    LIMIT 1;

    SELECT id INTO v_card FROM tcg_cards
      WHERE pack_id = p_pack_id AND rarity = COALESCE(v_rarity, CASE WHEN v_god THEN 'double_rare' ELSE 'common' END)
      ORDER BY random() LIMIT 1;
    IF v_card IS NULL THEN
      -- Nothing of that rarity in this set: any card (in a god pack, any Epic or Legendary)
      SELECT id INTO v_card FROM tcg_cards
        WHERE pack_id = p_pack_id AND (NOT v_god OR rarity IN ('double_rare', 'ultra_rare'))
        ORDER BY random() LIMIT 1;
    END IF;
    IF v_card IS NULL THEN
      RAISE EXCEPTION 'That pack has no cards yet';
    END IF;

    INSERT INTO user_tcg_cards (user_id, card_id, count) VALUES (v_user, v_card, 1)
      ON CONFLICT (user_id, card_id) DO UPDATE SET count = user_tcg_cards.count + 1
      RETURNING (xmax = 0) INTO v_new;

    v_cards := v_cards || jsonb_build_object('card_id', v_card, 'is_new', v_new);
    v_card := NULL;
  END LOOP;

  -- Then, by its own chance (odds.secret_rare, or the god pack's), an extra card on the end: a secret rare
  IF random() < COALESCE((v_odds ->> 'secret_rare')::DOUBLE PRECISION, 0) THEN
    SELECT id INTO v_card FROM tcg_cards WHERE rarity = 'secret_rare' ORDER BY random() LIMIT 1;
    IF v_card IS NOT NULL THEN
      INSERT INTO user_tcg_cards (user_id, card_id, count) VALUES (v_user, v_card, 1)
        ON CONFLICT (user_id, card_id) DO UPDATE SET count = user_tcg_cards.count + 1
        RETURNING (xmax = 0) INTO v_new;
      v_cards := v_cards || jsonb_build_object('card_id', v_card, 'is_new', v_new);
    END IF;
  END IF;

  RETURN jsonb_build_object('points', v_points, 'cards', v_cards, 'god_pack', v_god);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.open_tcg_pack(text, boolean, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.open_tcg_pack(text, boolean, boolean) FROM PUBLIC, anon;
