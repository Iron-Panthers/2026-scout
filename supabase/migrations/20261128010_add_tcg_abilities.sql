-- Card abilities, starting with Julian Hackos's "Prime Hightide Rating", and scores in tenths.
--
-- A member card played into a matchup attaches to the player's robot in that slot (one card per
-- robot). Its ability activates when that robot is pitted against the opposing robot.
-- * reduce_opponent_scoring: the opposing robot's scoring power is cut by a random multiple of
--   `step`% from `min_percent`% to `max_percent`% for this turn only.
-- Points can now have a tenths place (a 10-100% cut of a whole number), so scores are NUMERIC(6,1).

ALTER TABLE tcg_cards
  ADD COLUMN IF NOT EXISTS ability_name TEXT,
  ADD COLUMN IF NOT EXISTS ability_text TEXT,
  -- What the ability does, for the match engine: {"effect": ..., ...settings}
  ADD COLUMN IF NOT EXISTS ability JSONB;

UPDATE tcg_cards
SET ability_name = 'Prime Hightide Rating',
    ability_text = 'Rate the opposing robot in terms of % of prime HighTide. Reduce their scoring power by a randomized percentage.',
    ability = '{"effect": "reduce_opponent_scoring", "min_percent": 10, "max_percent": 100, "step": 10}'
WHERE id = 'mttd26-m-julian-hackos';

ALTER TABLE tcg_match_players
  ALTER COLUMN score TYPE NUMERIC(6, 1),
  ALTER COLUMN auto_score TYPE NUMERIC(6, 1);
ALTER TABLE tcg_match_turns
  ALTER COLUMN points TYPE NUMERIC(6, 1),
  -- What the player's attached cards did this turn: [{"slot", "card_id", "ability", "attached_to", "target", "percent"}]
  ADD COLUMN IF NOT EXISTS effects JSONB NOT NULL DEFAULT '[]';

