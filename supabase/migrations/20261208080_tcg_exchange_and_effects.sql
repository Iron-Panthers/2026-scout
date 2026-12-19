-- The card page: exchanging copies of a card for points, and upgrading a card with effects.
--
-- Exchange: any number of copies, for points by rarity (Common 10, Uncommon 30, Rare 100,
-- Epic 300, Legendary 1,000, Secret Rare 10,000 each). Exchanging the last copy takes the card
-- out of the binder (and its effects with it).
--
-- Upgrade: 5 duplicates (always keeping one copy) unlock the card's next effect, in order:
-- Sparkle, Glimmer, then Slam. user_tcg_cards.effect_level is how many are unlocked (0 to 3);
-- they all play when the card is played.

ALTER TABLE user_tcg_cards ADD COLUMN IF NOT EXISTS effect_level SMALLINT NOT NULL DEFAULT 0;

-- Points one copy of a card of this rarity exchanges for
CREATE OR REPLACE FUNCTION public.tcg_exchange_value(p_rarity text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_rarity
    WHEN 'common' THEN 10
    WHEN 'uncommon' THEN 30
    WHEN 'rare' THEN 100
    WHEN 'double_rare' THEN 300
    WHEN 'ultra_rare' THEN 1000
    WHEN 'secret_rare' THEN 10000
    ELSE 0
  END;
$function$;

CREATE OR REPLACE FUNCTION public.exchange_tcg_cards(p_card_id text, p_amount integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_count INTEGER;
  v_value INTEGER;
  v_points INTEGER;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_amount IS NULL OR p_amount < 1 THEN
    RAISE EXCEPTION 'Pick how many to exchange';
  END IF;

  SELECT tcg_exchange_value(rarity) INTO v_value FROM tcg_cards WHERE id = p_card_id;
  IF v_value IS NULL THEN
    RAISE EXCEPTION 'That card doesn''t exist';
  END IF;

  -- Locked so two exchanges at once can't both spend the same copies
  SELECT count INTO v_count FROM user_tcg_cards WHERE user_id = v_user AND card_id = p_card_id FOR UPDATE;
  IF v_count IS NULL OR v_count < p_amount THEN
    RAISE EXCEPTION 'You only have % of that card', COALESCE(v_count, 0);
  END IF;

  IF v_count = p_amount THEN
    DELETE FROM user_tcg_cards WHERE user_id = v_user AND card_id = p_card_id;
  ELSE
    UPDATE user_tcg_cards SET count = count - p_amount WHERE user_id = v_user AND card_id = p_card_id;
  END IF;

  UPDATE game_profiles SET points = points + v_value * p_amount WHERE user_id = v_user
    RETURNING points INTO v_points;
  IF v_points IS NULL THEN
    RAISE EXCEPTION 'No game profile yet';
  END IF;

  RETURN jsonb_build_object('points', v_points, 'count', v_count - p_amount);
END;
$function$;

CREATE OR REPLACE FUNCTION public.upgrade_tcg_card(p_card_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_count INTEGER;
  v_level SMALLINT;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT count, effect_level INTO v_count, v_level
    FROM user_tcg_cards WHERE user_id = v_user AND card_id = p_card_id FOR UPDATE;
  IF v_count IS NULL THEN
    RAISE EXCEPTION 'You don''t have that card';
  END IF;
  IF v_level >= 3 THEN
    RAISE EXCEPTION 'That card has every effect already';
  END IF;
  -- 5 duplicates, keeping the one copy
  IF v_count < 6 THEN
    RAISE EXCEPTION 'You need 5 duplicates to upgrade (you have %)', v_count - 1;
  END IF;

  UPDATE user_tcg_cards SET count = count - 5, effect_level = effect_level + 1
    WHERE user_id = v_user AND card_id = p_card_id
    RETURNING count, effect_level INTO v_count, v_level;

  RETURN jsonb_build_object('count', v_count, 'effect_level', v_level);
END;
$function$;

REVOKE ALL ON FUNCTION public.exchange_tcg_cards(text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upgrade_tcg_card(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exchange_tcg_cards(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upgrade_tcg_card(text) TO authenticated;
