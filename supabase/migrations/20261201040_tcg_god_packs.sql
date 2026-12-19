-- God packs: each pack opened has a chance (its odds' "god_pack", 0.5% for 2026 Madtown
-- Throwdown) to be a god pack, holding only Epic and Legendary cards. In a god pack each card
-- rolls its rarity from "god_pack_odds" (90% Epic, 10% Legendary) instead of the usual odds.
-- open_tcg_pack says whether it was one ("god_pack"), and the app opens it with its own
-- animation. Like the rest of the odds, these stay hidden from players.

UPDATE tcg_packs
SET odds = odds || '{"god_pack": 0.005, "god_pack_odds": {"double_rare": 0.9, "ultra_rare": 0.1}}'::jsonb
WHERE id = 'mttd26';

CREATE OR REPLACE FUNCTION open_tcg_pack(p_pack_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  v_god := v_pack.odds ? 'god_pack_odds' AND random() < COALESCE((v_pack.odds ->> 'god_pack')::DOUBLE PRECISION, 0);
  v_odds := CASE WHEN v_god THEN v_pack.odds -> 'god_pack_odds' ELSE v_pack.odds END;

  FOR i IN 1..v_pack.cards_per_pack LOOP
    -- The rarity whose share of the odds the roll lands in (rarest last)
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

  RETURN jsonb_build_object('points', v_points, 'cards', v_cards, 'god_pack', v_god);
END;
$$;

REVOKE ALL ON FUNCTION open_tcg_pack(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION open_tcg_pack(TEXT) TO authenticated;
