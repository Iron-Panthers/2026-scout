-- Dev mode can play the ScouTCG AI. Dev mode's cards and decks live in the browser sandbox, so a
-- developer starts the match with the sandbox deck's cards: the deck rules are checked but not
-- whether the account owns the cards. These matches are marked sandbox and listed apart from
-- real ones (list_my_tcg_matches(true)); they play exactly like any AI match.

ALTER TABLE tcg_matches ADD COLUMN IF NOT EXISTS sandbox BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION start_tcg_ai_sandbox_match(p_card_ids TEXT[], p_rounds INTEGER)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_match UUID;
  v_robots TEXT[];
  v_pile TEXT[];
BEGIN
  IF v_user IS NULL OR NOT is_developer() THEN
    RAISE EXCEPTION 'Only developers can play sandbox matches';
  END IF;
  IF p_card_ids IS NULL OR EXISTS (SELECT 1 FROM unnest(p_card_ids) AS d(card_id) WHERE NOT EXISTS (SELECT 1 FROM tcg_cards c WHERE c.id = d.card_id)) THEN
    RAISE EXCEPTION 'Some cards in that deck don''t exist';
  END IF;
  SELECT COALESCE(array_agg(id), '{}') INTO v_robots FROM unnest(p_card_ids) id JOIN tcg_cards c USING (id) WHERE c.card_kind = 'team';
  IF cardinality(v_robots) < 1 OR cardinality(v_robots) > 4 THEN
    RAISE EXCEPTION 'A deck needs 1 to 4 robot cards';
  END IF;
  IF (SELECT count(DISTINCT r) FROM unnest(v_robots) r) < cardinality(v_robots) THEN
    RAISE EXCEPTION 'A deck can''t have the same robot more than once';
  END IF;
  IF cardinality(p_card_ids) > 25 OR (tcg_full_deck_required() AND cardinality(p_card_ids) <> 25) THEN
    RAISE EXCEPTION 'A deck must have exactly 25 cards';
  END IF;
  SELECT COALESCE(array_agg(id ORDER BY random()), '{}') INTO v_pile FROM unnest(p_card_ids) id JOIN tcg_cards c USING (id) WHERE c.card_kind <> 'team';

  INSERT INTO tcg_matches (source, status, player1, rounds, sandbox) VALUES ('ai', 'setup', v_user, p_rounds, true) RETURNING id INTO v_match;
  INSERT INTO tcg_match_players (match_id, seat, user_id, deck_name, robots, draw_pile, hand)
  VALUES (v_match, 1, v_user, 'Sandbox deck', v_robots, v_pile[4:], v_pile[1:3]);
  PERFORM tcg_ai_take_seat(v_match);
  RETURN v_match;
END;
$$;

DROP FUNCTION IF EXISTS list_my_tcg_matches();

-- The caller's matches, newest activity first, with whether they have something to do. p_sandbox:
-- dev mode's sandbox matches instead of real ones.
CREATE OR REPLACE FUNCTION list_my_tcg_matches(p_sandbox BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(match_row ORDER BY (match_row ->> 'updated_at') DESC), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'id', m.id,
      'source', m.source,
      'status', m.status,
      'turn', m.turn,
      'rounds', m.rounds,
      'my_seat', CASE WHEN m.player1 = auth.uid() THEN 1 ELSE 2 END,
      'winner', m.winner,
      'finish_reason', m.finish_reason,
      'updated_at', m.updated_at,
      'opponent_id', o.id,
      'opponent_name', CASE WHEN m.source = 'ai' THEN 'ScouTCG AI' ELSE o.name END,
      'my_score', me.score,
      'opponent_score', them.score,
      'my_turn', CASE
        WHEN m.status = 'challenge' THEN m.player2 = auth.uid()
        WHEN m.status = 'setup' THEN NOT COALESCE(me.setup_done, false)
        WHEN m.status = 'active' THEN me.submission IS NULL
        ELSE false
      END
    ) AS match_row
    FROM tcg_matches m
    LEFT JOIN profiles o ON o.id = CASE WHEN m.player1 = auth.uid() THEN m.player2 ELSE m.player1 END
    LEFT JOIN tcg_match_players me ON me.match_id = m.id AND me.user_id = auth.uid()
    LEFT JOIN tcg_match_players them ON them.match_id = m.id AND them.user_id <> auth.uid()
    WHERE auth.uid() IN (m.player1, m.player2)
      AND m.sandbox = p_sandbox
      AND m.status NOT IN ('cancelled')
      -- Finished, declined matches only for a week
      AND (m.status NOT IN ('finished', 'declined') OR m.updated_at > now() - interval '7 days')
  ) matches;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['start_tcg_ai_sandbox_match(TEXT[], INTEGER)', 'list_my_tcg_matches(BOOLEAN)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END;
$$;
