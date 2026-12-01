-- ScouTCG AI: a computer opponent to play against. It plays seat 2 with a random 25-card deck
-- (any cards; robots don't repeat, other cards can, and more than 4 robots is allowed for now).
-- It decides everything on the server without seeing the player's hand or secret move: it picks
-- its playing robots when the match is made, and at the start of every round (after both players
-- draw and roll) it locks in its move: robot order (and a backup for a robot sitting out), member
-- cards for matchups, and which abilities to switch on with its batteries. The player's move then
-- resolves the round as usual.

ALTER TABLE tcg_matches DROP CONSTRAINT IF EXISTS tcg_matches_source_check;
ALTER TABLE tcg_matches ADD CONSTRAINT tcg_matches_source_check CHECK (source IN ('challenge', 'queue', 'ai'));
-- The AI's seat has no user
ALTER TABLE tcg_match_players ALTER COLUMN user_id DROP NOT NULL;

-- How much the AI wants to switch on an ability this round (0: not worth batteries)
CREATE OR REPLACE FUNCTION tcg_ai_ability_value(p_effect TEXT, p_last_round BOOLEAN, p_draw_pile INTEGER, p_their_hand INTEGER)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_effect
    WHEN 'halve_opponent_if_even' THEN 3
    WHEN 'cut_opponent_if_sum_over' THEN 2.5
    WHEN 'add_after_cap' THEN 2
    WHEN 'coin_cut_and_boost' THEN 2
    WHEN 'cannot_decrease' THEN 2
    WHEN 'coin_ignore_cuts' THEN 1
    WHEN 'sub_out_opponent' THEN CASE WHEN p_last_round THEN 0 ELSE 2 END
    WHEN 'draw_extra' THEN CASE WHEN p_last_round OR p_draw_pile = 0 THEN 0 ELSE 1.5 END
    WHEN 'ignore_opponent_member_cards' THEN CASE WHEN p_their_hand > 0 THEN 1 ELSE 0 END
    ELSE 0
  END;
$$;

-- Seats the AI in a match: a random deck, its opening hand, and its playing robots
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
  -- 25 random cards: every robot at most once, other cards any number of times
  SELECT array_agg(id) INTO v_deck FROM (
    SELECT id FROM (
      SELECT id FROM tcg_cards WHERE card_kind = 'team'
      UNION ALL
      SELECT c.id FROM tcg_cards c CROSS JOIN generate_series(1, 25) WHERE c.card_kind <> 'team'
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

-- The AI locks in its move for the current round
CREATE OR REPLACE FUNCTION tcg_ai_take_turn(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_last BOOLEAN;
  v_me tcg_match_players%ROWTYPE;
  v_them tcg_match_players%ROWTYPE;
  v_playing TEXT[];
  v_fielded TEXT[];
  v_backup TEXT;
  v_order TEXT[];
  v_matchups INTEGER;
  v_budget INTEGER;
  v_on TEXT[] := '{}';
  v_pick RECORD;
  v_hand TEXT[];
  v_plays JSONB := '[]';
  v_card TEXT;
  v_index INTEGER;
  i INTEGER;
BEGIN
  SELECT turn >= rounds INTO v_last FROM tcg_matches WHERE id = p_match;
  SELECT * INTO v_me FROM tcg_match_players WHERE match_id = p_match AND seat = 2;
  SELECT * INTO v_them FROM tcg_match_players WHERE match_id = p_match AND seat = 1;
  IF v_me.submission IS NOT NULL THEN
    RETURN;
  END IF;

  -- Fielded robots: the playing ones, with its best backup in for one sitting out
  v_playing := ARRAY(SELECT robot ->> 'card_id' FROM jsonb_array_elements(v_me.playing) robot);
  v_fielded := ARRAY(SELECT r FROM unnest(v_playing) r WHERE r IS DISTINCT FROM v_me.subbed_out);
  IF v_me.subbed_out IS NOT NULL THEN
    SELECT c.id INTO v_backup FROM unnest(v_me.robots) r JOIN tcg_cards c ON c.id = r
    WHERE NOT (r = ANY (v_playing))
    ORDER BY COALESCE(c.scoring_power, 0) DESC, random() LIMIT 1;
    IF v_backup IS NOT NULL THEN
      v_fielded := array_append(v_fielded, v_backup);
    END IF;
  END IF;
  v_matchups := LEAST(
    tcg_fielded_count(v_me.playing, v_me.robots, v_me.subbed_out),
    tcg_fielded_count(v_them.playing, v_them.robots, v_them.subbed_out)
  );

  -- Order: robots whose abilities are worth using go first (abilities only work in a matchup),
  -- then by scoring power, with a little luck so it isn't predictable
  v_order := ARRAY(
    SELECT r FROM unnest(v_fielded) r JOIN tcg_cards c ON c.id = r
    ORDER BY
      CASE WHEN c.ability IS NOT NULL AND (COALESCE(c.battery_cost, 0) = 0 OR tcg_ai_ability_value(c.ability ->> 'effect', v_last, cardinality(v_me.draw_pile), cardinality(v_them.hand)) > 0) THEN 1 ELSE 0 END DESC,
      COALESCE(c.scoring_power, 0) + random() * 2 DESC
  );

  -- Abilities: best value per battery first, while the batteries last
  v_budget := v_me.batteries;
  FOR v_pick IN
    SELECT c.id, c.battery_cost AS cost,
           tcg_ai_ability_value(c.ability ->> 'effect', v_last, cardinality(v_me.draw_pile), cardinality(v_them.hand)) AS value
    FROM unnest(v_order[1:v_matchups]) r JOIN tcg_cards c ON c.id = r
    WHERE c.ability IS NOT NULL AND COALESCE(c.battery_cost, 0) > 0
    ORDER BY tcg_ai_ability_value(c.ability ->> 'effect', v_last, cardinality(v_me.draw_pile), cardinality(v_them.hand)) / c.battery_cost DESC, random()
  LOOP
    IF v_pick.value > 0 AND v_pick.cost <= v_budget THEN
      v_on := array_append(v_on, v_pick.id);
      v_budget := v_budget - v_pick.cost;
    END IF;
  END LOOP;

  -- Member cards: one into each matchup while it has them (ones with abilities first)
  v_hand := ARRAY(SELECT h FROM unnest(v_me.hand) h JOIN tcg_cards c ON c.id = h WHERE c.card_kind = 'member' ORDER BY (c.ability IS NOT NULL) DESC, random());
  FOR i IN 1..v_matchups LOOP
    EXIT WHEN cardinality(v_hand) = 0;
    v_card := v_hand[1];
    v_hand := v_hand[2:];
    v_plays := v_plays || jsonb_build_array(jsonb_build_object('slot', i, 'card_id', v_card));
  END LOOP;

  UPDATE tcg_match_players
  SET submission = jsonb_build_object('order', to_jsonb(v_order), 'plays', v_plays, 'abilities', to_jsonb(v_on))
  WHERE match_id = p_match AND seat = 2;
END;
$$;

REVOKE ALL ON FUNCTION tcg_ai_take_seat(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tcg_ai_take_turn(UUID) FROM PUBLIC, anon, authenticated;

-- After anything changes an AI match (at the end of the transaction, once the new round's draws
-- and rolls are done), the AI moves if it hasn't yet this round
CREATE OR REPLACE FUNCTION tcg_ai_after_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (SELECT status FROM tcg_matches WHERE id = NEW.id) = 'active' THEN
    PERFORM tcg_ai_take_turn(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION tcg_ai_after_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tcg_ai_moves ON tcg_matches;
CREATE CONSTRAINT TRIGGER tcg_ai_moves
  AFTER UPDATE ON tcg_matches
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source = 'ai' AND NEW.status = 'active')
  EXECUTE FUNCTION tcg_ai_after_change();

-- Starts a match against the AI with one of your decks, lasting p_rounds rounds
CREATE OR REPLACE FUNCTION start_tcg_ai_match(p_deck_id UUID, p_rounds INTEGER)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_match UUID;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  INSERT INTO tcg_matches (source, status, player1, rounds) VALUES ('ai', 'setup', v_user, p_rounds) RETURNING id INTO v_match;
  PERFORM tcg_take_seat(v_match, 1::SMALLINT, v_user, p_deck_id);
  PERFORM tcg_ai_take_seat(v_match);
  RETURN v_match;
END;
$$;

-- A match as the caller sees it: their own cards, and only counts of the opponent's (their
-- playing robots show once both have chosen). Finished turns show both players' picks.
CREATE OR REPLACE FUNCTION get_tcg_match(p_match UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match tcg_matches%ROWTYPE;
  v_seat SMALLINT;
  v_me tcg_match_players%ROWTYPE;
  v_them tcg_match_players%ROWTYPE;
  v_opponent UUID;
BEGIN
  SELECT * INTO v_match FROM tcg_matches WHERE id = p_match;
  IF NOT FOUND OR auth.uid() IS NULL OR auth.uid() NOT IN (v_match.player1, COALESCE(v_match.player2, v_match.player1)) THEN
    RAISE EXCEPTION 'That match isn''t yours';
  END IF;
  v_seat := CASE WHEN auth.uid() = v_match.player1 THEN 1 ELSE 2 END;
  v_opponent := CASE WHEN v_seat = 1 THEN v_match.player2 ELSE v_match.player1 END;
  SELECT * INTO v_me FROM tcg_match_players WHERE match_id = p_match AND seat = v_seat;
  SELECT * INTO v_them FROM tcg_match_players WHERE match_id = p_match AND seat <> v_seat;

  RETURN jsonb_build_object(
    'id', v_match.id,
    'source', v_match.source,
    'status', v_match.status,
    'turn', v_match.turn,
    'rounds', v_match.rounds,
    -- Matchups this round (the player fielding fewer robots sets it)
    'matchups', CASE WHEN v_me.match_id IS NULL OR v_them.match_id IS NULL THEN NULL ELSE LEAST(
      tcg_fielded_count(v_me.playing, v_me.robots, v_me.subbed_out), tcg_fielded_count(v_them.playing, v_them.robots, v_them.subbed_out)) END,
    'my_seat', v_seat,
    'winner', v_match.winner,
    'finish_reason', v_match.finish_reason,
    'updated_at', v_match.updated_at,
    'me', CASE WHEN v_me.match_id IS NULL THEN NULL ELSE jsonb_build_object(
      'deck_name', v_me.deck_name,
      'robots', to_jsonb(v_me.robots),
      'playing', v_me.playing,
      'hand', to_jsonb(v_me.hand),
      'draw_count', cardinality(v_me.draw_pile),
      'discard', to_jsonb(v_me.discard),
      'score', v_me.score,
      'auto_score', v_me.auto_score,
      'members_played', v_me.members_played,
      'setup_done', v_me.setup_done,
      'submission', v_me.submission,
      'subbed_out', v_me.subbed_out,
      'batteries', v_me.batteries
    ) END,
    'opponent', CASE WHEN v_opponent IS NULL AND v_match.source <> 'ai' THEN NULL ELSE jsonb_build_object(
      'id', v_opponent,
      'name', CASE WHEN v_match.source = 'ai' THEN 'ScouTCG AI' ELSE (SELECT name FROM profiles WHERE id = v_opponent) END,
      'is_ai', v_match.source = 'ai',
      'avatar_url', (SELECT avatar_url FROM profiles WHERE id = v_opponent),
      'joined', v_them.match_id IS NOT NULL,
      'playing', CASE WHEN v_match.status IN ('active', 'finished') THEN v_them.playing ELSE NULL END,
      'robot_count', cardinality(v_them.robots),
      'hand_count', cardinality(v_them.hand),
      'draw_count', cardinality(v_them.draw_pile),
      'discard', to_jsonb(v_them.discard),
      'score', COALESCE(v_them.score, 0),
      'auto_score', COALESCE(v_them.auto_score, 0),
      'members_played', COALESCE(v_them.members_played, 0),
      'setup_done', COALESCE(v_them.setup_done, false),
      'submitted', v_them.submission IS NOT NULL,
      'subbed_out', v_them.subbed_out,
      -- Both rolls are public
      'batteries', v_them.batteries
    ) END,
    'turns', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('turn', t.turn, 'seat', t.seat, 'robot_order', to_jsonb(t.robot_order), 'plays', t.plays, 'points', t.points, 'effects', t.effects, 'robot_points', t.robot_points, 'batteries', t.batteries, 'abilities_used', to_jsonb(t.abilities_used)) ORDER BY t.turn, t.seat)
      FROM tcg_match_turns t WHERE t.match_id = p_match
    ), '[]'::jsonb)
  );
END;
$$;

-- The caller's matches, newest activity first, with whether they have something to do.
CREATE OR REPLACE FUNCTION list_my_tcg_matches()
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
      AND m.status NOT IN ('cancelled')
      -- Finished, declined matches only for a week
      AND (m.status NOT IN ('finished', 'declined') OR m.updated_at > now() - interval '7 days')
  ) matches;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['start_tcg_ai_match(UUID, INTEGER)', 'get_tcg_match(UUID)', 'list_my_tcg_matches()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END;
$$;
