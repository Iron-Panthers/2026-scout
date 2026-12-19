-- Card effects cost 3 duplicates each now (was 5); one copy is still always kept.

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
  -- 3 duplicates, keeping the one copy
  IF v_count < 4 THEN
    RAISE EXCEPTION 'You need 3 duplicates to upgrade (you have %)', v_count - 1;
  END IF;

  UPDATE user_tcg_cards SET count = count - 3, effect_level = effect_level + 1
    WHERE user_id = v_user AND card_id = p_card_id
    RETURNING count, effect_level INTO v_count, v_level;

  RETURN jsonb_build_object('count', v_count, 'effect_level', v_level);
END;
$function$;
