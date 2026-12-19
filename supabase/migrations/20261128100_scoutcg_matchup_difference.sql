-- Matchups decide the points: in each matchup, each robot compares its scoring power (after
-- every effect, before Auto doubling) with the robot it's matched against, and adds only the
-- difference it wins by. The lower robot adds nothing; a tie adds nothing for either. A robot
-- that's unmatched adds its whole scoring power. Auto still doubles the round's points.

-- What each robot added this round (before Auto doubling), by card id; robot_points stays each
-- robot's scoring power after effects
ALTER TABLE tcg_match_turns ADD COLUMN IF NOT EXISTS robot_scored JSONB NOT NULL DEFAULT '{}';

-- Ends the current turn once both players have submitted: works out every robot's scoring power
-- matchup by matchup, then what it adds (the difference over its opponent) (see the rulings above), plays the cards, scores, and either finishes the
-- match (after its last round) or sets up the next round (sitting out, extra draws, both draw,
-- both roll batteries). Abilities only work if switched on (see tcg_ability_on).
CREATE OR REPLACE FUNCTION tcg_resolve_turn(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_turn INTEGER;
  v_last BOOLEAN;
  v_multiplier INTEGER;
  v_matchups INTEGER;
  -- What each seat's cards did, and each seat's robot points, by seat
  v_events JSONB := '{"1": [], "2": []}';
  v_values JSONB := '{"1": {}, "2": {}}';
  -- What each robot adds: the difference over its opponent in its matchup (its whole power if unmatched)
  v_scored JSONB := '{"1": {}, "2": {}}';
  v_mine NUMERIC;
  v_theirs NUMERIC;
  -- Dominate!!! flips (by "seat:card id"), next round's sit-outs and extra draws (by seat)
  v_flips JSONB := '{}';
  v_subs JSONB := '{}';
  v_extra_draws JSONB := '{"1": 0, "2": 0}';
  v_seat INTEGER;
  v_opp INTEGER;
  v_me tcg_match_players;
  v_them tcg_match_players;
  v_order TEXT[];
  v_their_order TEXT[];
  i INTEGER;
  k INTEGER;
  x tcg_cards%ROWTYPE;
  y tcg_cards%ROWTYPE;
  v_px NUMERIC;
  v_py NUMERIC;
  v_value NUMERIC;
  v_y_active BOOLEAN;
  v_protected BOOLEAN;
  v_heads BOOLEAN;
  v_cuts JSONB;
  v_cut JSONB;
  v_member tcg_cards%ROWTYPE;
  v_member_id TEXT;
  v_percent INTEGER;
  v_cap NUMERIC;
  v_player tcg_match_players%ROWTYPE;
  v_hand TEXT[];
  v_discard TEXT[];
  v_card TEXT;
  v_index INTEGER;
  v_members INTEGER;
  v_points NUMERIC(6, 1);
  p1 tcg_match_players%ROWTYPE;
  p2 tcg_match_players%ROWTYPE;
  v_winner TEXT;
BEGIN
  SELECT turn, turn >= rounds INTO v_turn, v_last FROM tcg_matches WHERE id = p_match;
  v_multiplier := CASE WHEN v_turn = 1 THEN 2 ELSE 1 END;
  SELECT * INTO p1 FROM tcg_match_players WHERE match_id = p_match AND seat = 1;
  SELECT * INTO p2 FROM tcg_match_players WHERE match_id = p_match AND seat = 2;
  v_matchups := LEAST(tcg_fielded_count(p1.playing, p1.robots, p1.subbed_out), tcg_fielded_count(p2.playing, p2.robots, p2.subbed_out));

  -- Dominate!!! flips first: each one affects both robots in its matchup
  FOR v_seat IN 1..2 LOOP
    v_me := CASE WHEN v_seat = 1 THEN p1 ELSE p2 END;
    v_order := ARRAY(SELECT jsonb_array_elements_text(v_me.submission -> 'order'));
    FOR i IN 1..LEAST(cardinality(v_order), v_matchups) LOOP
      CONTINUE WHEN tcg_is_inactive(v_me.playing, v_order[i]);
      SELECT * INTO x FROM tcg_cards WHERE id = v_order[i];
      IF NOT tcg_ability_on(x, v_me.submission) THEN x.ability := NULL; END IF;
      IF x.ability ->> 'effect' = 'coin_cut_and_boost' THEN
        v_heads := random() < 0.5;
        v_flips := v_flips || jsonb_build_object(v_seat || ':' || x.id, v_heads);
        v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
          'card_id', x.id, 'ability', x.ability_name, 'target', NULL, 'result', CASE WHEN v_heads THEN 'heads' ELSE 'tails: nothing happens' END)));
      END IF;
    END LOOP;
  END LOOP;

  FOR v_seat IN 1..2 LOOP
    v_opp := 3 - v_seat;
    v_me := CASE WHEN v_seat = 1 THEN p1 ELSE p2 END;
    v_them := CASE WHEN v_seat = 1 THEN p2 ELSE p1 END;
    v_order := ARRAY(SELECT jsonb_array_elements_text(v_me.submission -> 'order'));
    v_their_order := ARRAY(SELECT jsonb_array_elements_text(v_them.submission -> 'order'));

    FOR i IN 1..cardinality(v_order) LOOP
      CONTINUE WHEN tcg_is_inactive(v_me.playing, v_order[i]);
      SELECT * INTO x FROM tcg_cards WHERE id = v_order[i];
      IF NOT tcg_ability_on(x, v_me.submission) THEN x.ability := NULL; END IF;
      v_px := COALESCE(x.scoring_power, 0);
      v_value := v_px;

      IF i > v_matchups THEN
        -- Unmatched: no abilities, just the cap
        v_value := LEAST(v_value, 10);
      ELSE
        SELECT * INTO y FROM tcg_cards WHERE id = v_their_order[i];
        IF NOT tcg_ability_on(y, v_them.submission) THEN y.ability := NULL; END IF;
        v_py := COALESCE(y.scoring_power, 0);
        v_y_active := NOT tcg_is_inactive(v_them.playing, y.id);
        v_cuts := '[]';

        -- Flat cuts from the opposing robot: Certified Dumper / Dominate!!! (heads)
        IF v_y_active AND y.ability ->> 'effect' = 'cut_opponent_if_sum_over' AND v_px + v_py > (y.ability ->> 'threshold')::NUMERIC THEN
          v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', y.id, 'seat', v_opp, 'ability', y.ability_name, 'kind', 'minus', 'amount', (y.ability ->> 'amount')::NUMERIC));
        END IF;
        IF v_y_active AND y.ability ->> 'effect' = 'coin_cut_and_boost' AND (v_flips ->> (v_opp || ':' || y.id))::BOOLEAN THEN
          v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', y.id, 'seat', v_opp, 'ability', y.ability_name, 'kind', 'minus', 'amount', (y.ability ->> 'amount')::NUMERIC));
        END IF;
        -- Shot Blocker (on printed power)
        IF v_y_active AND y.ability ->> 'effect' = 'halve_opponent_if_even' AND v_px > 0 AND v_px % 2 = 0 THEN
          v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', y.id, 'seat', v_opp, 'ability', y.ability_name, 'kind', 'halve'));
        END IF;

        -- The member card attached to the opposing robot
        v_member_id := (SELECT play ->> 'card_id' FROM jsonb_array_elements(v_them.submission -> 'plays') play WHERE (play ->> 'slot')::INTEGER = i);
        IF v_member_id IS NOT NULL THEN
          SELECT * INTO v_member FROM tcg_cards WHERE id = v_member_id;
          IF v_member.ability ->> 'effect' = 'reduce_opponent_scoring' THEN
            IF x.ability ->> 'effect' = 'ignore_opponent_member_cards' THEN
              v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', x.id, 'ability', x.ability_name, 'target', v_member.id, 'result', 'ignored ' || v_member.ability_name)));
            ELSE
              v_percent := (v_member.ability ->> 'min_percent')::INTEGER
                + (v_member.ability ->> 'step')::INTEGER * floor(random() * (
                    ((v_member.ability ->> 'max_percent')::INTEGER - (v_member.ability ->> 'min_percent')::INTEGER) / (v_member.ability ->> 'step')::INTEGER + 1
                  ))::INTEGER;
              v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', v_member.id, 'seat', v_opp, 'ability', v_member.ability_name, 'kind', 'percent', 'amount', v_percent));
            END IF;
          END IF;
        END IF;

        -- Limestone, or Final Boss on heads, ignores every cut
        v_protected := false;
        IF x.ability ->> 'effect' = 'cannot_decrease' THEN
          v_protected := true;
        ELSIF x.ability ->> 'effect' = 'coin_ignore_cuts' THEN
          v_heads := random() < 0.5;
          v_protected := v_heads;
          v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
            'card_id', x.id, 'ability', x.ability_name, 'target', NULL,
            'result', CASE WHEN v_heads THEN 'heads: cuts ignored this turn' ELSE 'tails' END)));
        END IF;

        FOR v_cut IN SELECT * FROM jsonb_array_elements(v_cuts) LOOP
          IF v_protected THEN
            v_events := jsonb_set(v_events, ARRAY[(v_cut ->> 'seat')], (v_events -> (v_cut ->> 'seat')) || jsonb_build_array(jsonb_build_object(
              'card_id', v_cut ->> 'source', 'ability', v_cut ->> 'ability', 'target', x.id, 'result', 'no effect (' || x.ability_name || ')')));
            CONTINUE;
          END IF;
          v_value := CASE v_cut ->> 'kind'
            WHEN 'minus' THEN v_value - (v_cut ->> 'amount')::NUMERIC
            WHEN 'halve' THEN v_value / 2
            ELSE v_value * (100 - (v_cut ->> 'amount')::NUMERIC) / 100
          END;
          v_events := jsonb_set(v_events, ARRAY[(v_cut ->> 'seat')], (v_events -> (v_cut ->> 'seat')) || jsonb_build_array(jsonb_build_object(
            'card_id', v_cut ->> 'source', 'ability', v_cut ->> 'ability', 'target', x.id,
            'percent', CASE WHEN v_cut ->> 'kind' = 'percent' THEN (v_cut ->> 'amount')::INTEGER END,
            'result', CASE v_cut ->> 'kind'
              WHEN 'minus' THEN '−' || (v_cut ->> 'amount') || ' scoring power'
              WHEN 'halve' THEN 'scoring power halved'
              ELSE (100 - (v_cut ->> 'amount')::INTEGER) || '% of prime HighTide: −' || (v_cut ->> 'amount') || '% scoring power'
            END)));
        END LOOP;

        -- Increases: Team Spirit, Dominate!!! (heads)
        IF x.ability ->> 'effect' = 'bonus_if_member_attached'
           AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_me.submission -> 'plays') play WHERE (play ->> 'slot')::INTEGER = i) THEN
          v_value := v_value + (x.ability ->> 'amount')::NUMERIC;
          v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
            'card_id', x.id, 'ability', x.ability_name, 'target', NULL, 'result', '+' || (x.ability ->> 'amount') || ' scoring power')));
        END IF;
        IF x.ability ->> 'effect' = 'coin_cut_and_boost' AND (v_flips ->> (v_seat || ':' || x.id))::BOOLEAN THEN
          v_value := v_value + (x.ability ->> 'amount')::NUMERIC;
          v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
            'card_id', x.id, 'ability', x.ability_name, 'target', NULL, 'result', '+' || (x.ability ->> 'amount') || ' scoring power')));
        END IF;

        -- Floor, cap (Short or Tall? raises it), then Modulate!
        v_cap := 10 + CASE WHEN x.ability ->> 'effect' = 'raise_max' THEN (x.ability ->> 'amount')::NUMERIC ELSE 0 END;
        v_value := LEAST(GREATEST(v_value, 0), v_cap);
        IF x.ability ->> 'effect' = 'add_after_cap' THEN
          v_value := v_value + (x.ability ->> 'amount')::NUMERIC;
          v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
            'card_id', x.id, 'ability', x.ability_name, 'target', NULL, 'result', '+' || (x.ability ->> 'amount') || ' scoring power')));
        END IF;

        -- After the round (not the last): Mixtape, Recruitment
        -- (only a playing robot can be subbed out; a backup filling in goes back to the bench anyway)
        IF NOT v_last AND x.ability ->> 'effect' = 'sub_out_opponent' AND v_y_active
           AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_them.playing) r WHERE r ->> 'card_id' = y.id) THEN
          v_subs := v_subs || jsonb_build_object(v_opp::TEXT, y.id);
          v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
            'card_id', x.id, 'ability', x.ability_name, 'target', y.id, 'result', 'sits out next round')));
        END IF;
        IF NOT v_last AND x.ability ->> 'effect' = 'draw_extra' THEN
          v_extra_draws := jsonb_set(v_extra_draws, ARRAY[v_seat::TEXT], to_jsonb((v_extra_draws ->> v_seat::TEXT)::INTEGER + (x.ability ->> 'amount')::INTEGER));
          v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
            'card_id', x.id, 'ability', x.ability_name, 'target', NULL, 'result', 'draws ' || (x.ability ->> 'amount') || ' extra cards')));
        END IF;
      END IF;

      v_values := jsonb_set(v_values, ARRAY[v_seat::TEXT, x.id], to_jsonb(ROUND(v_value, 1)));
    END LOOP;
  END LOOP;

  -- Matchups: each robot compares its scoring power (after every effect) with the robot it's
  -- matched against and adds only the difference it wins by (nothing if it's lower or tied); an
  -- unmatched robot adds all of it
  FOR v_seat IN 1..2 LOOP
    v_opp := 3 - v_seat;
    v_me := CASE WHEN v_seat = 1 THEN p1 ELSE p2 END;
    v_them := CASE WHEN v_seat = 1 THEN p2 ELSE p1 END;
    v_order := ARRAY(SELECT jsonb_array_elements_text(v_me.submission -> 'order'));
    v_their_order := ARRAY(SELECT jsonb_array_elements_text(v_them.submission -> 'order'));
    FOR i IN 1..cardinality(v_order) LOOP
      -- Inactive robots have no value and score nothing
      CONTINUE WHEN NOT ((v_values -> v_seat::TEXT) ? v_order[i]);
      v_mine := (v_values -> v_seat::TEXT ->> v_order[i])::NUMERIC;
      IF i <= v_matchups THEN
        v_theirs := COALESCE((v_values -> v_opp::TEXT ->> v_their_order[i])::NUMERIC, 0);
        v_scored := jsonb_set(v_scored, ARRAY[v_seat::TEXT, v_order[i]], to_jsonb(GREATEST(v_mine - v_theirs, 0)));
      ELSE
        v_scored := jsonb_set(v_scored, ARRAY[v_seat::TEXT, v_order[i]], to_jsonb(v_mine));
      END IF;
    END LOOP;
  END LOOP;

  FOR v_player IN SELECT * FROM tcg_match_players WHERE match_id = p_match ORDER BY seat LOOP
    -- Played cards leave the hand for the discard pile
    v_hand := v_player.hand;
    v_discard := v_player.discard;
    v_members := 0;
    FOR v_card IN SELECT play ->> 'card_id' FROM jsonb_array_elements(v_player.submission -> 'plays') play LOOP
      v_index := array_position(v_hand, v_card);
      v_hand := v_hand[:v_index - 1] || v_hand[v_index + 1:];
      v_discard := array_append(v_discard, v_card);
      IF (SELECT card_kind FROM tcg_cards WHERE id = v_card) = 'member' THEN
        v_members := v_members + 1;
      END IF;
    END LOOP;

    SELECT ROUND(COALESCE(SUM(value::NUMERIC), 0) * v_multiplier, 1) INTO v_points
    FROM jsonb_each_text(v_scored -> v_player.seat::TEXT) AS robot(card_id, value);

    INSERT INTO tcg_match_turns (match_id, turn, seat, robot_order, plays, points, effects, robot_points, batteries, abilities_used, robot_scored)
    VALUES (
      p_match, v_turn, v_player.seat,
      ARRAY(SELECT jsonb_array_elements_text(v_player.submission -> 'order')),
      v_player.submission -> 'plays', v_points, v_events -> v_player.seat::TEXT, v_values -> v_player.seat::TEXT,
      v_player.batteries, ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_player.submission -> 'abilities', '[]'))),
      v_scored -> v_player.seat::TEXT
    );

    UPDATE tcg_match_players
    SET hand = v_hand,
        discard = v_discard,
        members_played = members_played + v_members,
        score = score + v_points,
        auto_score = auto_score + CASE WHEN v_turn = 1 THEN v_points ELSE 0 END,
        submission = NULL,
        -- Whoever sat out this round comes back; Mixtape picks next round's
        subbed_out = v_subs ->> v_player.seat::TEXT
    WHERE match_id = p_match AND seat = v_player.seat;
  END LOOP;

  SELECT * INTO p1 FROM tcg_match_players WHERE match_id = p_match AND seat = 1;
  SELECT * INTO p2 FROM tcg_match_players WHERE match_id = p_match AND seat = 2;

  -- The last round: whoever has more points wins
  IF v_last THEN
    v_winner := CASE
      WHEN p1.score <> p2.score THEN CASE WHEN p1.score > p2.score THEN 'p1' ELSE 'p2' END
      -- Tied: tiebreakers
      WHEN p1.auto_score <> p2.auto_score THEN CASE WHEN p1.auto_score > p2.auto_score THEN 'p1' ELSE 'p2' END
      WHEN p1.members_played <> p2.members_played THEN CASE WHEN p1.members_played > p2.members_played THEN 'p1' ELSE 'p2' END
      ELSE 'both'
    END;
    UPDATE tcg_matches
    SET status = 'finished', winner = v_winner, finish_reason = 'points', finished_at = now(), updated_at = now()
    WHERE id = p_match;
  ELSE
    UPDATE tcg_matches SET turn = turn + 1, updated_at = now() WHERE id = p_match;
    -- Recruitment's extra cards (end of this round), then everyone's draw for the next
    FOR v_seat IN 1..2 LOOP
      FOR k IN 1..(v_extra_draws ->> v_seat::TEXT)::INTEGER LOOP
        PERFORM tcg_draw(p_match, v_seat::SMALLINT);
      END LOOP;
    END LOOP;
    PERFORM tcg_draw(p_match, 1::SMALLINT);
    PERFORM tcg_draw(p_match, 2::SMALLINT);
    -- New round, new batteries (unspent ones don't carry over)
    PERFORM tcg_roll_batteries(p_match);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION tcg_resolve_turn(UUID) FROM PUBLIC, anon, authenticated;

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
      SELECT jsonb_agg(jsonb_build_object('turn', t.turn, 'seat', t.seat, 'robot_order', to_jsonb(t.robot_order), 'plays', t.plays, 'points', t.points, 'effects', t.effects, 'robot_points', t.robot_points, 'batteries', t.batteries, 'abilities_used', to_jsonb(t.abilities_used), 'robot_scored', t.robot_scored) ORDER BY t.turn, t.seat)
      FROM tcg_match_turns t WHERE t.match_id = p_match
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION get_tcg_match(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_tcg_match(UUID) TO authenticated;
