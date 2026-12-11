-- Odds per card slot, like Pokemon TCG Pocket: the first cards in a pack are always Common, the
-- second-to-last is mostly Uncommon with a small shot at something better, and the last card is
-- the best one. A pack's odds.slots has one set of odds per card (the last one repeats); without
-- it every card rolls from the pack's odds as before. God packs and the Secret Rare are unchanged.
--
-- ip26 (5 cards): Common, Common, Common, then
--   4th: 80% Uncommon, 12.5% Rare, 7% Epic, 0.5% Legendary
--   5th: 30% Uncommon, 40% Rare, 28% Epic, 2% Legendary
-- mttd26 (3 cards): Common, then the same 4th and 5th cards.
-- (Per pack that keeps the expected Epics and Legendaries the same as the 7% / 0.5% per card before.)

UPDATE tcg_packs
SET odds = (odds - 'common' - 'uncommon' - 'rare' - 'double_rare' - 'ultra_rare')
  || jsonb_build_object('slots', '[{"common": 1}, {"common": 1}, {"common": 1}, {"uncommon": 0.8, "rare": 0.125, "double_rare": 0.07, "ultra_rare": 0.005}, {"uncommon": 0.3, "rare": 0.4, "double_rare": 0.28, "ultra_rare": 0.02}]'::jsonb)
WHERE id = 'ip26';

UPDATE tcg_packs
SET odds = (odds - 'common' - 'uncommon' - 'rare' - 'double_rare' - 'ultra_rare')
  || jsonb_build_object('slots', '[{"common": 1}, {"uncommon": 0.8, "rare": 0.125, "double_rare": 0.07, "ultra_rare": 0.005}, {"uncommon": 0.3, "rare": 0.4, "double_rare": 0.28, "ultra_rare": 0.02}]'::jsonb)
WHERE id = 'mttd26';

CREATE OR REPLACE FUNCTION public.open_tcg_pack(p_pack_id text, p_free boolean DEFAULT false)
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
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_pack FROM tcg_packs WHERE id = p_pack_id AND active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That pack isn''t available';
  END IF;

  -- Locked so two packs opened at once can't both spend the same points (or the same free pack)
  SELECT points, last_free_tcg_pack INTO v_points, v_last_free FROM game_profiles WHERE user_id = v_user FOR UPDATE;
  IF p_free THEN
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

GRANT EXECUTE ON FUNCTION public.open_tcg_pack(text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.open_tcg_pack(text, boolean) FROM PUBLIC, anon;
