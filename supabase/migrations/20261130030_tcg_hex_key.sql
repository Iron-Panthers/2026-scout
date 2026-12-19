-- A new common tool: the Hex Key, "Multipurpose": reduce the battery cost of this robot's ability
-- by 1. Tools stack, so two Hex Keys take off 2, but a cost never goes below 0. It works from the
-- round it's played (so it can pay for an ability switched on that same round), and an ability it
-- makes free is always on, like one printed free (Team Spirit).

-- team_number is 0: a tool isn't any team's
INSERT INTO tcg_cards (id, pack_id, number, team_number, team_name, location, image_url, rarity, card_kind, ability_name, ability_text, ability)
VALUES ('mttd26-t-hex-key', 'mttd26', 20000, 0, 'Hex Key', NULL, '/tcg/tools/hex-key.jpg', 'common', 'tool',
  'Multipurpose', 'Reduce the battery cost of this robot''s ability by 1.', '{"effect": "reduce_battery_cost", "amount": 1}')
ON CONFLICT (id) DO NOTHING;

-- Renumber the set (Commons first; within a rarity, team cards, then member cards, then tools); card ids stay
UPDATE tcg_cards SET number = number + 100000 WHERE number < 100000;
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

-- What a robot's ability costs this round: its printed cost, less what the tools on it take off
-- (p_tools: their card ids), never below 0
CREATE OR REPLACE FUNCTION tcg_ability_cost(p_card TEXT, p_tools JSONB) RETURNS INTEGER LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT GREATEST(COALESCE(c.battery_cost, 0) - COALESCE((
    SELECT sum(COALESCE((t.ability ->> 'amount')::INTEGER, 1))
    FROM jsonb_array_elements_text(COALESCE(p_tools, '[]'::jsonb)) AS tool(id) JOIN tcg_cards t ON t.id = tool.id
    WHERE t.ability ->> 'effect' = 'reduce_battery_cost'), 0), 0)::INTEGER
  FROM tcg_cards c WHERE c.id = p_card;
$$;

