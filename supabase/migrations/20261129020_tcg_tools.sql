-- Tools: a new kind of card. Like member cards they're played from the hand onto any fielded
-- robot and stay on it for the rest of the match, working every round it plays (not while it sits
-- out or isn't active), and they're free (no batteries). Unlike member cards, a robot can hold any
-- number of tools, and any number can go on in the same round. Tools don't count as member cards
-- played (the tiebreaker).
--
-- The first tool: the Deburring Tool (Rare), "Inflict Damage": ignore the effects of member cards
-- attached to the opposing robot. It works like The Best SOTM in the West: in a matchup the
-- opposing robot's member card does nothing that round (no Height, no Networking, and its Prime
-- Hightide Rating doesn't cut this robot). On an unmatched robot there's no opposing robot.

ALTER TABLE tcg_cards DROP CONSTRAINT IF EXISTS tcg_cards_card_kind_check;
ALTER TABLE tcg_cards ADD CONSTRAINT tcg_cards_card_kind_check CHECK (card_kind IN ('team', 'member', 'tool'));
ALTER TABLE tcg_match_players ADD COLUMN IF NOT EXISTS tools JSONB NOT NULL DEFAULT '{}';

-- team_number is 0: a tool isn't any team's
INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES ('mttd26-t-deburring-tool', 'mttd26', 10038, 0, 'Deburring Tool', NULL, '/tcg/tools/deburring-tool.jpg', 'rare', 'tool',
  'Inflict Damage', 'Ignore the effects of member cards attached to the opposing robot.', '{"effect": "ignore_opponent_member_cards"}')
ON CONFLICT (id) DO NOTHING;

-- Renumber the set (Commons first; within a rarity, team cards, then member cards, then tools); card ids stay
UPDATE tcg_cards SET number = number + 10000 WHERE number < 10000;
UPDATE tcg_cards c
SET number = r.n
FROM (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY pack_id
      ORDER BY array_position(ARRAY['common', 'uncommon', 'rare', 'double_rare', 'ultra_rare'], rarity),
        array_position(ARRAY['team', 'member', 'tool'], card_kind), team_number, team_name
    ) AS n
  FROM tcg_cards
) r
WHERE c.id = r.id;

