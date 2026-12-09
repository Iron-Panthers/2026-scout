-- One effect per card at a time: the one equipped (of those unlocked) is the one that plays.
-- equipped_effect is 'sparkle', 'glimmer' or 'slam'; null means the latest one unlocked.
-- Unlocking an effect equips it.

ALTER TABLE user_tcg_cards ADD COLUMN IF NOT EXISTS equipped_effect TEXT;

CREATE OR REPLACE FUNCTION public.equip_tcg_card_effect(p_card_id text, p_effect text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_level SMALLINT;
  v_needs SMALLINT := array_position(ARRAY['sparkle', 'glimmer', 'slam'], p_effect);
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_needs IS NULL THEN
    RAISE EXCEPTION 'That effect doesn''t exist';
  END IF;
  SELECT effect_level INTO v_level FROM user_tcg_cards WHERE user_id = v_user AND card_id = p_card_id FOR UPDATE;
  IF v_level IS NULL THEN
    RAISE EXCEPTION 'You don''t have that card';
  END IF;
  IF v_level < v_needs THEN
    RAISE EXCEPTION 'That effect isn''t unlocked yet';
  END IF;
  UPDATE user_tcg_cards SET equipped_effect = p_effect WHERE user_id = v_user AND card_id = p_card_id;
  RETURN jsonb_build_object('equipped_effect', p_effect);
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
  v_effect TEXT;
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
  -- 3 duplicates, keeping the one copy
  IF v_count < 4 THEN
    RAISE EXCEPTION 'You need 3 duplicates to upgrade (you have %)', v_count - 1;
  END IF;

  -- The new effect is equipped
  v_effect := (ARRAY['sparkle', 'glimmer', 'slam'])[v_level + 1];
  UPDATE user_tcg_cards SET count = count - 3, effect_level = effect_level + 1, equipped_effect = v_effect
    WHERE user_id = v_user AND card_id = p_card_id
    RETURNING count, effect_level INTO v_count, v_level;

  RETURN jsonb_build_object('count', v_count, 'effect_level', v_level, 'equipped_effect', v_effect);
END;
$function$;

REVOKE ALL ON FUNCTION public.equip_tcg_card_effect(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equip_tcg_card_effect(text, text) TO authenticated;