-- Ends the current turn once both players have submitted: plays the cards, activates attached
-- cards' abilities matchup by matchup, scores, and either finishes the match or starts the next
-- turn (both draw).
CREATE OR REPLACE FUNCTION tcg_resolve_turn(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_turn INTEGER;
  v_multiplier INTEGER;
  v_play RECORD;
  v_percent INTEGER;
  -- This turn's scoring cuts, by "seat:robot card id"
  v_cuts JSONB := '{}';
  -- Each seat's ability results, by seat
  v_effects JSONB := '{"1": [], "2": []}';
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
  SELECT turn INTO v_turn FROM tcg_matches WHERE id = p_match;
  -- Auto (turn 1) counts double
  v_multiplier := CASE WHEN v_turn = 1 THEN 2 ELSE 1 END;

  -- Attached cards' abilities, matchup by matchup. The card in slot i is attached to the
  -- player's i-th robot and acts on the opponent's i-th robot.
  FOR v_play IN
    SELECT pl.seat,
           (play ->> 'slot')::INTEGER AS slot,
           play ->> 'card_id' AS card_id,
           c.ability,
           c.ability_name,
           pl.submission -> 'order' ->> ((play ->> 'slot')::INTEGER - 1) AS attached_to,
           opp.submission -> 'order' ->> ((play ->> 'slot')::INTEGER - 1) AS target
    FROM tcg_match_players pl
    CROSS JOIN LATERAL jsonb_array_elements(pl.submission -> 'plays') play
    JOIN tcg_cards c ON c.id = play ->> 'card_id'
    JOIN tcg_match_players opp ON opp.match_id = pl.match_id AND opp.seat <> pl.seat
    WHERE pl.match_id = p_match
    ORDER BY (play ->> 'slot')::INTEGER, pl.seat
  LOOP
    IF v_play.ability ->> 'effect' = 'reduce_opponent_scoring' AND v_play.target IS NOT NULL THEN
      v_percent := (v_play.ability ->> 'min_percent')::INTEGER
        + (v_play.ability ->> 'step')::INTEGER * floor(random() * (
            ((v_play.ability ->> 'max_percent')::INTEGER - (v_play.ability ->> 'min_percent')::INTEGER) / (v_play.ability ->> 'step')::INTEGER + 1
          ))::INTEGER;
      v_cuts := v_cuts || jsonb_build_object((3 - v_play.seat) || ':' || v_play.target, v_percent);
      v_effects := jsonb_set(v_effects, ARRAY[v_play.seat::TEXT], (v_effects -> v_play.seat::TEXT) || jsonb_build_array(jsonb_build_object(
        'slot', v_play.slot, 'card_id', v_play.card_id, 'ability', v_play.ability_name,
        'attached_to', v_play.attached_to, 'target', v_play.target, 'percent', v_percent
      )));
    END IF;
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

    -- Main moves go here once robots have them

    -- Every active playing robot scores, less this turn's cut
    SELECT ROUND(COALESCE(SUM(
             c.scoring_power * (100 - COALESCE((v_cuts ->> (v_player.seat || ':' || (robot ->> 'card_id')))::INTEGER, 0)) / 100.0
           ), 0) * v_multiplier, 1)
    INTO v_points
    FROM jsonb_array_elements(v_player.playing) robot
    JOIN tcg_cards c ON c.id = robot ->> 'card_id'
    WHERE (robot ->> 'active')::BOOLEAN;

    INSERT INTO tcg_match_turns (match_id, turn, seat, robot_order, plays, points, effects)
    VALUES (
      p_match, v_turn, v_player.seat,
      ARRAY(SELECT jsonb_array_elements_text(v_player.submission -> 'order')),
      v_player.submission -> 'plays', v_points, v_effects -> v_player.seat::TEXT
    );

    UPDATE tcg_match_players
    SET hand = v_hand,
        discard = v_discard,
        members_played = members_played + v_members,
        score = score + v_points,
        auto_score = auto_score + CASE WHEN v_turn = 1 THEN v_points ELSE 0 END,
        submission = NULL
    WHERE match_id = p_match AND seat = v_player.seat;
  END LOOP;

  SELECT * INTO p1 FROM tcg_match_players WHERE match_id = p_match AND seat = 1;
  SELECT * INTO p2 FROM tcg_match_players WHERE match_id = p_match AND seat = 2;

  IF p1.score >= 50 OR p2.score >= 50 THEN
    v_winner := CASE
      WHEN p2.score < 50 THEN 'p1'
      WHEN p1.score < 50 THEN 'p2'
      -- Both reached 50 this turn: tiebreakers
      WHEN p1.score <> p2.score THEN CASE WHEN p1.score > p2.score THEN 'p1' ELSE 'p2' END
      WHEN p1.auto_score <> p2.auto_score THEN CASE WHEN p1.auto_score > p2.auto_score THEN 'p1' ELSE 'p2' END
      WHEN p1.members_played <> p2.members_played THEN CASE WHEN p1.members_played > p2.members_played THEN 'p1' ELSE 'p2' END
      ELSE 'both'
    END;
    UPDATE tcg_matches
    SET status = 'finished', winner = v_winner, finish_reason = 'points', finished_at = now(), updated_at = now()
    WHERE id = p_match;
  ELSE
    UPDATE tcg_matches SET turn = turn + 1, updated_at = now() WHERE id = p_match;
    PERFORM tcg_draw(p_match, 1::SMALLINT);
    PERFORM tcg_draw(p_match, 2::SMALLINT);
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
      'submission', v_me.submission
    ) END,
    'opponent', CASE WHEN v_opponent IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_opponent,
      'name', (SELECT name FROM profiles WHERE id = v_opponent),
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
      'submitted', v_them.submission IS NOT NULL
    ) END,
    'turns', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('turn', t.turn, 'seat', t.seat, 'robot_order', to_jsonb(t.robot_order), 'plays', t.plays, 'points', t.points, 'effects', t.effects) ORDER BY t.turn, t.seat)
      FROM tcg_match_turns t WHERE t.match_id = p_match
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION get_tcg_match(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_tcg_match(UUID) TO authenticated;