-- Submits your picks for this turn: the order of the robots you field (all your playing robots,
-- except one sitting out, which a backup replaces), and the member cards and tools you play onto
-- them ([{"slot": 1, "card_id": ...}], slot = the robot's place in the order). Any fielded robot
-- can take them, matched or not: one member card per robot for the whole match (they stay on
-- their robot), and any number of tools (which stay too). Once both players have submitted,
-- the turn resolves. p_abilities: the matched robots whose abilities you switch on this round;
-- their costs can't add up to more than your batteries (free abilities are always on).
CREATE OR REPLACE FUNCTION submit_tcg_turn(p_match UUID, p_order TEXT[], p_plays JSONB, p_abilities TEXT[] DEFAULT '{}')
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat SMALLINT := tcg_my_seat(p_match, 'active');
  v_me tcg_match_players%ROWTYPE;
  v_them tcg_match_players%ROWTYPE;
  v_playing TEXT[];
  v_expected TEXT[];
  v_extra TEXT[];
  v_matchups INTEGER;
  v_hand TEXT[];
  v_slots INTEGER[] := '{}';
  v_play JSONB;
  v_slot INTEGER;
  v_card TEXT;
  v_kind TEXT;
  v_index INTEGER;
  v_ability TEXT;
  v_position INTEGER;
  v_cost INTEGER;
  v_spent INTEGER := 0;
BEGIN
  SELECT * INTO v_me FROM tcg_match_players WHERE match_id = p_match AND seat = v_seat;
  SELECT * INTO v_them FROM tcg_match_players WHERE match_id = p_match AND seat <> v_seat;
  IF v_me.submission IS NOT NULL THEN
    RAISE EXCEPTION 'You''ve already submitted this turn';
  END IF;

  v_playing := ARRAY(SELECT robot ->> 'card_id' FROM jsonb_array_elements(v_me.playing) robot);
  v_expected := ARRAY(SELECT r FROM unnest(v_playing) r WHERE r IS DISTINCT FROM v_me.subbed_out);
  IF p_order IS NULL OR (SELECT count(DISTINCT r) FROM unnest(p_order) r) < cardinality(p_order) OR NOT (v_expected <@ p_order) THEN
    RAISE EXCEPTION 'Put each of your playing robots in the order once';
  END IF;
  IF v_me.subbed_out = ANY (p_order) THEN
    RAISE EXCEPTION 'That robot has to sit out this round';
  END IF;
  v_extra := ARRAY(SELECT r FROM unnest(p_order) r WHERE NOT (r = ANY (v_expected)));
  IF v_me.subbed_out IS NOT NULL AND cardinality(v_me.robots) > cardinality(v_playing) THEN
    -- One backup fills in for the robot sitting out
    IF cardinality(v_extra) <> 1 OR NOT (v_extra[1] = ANY (v_me.robots)) THEN
      RAISE EXCEPTION 'Choose one of your backups to fill in for the robot sitting out';
    END IF;
  ELSIF cardinality(v_extra) > 0 THEN
    RAISE EXCEPTION 'Only your playing robots can play';
  END IF;

  -- As many matchups as the player fielding fewer robots
  v_matchups := LEAST(
    tcg_fielded_count(v_me.playing, v_me.robots, v_me.subbed_out),
    tcg_fielded_count(v_them.playing, v_them.robots, v_them.subbed_out)
  );

  v_hand := v_me.hand;
  FOR v_play IN SELECT * FROM jsonb_array_elements(COALESCE(p_plays, '[]'::jsonb)) LOOP
    v_slot := (v_play ->> 'slot')::INTEGER;
    v_card := v_play ->> 'card_id';
    v_kind := (SELECT card_kind FROM tcg_cards WHERE id = v_card);
    IF v_kind IS NULL OR v_kind NOT IN ('member', 'tool') THEN
      RAISE EXCEPTION 'Only member cards and tools can be played onto a robot';
    END IF;
    IF v_slot IS NULL OR v_slot < 1 OR v_slot > cardinality(p_order) THEN
      RAISE EXCEPTION 'Play cards onto the robots you''re fielding';
    END IF;
    -- One member card per robot for the match; any number of tools
    IF v_kind = 'member' THEN
      IF v_slot = ANY (v_slots) OR v_me.attached ? p_order[v_slot] THEN
        RAISE EXCEPTION 'A robot can only have one member card';
      END IF;
      v_slots := array_append(v_slots, v_slot);
    END IF;
    v_index := array_position(v_hand, v_card);
    IF v_index IS NULL THEN
      RAISE EXCEPTION 'That card isn''t in your hand';
    END IF;
    v_hand := v_hand[:v_index - 1] || v_hand[v_index + 1:];
  END LOOP;

  -- Abilities switched on: matched robots' only, within the round's batteries
  IF (SELECT count(DISTINCT a) FROM unnest(COALESCE(p_abilities, '{}')) a) < cardinality(COALESCE(p_abilities, '{}')) THEN
    RAISE EXCEPTION 'Each ability can only be used once a round';
  END IF;
  FOREACH v_ability IN ARRAY COALESCE(p_abilities, '{}') LOOP
    v_position := array_position(p_order, v_ability);
    IF v_position IS NULL OR v_position > v_matchups THEN
      RAISE EXCEPTION 'Only robots in a matchup can use their abilities';
    END IF;
    SELECT battery_cost INTO v_cost FROM tcg_cards WHERE id = v_ability AND ability IS NOT NULL;
    IF v_cost IS NULL THEN
      RAISE EXCEPTION 'That robot has no ability to use';
    END IF;
    v_spent := v_spent + v_cost;
  END LOOP;
  IF v_spent > v_me.batteries THEN
    RAISE EXCEPTION 'Those abilities need % batteries, but you only have %', v_spent, v_me.batteries;
  END IF;

  UPDATE tcg_match_players
  SET submission = jsonb_build_object('order', to_jsonb(p_order), 'plays', COALESCE(p_plays, '[]'::jsonb), 'abilities', to_jsonb(COALESCE(p_abilities, '{}')))
  WHERE match_id = p_match AND seat = v_seat;

  IF (SELECT bool_and(submission IS NOT NULL) FROM tcg_match_players WHERE match_id = p_match) THEN
    PERFORM tcg_resolve_turn(p_match);
  ELSE
    UPDATE tcg_matches SET updated_at = now() WHERE id = p_match;
  END IF;
END;
$$;

-- Ends the current turn once both players have submitted: works out every robot's scoring power
-- matchup by matchup (member cards first, then robot abilities), then what it adds (the
-- difference over its opponent, plus Networking's wins), attaches the member cards and tools played
-- to their robots for the rest of the match, scores, and either finishes the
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
  v_mcard RECORD;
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
  -- The member card on each fielded robot this round, by seat and slot: one attached in an
  -- earlier round, or one played onto it now
  v_mslots JSONB := '{"1": {}, "2": {}}';
  -- Robots whose Networking works this round ("seat:robot id" -> the member card)
  v_networking JSONB := '{}';
  v_gain NUMERIC;
  v_wins INTEGER;
  v_attached JSONB;
  -- The tools on each fielded robot this round, by seat and slot (lasting ones and new ones)
  v_tslots JSONB := '{"1": {}, "2": {}}';
  v_kind TEXT;
  v_tools JSONB;
  v_toolmap JSONB;
  -- What ignores the other side's member card in a matchup ({card_id, ability}, or NULL)
  v_x_block JSONB;
  v_y_block JSONB;
BEGIN
  SELECT turn, turn >= rounds INTO v_turn, v_last FROM tcg_matches WHERE id = p_match;
  v_multiplier := CASE WHEN v_turn = 1 THEN 2 ELSE 1 END;
  SELECT * INTO p1 FROM tcg_match_players WHERE match_id = p_match AND seat = 1;
  SELECT * INTO p2 FROM tcg_match_players WHERE match_id = p_match AND seat = 2;

  FOR v_seat IN 1..2 LOOP
    v_me := CASE WHEN v_seat = 1 THEN p1 ELSE p2 END;
    v_order := ARRAY(SELECT jsonb_array_elements_text(v_me.submission -> 'order'));
    FOR i IN 1..cardinality(v_order) LOOP
      v_card := COALESCE(v_me.attached ->> v_order[i], (
        SELECT p.play ->> 'card_id' FROM jsonb_array_elements(v_me.submission -> 'plays') AS p(play)
        JOIN tcg_cards c ON c.id = p.play ->> 'card_id' AND c.card_kind = 'member'
        WHERE (p.play ->> 'slot')::INTEGER = i LIMIT 1));
      IF v_card IS NOT NULL THEN
        v_mslots := jsonb_set(v_mslots, ARRAY[v_seat::TEXT, i::TEXT], to_jsonb(v_card));
      END IF;
      v_tools := COALESCE(v_me.tools -> v_order[i], '[]') || COALESCE((
        SELECT jsonb_agg(p.play -> 'card_id') FROM jsonb_array_elements(v_me.submission -> 'plays') AS p(play)
        JOIN tcg_cards c ON c.id = p.play ->> 'card_id' AND c.card_kind = 'tool'
        WHERE (p.play ->> 'slot')::INTEGER = i), '[]');
      IF jsonb_array_length(v_tools) > 0 THEN
        v_tslots := jsonb_set(v_tslots, ARRAY[v_seat::TEXT, i::TEXT], v_tools);
      END IF;
    END LOOP;
  END LOOP;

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
        -- Unmatched: no robot abilities, but its member card works (Height adds, Networking
        -- compares with all their robots; Prime Hightide Rating has no robot to cut), then the cap
        v_card := v_mslots -> v_seat::TEXT ->> i::TEXT;
        IF v_card IS NOT NULL THEN
          SELECT * INTO v_member FROM tcg_cards WHERE id = v_card;
          IF v_member.ability ->> 'effect' = 'boost_own' THEN
            v_value := v_value + (v_member.ability ->> 'amount')::NUMERIC;
            v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
              'card_id', v_member.id, 'ability', v_member.ability_name, 'target', x.id, 'result', '+' || (v_member.ability ->> 'amount') || ' scoring power')));
          ELSIF v_member.ability ->> 'effect' = 'networking' THEN
            v_networking := v_networking || jsonb_build_object(v_seat || ':' || x.id, v_member.id);
          ELSIF v_member.ability IS NOT NULL THEN
            v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
              'card_id', v_member.id, 'ability', v_member.ability_name, 'target', x.id, 'result', 'no effect (no robot to face)')));
          END IF;
        END IF;
        v_value := LEAST(GREATEST(v_value, 0), 10);
      ELSE
        SELECT * INTO y FROM tcg_cards WHERE id = v_their_order[i];
        IF NOT tcg_ability_on(y, v_them.submission) THEN y.ability := NULL; END IF;
        v_py := COALESCE(y.scoring_power, 0);
        v_y_active := NOT tcg_is_inactive(v_them.playing, y.id);
        v_cuts := '[]';

        -- Limestone, or Final Boss on heads, ignores every decrease (member cards' too)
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

        -- What ignores the other side's member card in this matchup: The Best SOTM in the West (its
        -- ability), or a tool with Inflict Damage (only on a robot that's active)
        v_x_block := CASE WHEN x.ability ->> 'effect' = 'ignore_opponent_member_cards' THEN jsonb_build_object('card_id', x.id, 'ability', x.ability_name) END;
        IF v_x_block IS NULL THEN
          SELECT jsonb_build_object('card_id', t.id, 'ability', t.ability_name) INTO v_x_block
          FROM jsonb_array_elements_text(COALESCE(v_tslots -> v_seat::TEXT -> i::TEXT, '[]')) AS tool(id) JOIN tcg_cards t ON t.id = tool.id
          WHERE t.ability ->> 'effect' = 'ignore_opponent_member_cards' LIMIT 1;
        END IF;
        v_y_block := NULL;
        IF v_y_active THEN
          v_y_block := CASE WHEN y.ability ->> 'effect' = 'ignore_opponent_member_cards' THEN jsonb_build_object('card_id', y.id, 'ability', y.ability_name) END;
          IF v_y_block IS NULL THEN
            SELECT jsonb_build_object('card_id', t.id, 'ability', t.ability_name) INTO v_y_block
            FROM jsonb_array_elements_text(COALESCE(v_tslots -> v_opp::TEXT -> i::TEXT, '[]')) AS tool(id) JOIN tcg_cards t ON t.id = tool.id
            WHERE t.ability ->> 'effect' = 'ignore_opponent_member_cards' LIMIT 1;
          END IF;
        END IF;

        -- Member cards apply first. The card attached to the robot with the higher printed scoring
        -- power goes first (on a tie, this robot's own card). The Best SOTM in the West ignores the
        -- card attached to the robot it faces.
        FOR v_mcard IN
          SELECT cards.card_id, cards.side FROM (
            SELECT v_mslots -> v_seat::TEXT ->> i::TEXT AS card_id, 'mine' AS side, CASE WHEN v_px >= v_py THEN 0 ELSE 1 END AS ord
            UNION ALL
            SELECT v_mslots -> v_opp::TEXT ->> i::TEXT, 'theirs', CASE WHEN v_py > v_px THEN 0 ELSE 1 END
          ) cards
          -- A card on a robot that isn't active this round does nothing
          WHERE cards.card_id IS NOT NULL AND (cards.side = 'mine' OR v_y_active)
          ORDER BY cards.ord
        LOOP
          SELECT * INTO v_member FROM tcg_cards WHERE id = v_mcard.card_id;
          IF v_mcard.side = 'mine' AND v_member.ability ->> 'effect' = 'boost_own' THEN
            -- Height: this robot's own card
            IF v_y_block IS NOT NULL THEN
              v_events := jsonb_set(v_events, ARRAY[v_opp::TEXT], (v_events -> v_opp::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', v_y_block ->> 'card_id', 'ability', v_y_block ->> 'ability', 'target', x.id, 'result', 'ignored ' || v_member.ability_name)));
            ELSE
              v_value := v_value + (v_member.ability ->> 'amount')::NUMERIC;
              v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', v_member.id, 'ability', v_member.ability_name, 'target', x.id, 'result', '+' || (v_member.ability ->> 'amount') || ' scoring power')));
            END IF;
          ELSIF v_mcard.side = 'theirs' AND v_member.ability ->> 'effect' = 'reduce_opponent_scoring' THEN
            -- Prime Hightide Rating: the card attached to the robot it faces
            IF v_x_block IS NOT NULL THEN
              v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', v_x_block ->> 'card_id', 'ability', v_x_block ->> 'ability', 'target', y.id, 'result', 'ignored ' || v_member.ability_name)));
            ELSIF v_protected THEN
              v_events := jsonb_set(v_events, ARRAY[v_opp::TEXT], (v_events -> v_opp::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', v_member.id, 'ability', v_member.ability_name, 'target', x.id, 'result', 'no effect (' || x.ability_name || ')')));
            ELSE
              v_percent := (v_member.ability ->> 'min_percent')::INTEGER
                + (v_member.ability ->> 'step')::INTEGER * floor(random() * (
                    ((v_member.ability ->> 'max_percent')::INTEGER - (v_member.ability ->> 'min_percent')::INTEGER) / (v_member.ability ->> 'step')::INTEGER + 1
                  ))::INTEGER;
              v_value := v_value * (100 - v_percent) / 100;
              v_events := jsonb_set(v_events, ARRAY[v_opp::TEXT], (v_events -> v_opp::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', v_member.id, 'ability', v_member.ability_name, 'target', x.id, 'percent', v_percent,
                'result', (100 - v_percent) || '% of prime HighTide: −' || v_percent || '% scoring power')));
            END IF;
          ELSIF v_mcard.side = 'mine' AND v_member.ability ->> 'effect' = 'networking' THEN
            -- Networking: compares with their other robots once every robot's power is known
            IF v_y_block IS NOT NULL THEN
              v_events := jsonb_set(v_events, ARRAY[v_opp::TEXT], (v_events -> v_opp::TEXT) || jsonb_build_array(jsonb_build_object(
                'card_id', v_y_block ->> 'card_id', 'ability', v_y_block ->> 'ability', 'target', x.id, 'result', 'ignored ' || v_member.ability_name)));
            ELSE
              v_networking := v_networking || jsonb_build_object(v_seat || ':' || x.id, v_member.id);
            END IF;
          END IF;
        END LOOP;

        -- Then the opposing robot's abilities: flat cuts (Certified Dumper / Dominate!!! heads), then
        -- Shot Blocker, each checked on printed scoring power
        v_cuts := '[]';
        IF v_y_active AND y.ability ->> 'effect' = 'cut_opponent_if_sum_over' AND v_px + v_py > (y.ability ->> 'threshold')::NUMERIC THEN
          v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', y.id, 'seat', v_opp, 'ability', y.ability_name, 'kind', 'minus', 'amount', (y.ability ->> 'amount')::NUMERIC));
        END IF;
        IF v_y_active AND y.ability ->> 'effect' = 'coin_cut_and_boost' AND (v_flips ->> (v_opp || ':' || y.id))::BOOLEAN THEN
          v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', y.id, 'seat', v_opp, 'ability', y.ability_name, 'kind', 'minus', 'amount', (y.ability ->> 'amount')::NUMERIC));
        END IF;
        IF v_y_active AND y.ability ->> 'effect' = 'halve_opponent_if_even' AND v_px > 0 AND v_px % 2 = 0 THEN
          v_cuts := v_cuts || jsonb_build_array(jsonb_build_object('source', y.id, 'seat', v_opp, 'ability', y.ability_name, 'kind', 'halve'));
        END IF;

        FOR v_cut IN SELECT * FROM jsonb_array_elements(v_cuts) LOOP
          IF v_protected THEN
            v_events := jsonb_set(v_events, ARRAY[(v_cut ->> 'seat')], (v_events -> (v_cut ->> 'seat')) || jsonb_build_array(jsonb_build_object(
              'card_id', v_cut ->> 'source', 'ability', v_cut ->> 'ability', 'target', x.id, 'result', 'no effect (' || x.ability_name || ')')));
            CONTINUE;
          END IF;
          v_value := CASE v_cut ->> 'kind' WHEN 'minus' THEN v_value - (v_cut ->> 'amount')::NUMERIC ELSE v_value / 2 END;
          v_events := jsonb_set(v_events, ARRAY[(v_cut ->> 'seat')], (v_events -> (v_cut ->> 'seat')) || jsonb_build_array(jsonb_build_object(
            'card_id', v_cut ->> 'source', 'ability', v_cut ->> 'ability', 'target', x.id,
            'result', CASE v_cut ->> 'kind' WHEN 'minus' THEN '−' || (v_cut ->> 'amount') || ' scoring power' ELSE 'scoring power halved' END)));
        END LOOP;

        -- Increases: Team Spirit, Dominate!!! (heads)
        IF x.ability ->> 'effect' = 'bonus_if_member_attached'
           AND (v_mslots -> v_seat::TEXT) ? i::TEXT THEN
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

  -- Networking: the robot also compares its scoring power with each of their other fielded robots
  -- (all of them if it's unmatched; one that isn't active counts as 0) and adds the difference for
  -- every one it beats
  FOR v_seat IN 1..2 LOOP
    v_opp := 3 - v_seat;
    v_me := CASE WHEN v_seat = 1 THEN p1 ELSE p2 END;
    v_them := CASE WHEN v_seat = 1 THEN p2 ELSE p1 END;
    v_order := ARRAY(SELECT jsonb_array_elements_text(v_me.submission -> 'order'));
    v_their_order := ARRAY(SELECT jsonb_array_elements_text(v_them.submission -> 'order'));
    FOR i IN 1..cardinality(v_order) LOOP
      CONTINUE WHEN NOT (v_networking ? (v_seat || ':' || v_order[i]));
      v_mine := (v_values -> v_seat::TEXT ->> v_order[i])::NUMERIC;
      v_gain := 0;
      v_wins := 0;
      FOR k IN 1..cardinality(v_their_order) LOOP
        CONTINUE WHEN k = i AND i <= v_matchups;
        v_theirs := COALESCE((v_values -> v_opp::TEXT ->> v_their_order[k])::NUMERIC, 0);
        IF v_mine > v_theirs THEN
          v_gain := v_gain + v_mine - v_theirs;
          v_wins := v_wins + 1;
        END IF;
      END LOOP;
      v_scored := jsonb_set(v_scored, ARRAY[v_seat::TEXT, v_order[i]], to_jsonb(ROUND((v_scored -> v_seat::TEXT ->> v_order[i])::NUMERIC + v_gain, 1)));
      v_card := v_networking ->> (v_seat || ':' || v_order[i]);
      v_events := jsonb_set(v_events, ARRAY[v_seat::TEXT], (v_events -> v_seat::TEXT) || jsonb_build_array(jsonb_build_object(
        'card_id', v_card, 'ability', (SELECT ability_name FROM tcg_cards WHERE id = v_card), 'target', v_order[i],
        'result', CASE WHEN v_wins = 0 THEN 'beat none of their ' || CASE WHEN i <= v_matchups THEN 'other ' ELSE '' END || 'robots'
          ELSE 'beat ' || v_wins || ' of their ' || CASE WHEN i <= v_matchups THEN 'other ' ELSE '' END || 'robots: +' || trim_scale(ROUND(v_gain, 1)) END)));
    END LOOP;
  END LOOP;

  FOR v_player IN SELECT * FROM tcg_match_players WHERE match_id = p_match ORDER BY seat LOOP
    -- Played member cards and tools leave the hand and stay on their robot for the rest of the match
    v_hand := v_player.hand;
    v_discard := v_player.discard;
    v_attached := v_player.attached;
    v_toolmap := v_player.tools;
    v_members := 0;
    v_order := ARRAY(SELECT jsonb_array_elements_text(v_player.submission -> 'order'));
    FOR v_mcard IN SELECT p.play ->> 'card_id' AS card_id, (p.play ->> 'slot')::INTEGER AS slot FROM jsonb_array_elements(v_player.submission -> 'plays') AS p(play) LOOP
      v_index := array_position(v_hand, v_mcard.card_id);
      v_hand := v_hand[:v_index - 1] || v_hand[v_index + 1:];
      v_kind := (SELECT card_kind FROM tcg_cards WHERE id = v_mcard.card_id);
      IF v_kind = 'member' THEN
        v_attached := v_attached || jsonb_build_object(v_order[v_mcard.slot], v_mcard.card_id);
        v_members := v_members + 1;
      ELSIF v_kind = 'tool' THEN
        v_toolmap := jsonb_set(v_toolmap, ARRAY[v_order[v_mcard.slot]], COALESCE(v_toolmap -> v_order[v_mcard.slot], '[]') || to_jsonb(v_mcard.card_id));
      ELSE
        v_discard := array_append(v_discard, v_mcard.card_id);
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
        attached = v_attached,
        tools = v_toolmap,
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
      'batteries', v_me.batteries,
      -- Member cards on robots, by robot (they stay for the rest of the match)
      'attached', v_me.attached,
      -- Tools on robots, by robot (they stay too)
      'tools', v_me.tools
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
      'batteries', v_them.batteries,
      'attached', COALESCE(v_them.attached, '{}'),
      'tools', COALESCE(v_them.tools, '{}')
    ) END,
    'turns', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('turn', t.turn, 'seat', t.seat, 'robot_order', to_jsonb(t.robot_order), 'plays', t.plays, 'points', t.points, 'effects', t.effects, 'robot_points', t.robot_points, 'batteries', t.batteries, 'abilities_used', to_jsonb(t.abilities_used), 'robot_scored', t.robot_scored) ORDER BY t.turn, t.seat)
      FROM tcg_match_turns t WHERE t.match_id = p_match
    ), '[]'::jsonb)
  );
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

  -- Member cards: one onto each of its fielded robots that doesn't have one yet, matchups first
  -- (ones with abilities first)
  v_hand := ARRAY(SELECT h FROM unnest(v_me.hand) h JOIN tcg_cards c ON c.id = h WHERE c.card_kind = 'member' ORDER BY (c.ability IS NOT NULL) DESC, random());
  FOR i IN 1..cardinality(v_order) LOOP
    EXIT WHEN cardinality(v_hand) = 0;
    CONTINUE WHEN v_me.attached ? v_order[i];
    v_card := v_hand[1];
    v_hand := v_hand[2:];
    v_plays := v_plays || jsonb_build_array(jsonb_build_object('slot', i, 'card_id', v_card));
  END LOOP;

  -- Tools: every one in its hand, onto its matched robots in turn
  v_hand := ARRAY(SELECT h FROM unnest(v_me.hand) h JOIN tcg_cards c ON c.id = h WHERE c.card_kind = 'tool' ORDER BY random());
  FOR i IN 1..cardinality(v_hand) LOOP
    v_plays := v_plays || jsonb_build_array(jsonb_build_object('slot', 1 + (i - 1) % GREATEST(v_matchups, 1), 'card_id', v_hand[i]));
  END LOOP;

  UPDATE tcg_match_players
  SET submission = jsonb_build_object('order', to_jsonb(v_order), 'plays', v_plays, 'abilities', to_jsonb(v_on))
  WHERE match_id = p_match AND seat = 2;
END;
$$;
