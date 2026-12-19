-- Secret rares are never one of a pack's cards: each pack instead rolls once for an extra card
-- on the end, a secret rare. The chance is odds.secret_rare: 0.01% for a pack, 1% for a god pack
-- (god_pack_odds.secret_rare). Each regular card rolls from the other rarities, so Common gets its
-- 0.01% back (78.9%), and a god pack's cards are 70% Epic, 30% Legendary.

UPDATE tcg_packs
SET odds = odds
  || '{"common": 0.789, "secret_rare": 0.0001}'::jsonb
  || jsonb_build_object('god_pack_odds', '{"double_rare": 0.7, "ultra_rare": 0.3, "secret_rare": 0.01}'::jsonb)
WHERE odds ? 'god_pack_odds';

CREATE OR REPLACE FUNCTION public.open_tcg_pack(p_pack_id text)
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
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_pack FROM tcg_packs WHERE id = p_pack_id AND active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That pack isn''t available';
  END IF;

  -- Locked so two packs opened at once can't both spend the same points
  SELECT points INTO v_points FROM game_profiles WHERE user_id = v_user FOR UPDATE;
  IF v_points IS NULL OR v_points < v_pack.cost THEN
    RAISE EXCEPTION 'Not enough points. You need % but have %.', v_pack.cost, COALESCE(v_points, 0);
  END IF;
  UPDATE game_profiles SET points = points - v_pack.cost WHERE user_id = v_user
    RETURNING points INTO v_points;

  -- A god pack given to this user (by a developer) comes first, and is used up; otherwise the roll
  DELETE FROM tcg_granted_god_packs WHERE user_id = v_user AND v_pack.odds ? 'god_pack_odds' RETURNING true INTO v_god;
  v_god := COALESCE(v_god, false) OR (v_pack.odds ? 'god_pack_odds' AND random() < COALESCE((v_pack.odds ->> 'god_pack')::DOUBLE PRECISION, 0));
  v_odds := CASE WHEN v_god THEN v_pack.odds -> 'god_pack_odds' ELSE v_pack.odds END;

  FOR i IN 1..v_pack.cards_per_pack LOOP
    -- The rarity whose share of the odds the roll lands in (rarest last; never Secret Rare)
    v_roll := random();
    SELECT o.rarity INTO v_rarity
    FROM (
      SELECT r.rarity, SUM(COALESCE((v_odds ->> r.rarity)::numeric, 0)) OVER (ORDER BY r.ord) AS upto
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
