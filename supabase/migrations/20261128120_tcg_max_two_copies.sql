-- A deck can hold at most 2 copies of any non-robot card (robots stay at 1). Checked when a deck
-- takes a seat in a match: a trigger on tcg_match_players covers every way in (challenge, queue,
-- AI match, sandbox match). Non-robot cards are exactly what's in the draw pile and hand then.
-- The AI's random deck now follows the same cap.

CREATE OR REPLACE FUNCTION tcg_check_copies()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_bad TEXT;
BEGIN
  SELECT c.team_name INTO v_bad
  FROM unnest(COALESCE(NEW.draw_pile, '{}') || COALESCE(NEW.hand, '{}')) id
  JOIN tcg_cards c USING (id)
  WHERE c.card_kind <> 'team'
  GROUP BY c.id, c.team_name
  HAVING count(*) > 2
  LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '"%" has more than 2 copies of %', NEW.deck_name, v_bad;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tcg_check_copies ON tcg_match_players;
CREATE TRIGGER tcg_check_copies BEFORE INSERT ON tcg_match_players FOR EACH ROW EXECUTE FUNCTION tcg_check_copies();

CREATE OR REPLACE FUNCTION tcg_ai_take_seat(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deck TEXT[];
  v_robots TEXT[];
  v_pile TEXT[];
  v_playing JSONB;
BEGIN
  -- 25 random cards: every robot at most once, other cards at most twice
  SELECT array_agg(id) INTO v_deck FROM (
    SELECT id FROM (
      SELECT id FROM tcg_cards WHERE card_kind = 'team'
      UNION ALL
      SELECT c.id FROM tcg_cards c CROSS JOIN generate_series(1, 2) WHERE c.card_kind <> 'team'
    ) pool
    ORDER BY random()
    LIMIT 25
  ) picked;

  SELECT COALESCE(array_agg(id), '{}') INTO v_robots FROM unnest(v_deck) id JOIN tcg_cards c USING (id) WHERE c.card_kind = 'team';
  SELECT COALESCE(array_agg(id ORDER BY random()), '{}') INTO v_pile FROM unnest(v_deck) id JOIN tcg_cards c USING (id) WHERE c.card_kind <> 'team';

  -- Its 3 best robots (scoring power, a bit for an ability, and a little luck)
  SELECT jsonb_agg(jsonb_build_object('card_id', id, 'active', true)) INTO v_playing FROM (
    SELECT c.id FROM unnest(v_robots) r JOIN tcg_cards c ON c.id = r
    ORDER BY COALESCE(c.scoring_power, 0) + CASE WHEN c.ability IS NOT NULL THEN 1.5 ELSE 0 END + random() * 2 DESC
    LIMIT 3
  ) best;

  INSERT INTO tcg_match_players (match_id, seat, user_id, deck_name, robots, playing, draw_pile, hand, setup_done)
  VALUES (p_match, 2, NULL, 'AI deck', v_robots, v_playing, v_pile[4:], v_pile[1:3], true);
END;
$$;