-- Submits your picks for this turn: the order of the robots you field (all your playing robots,
-- except one sitting out, which a backup replaces), and the member cards and tools you play onto
-- them ([{"slot": 1, "card_id": ...}], slot = the robot's place in the order). Any fielded robot
-- can take them, matched or not: one member card per robot for the whole match (they stay on
-- their robot), and any number of tools (which stay too). Once both players have submitted,
-- the turn resolves. p_abilities: the matched robots whose abilities you switch on this round;
-- their costs (less what Hex Keys on them take off, counting ones played now) can't add up to more
-- than your batteries. Free abilities are always on, including ones Hex Keys have made free.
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
  -- Tools played this round, by robot
  v_new_tools JSONB := '{}';
  v_abilities TEXT[];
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
    IF v_kind = 'tool' THEN
      v_new_tools := jsonb_set(v_new_tools, ARRAY[p_order[v_slot]], COALESCE(v_new_tools -> p_order[v_slot], '[]') || to_jsonb(v_card));
    END IF;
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
    SELECT tcg_ability_cost(id, COALESCE(v_me.tools -> id, '[]') || COALESCE(v_new_tools -> id, '[]')) INTO v_cost
    FROM tcg_cards WHERE id = v_ability AND ability IS NOT NULL AND battery_cost IS NOT NULL;
    IF v_cost IS NULL THEN
      RAISE EXCEPTION 'That robot has no ability to use';
    END IF;
    v_spent := v_spent + v_cost;
  END LOOP;
  IF v_spent > v_me.batteries THEN
    RAISE EXCEPTION 'Those abilities need % batteries, but you only have %', v_spent, v_me.batteries;
  END IF;

  -- Matched robots' abilities that Hex Keys have made free are always on
  v_abilities := COALESCE(p_abilities, '{}') || ARRAY(
    SELECT c.id FROM unnest(p_order[1:v_matchups]) r JOIN tcg_cards c ON c.id = r
    WHERE c.ability IS NOT NULL AND COALESCE(c.battery_cost, 0) > 0 AND NOT (c.id = ANY (COALESCE(p_abilities, '{}')))
      AND tcg_ability_cost(c.id, COALESCE(v_me.tools -> c.id, '[]') || COALESCE(v_new_tools -> c.id, '[]')) = 0);

  UPDATE tcg_match_players
  SET submission = jsonb_build_object('order', to_jsonb(p_order), 'plays', COALESCE(p_plays, '[]'::jsonb), 'abilities', to_jsonb(v_abilities))
  WHERE match_id = p_match AND seat = v_seat;

  IF (SELECT bool_and(submission IS NOT NULL) FROM tcg_match_players WHERE match_id = p_match) THEN
    PERFORM tcg_resolve_turn(p_match);
  ELSE
    UPDATE tcg_matches SET updated_at = now() WHERE id = p_match;
  END IF;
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
  v_slot INTEGER;
  v_next INTEGER := 0;
  -- Tools it plays this round, by slot
  v_slot_tools JSONB := '{}';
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

  -- Tools: every one in its hand, onto its matched robots in turn; a Hex Key goes onto the matched
  -- robot whose ability (one worth using) still costs the most
  v_hand := ARRAY(SELECT h FROM unnest(v_me.hand) h JOIN tcg_cards c ON c.id = h WHERE c.card_kind = 'tool' ORDER BY random());
  FOR i IN 1..cardinality(v_hand) LOOP
    v_slot := NULL;
    IF (SELECT ability ->> 'effect' FROM tcg_cards WHERE id = v_hand[i]) = 'reduce_battery_cost' THEN
      SELECT s INTO v_slot FROM generate_series(1, LEAST(v_matchups, cardinality(v_order))) AS s JOIN tcg_cards c ON c.id = v_order[s]
      WHERE c.ability IS NOT NULL
        AND tcg_ai_ability_value(c.ability ->> 'effect', v_last, cardinality(v_me.draw_pile), cardinality(v_them.hand)) > 0
        AND tcg_ability_cost(c.id, COALESCE(v_me.tools -> c.id, '[]') || COALESCE(v_slot_tools -> s::TEXT, '[]')) > 0
      ORDER BY tcg_ability_cost(c.id, COALESCE(v_me.tools -> c.id, '[]') || COALESCE(v_slot_tools -> s::TEXT, '[]')) DESC, random()
      LIMIT 1;
    END IF;
    IF v_slot IS NULL THEN
      v_next := v_next + 1;
      v_slot := 1 + (v_next - 1) % GREATEST(v_matchups, 1);
    END IF;
    v_slot_tools := jsonb_set(v_slot_tools, ARRAY[v_slot::TEXT], COALESCE(v_slot_tools -> v_slot::TEXT, '[]') || to_jsonb(v_hand[i]));
    v_plays := v_plays || jsonb_build_array(jsonb_build_object('slot', v_slot, 'card_id', v_hand[i]));
  END LOOP;

  -- Abilities (after its tools, which can make them cheaper): ones Hex Keys have made free are
  -- always on; then best value per battery first, while the batteries last
  v_budget := v_me.batteries;
  FOR v_pick IN
    SELECT * FROM (
      SELECT c.id,
             tcg_ability_cost(c.id, COALESCE(v_me.tools -> c.id, '[]') || COALESCE(v_slot_tools -> r.n::TEXT, '[]')) AS cost,
             tcg_ai_ability_value(c.ability ->> 'effect', v_last, cardinality(v_me.draw_pile), cardinality(v_them.hand)) AS value
      FROM unnest(v_order[1:v_matchups]) WITH ORDINALITY AS r(id, n) JOIN tcg_cards c ON c.id = r.id
      WHERE c.ability IS NOT NULL AND COALESCE(c.battery_cost, 0) > 0
    ) a
    ORDER BY a.cost = 0 DESC, a.value / GREATEST(a.cost, 1) DESC, random()
  LOOP
    IF v_pick.cost = 0 OR (v_pick.value > 0 AND v_pick.cost <= v_budget) THEN
      v_on := array_append(v_on, v_pick.id);
      v_budget := v_budget - v_pick.cost;
    END IF;
  END LOOP;

  UPDATE tcg_match_players
  SET submission = jsonb_build_object('order', to_jsonb(v_order), 'plays', v_plays, 'abilities', to_jsonb(v_on))
  WHERE match_id = p_match AND seat = 2;
END;
$$;
