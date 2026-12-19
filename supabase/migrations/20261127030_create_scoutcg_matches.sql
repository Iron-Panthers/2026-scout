-- ScouTCG matches: two players, each with a deck, playing turn by turn (each submits whenever
-- they like). Everything happens in the functions below, so hands, draw piles and each turn's
-- secret picks stay on the server; the app reads a match through get_tcg_match(), which shows
-- the caller their own cards and only counts of their opponent's.
--
-- Rules (keep in sync with src/lib/scoutcg.ts):
-- * Decks: 1-4 robot cards (team cards; no duplicates), the rest non-robots (duplicates allowed),
--   only cards you own. Exactly 25 cards once tcg_full_deck_required() is turned on.
-- * Robots stay out of the draw pile. Before turn 1 each player picks 1-3 robots to be PLAYING
--   (the rest are BACKUPS; swaps come later) and draws until they hold 3 cards.
-- * Each turn both players draw a card, then secretly choose an order for their playing robots
--   and may play one member card into each matchup. Matchup i pits each player's i-th robot
--   against the other's; there are as many matchups as the smaller number of playing robots.
--   Played cards go to the discard pile for good. There's no hand limit.
-- * At the end of the turn each ACTIVE playing robot adds its scoring power to its player's
--   score. Turn 1 is AUTO: its points count double.
-- * First to 50 wins. Both on the same turn: higher score, then more auto points, then more
--   member cards played; still tied, both win.

-- What each card scores per turn while active (none have one yet: they score 0)
ALTER TABLE tcg_cards ADD COLUMN IF NOT EXISTS scoring_power INTEGER;

CREATE TABLE IF NOT EXISTS tcg_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'challenge': player1 invited player2; 'queue': matched from the open queue
  source TEXT NOT NULL CHECK (source IN ('challenge', 'queue')),
  status TEXT NOT NULL CHECK (status IN ('challenge', 'queued', 'setup', 'active', 'finished', 'declined', 'cancelled')),
  player1 UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Null while waiting in the queue
  player2 UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  -- 0 during setup; 1 is Auto
  turn INTEGER NOT NULL DEFAULT 0,
  winner TEXT CHECK (winner IN ('p1', 'p2', 'both')),
  finish_reason TEXT CHECK (finish_reason IN ('points', 'forfeit')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  CHECK (player2 IS NULL OR player2 <> player1)
);

CREATE INDEX IF NOT EXISTS tcg_matches_player1_idx ON tcg_matches (player1);
CREATE INDEX IF NOT EXISTS tcg_matches_player2_idx ON tcg_matches (player2);
CREATE INDEX IF NOT EXISTS tcg_matches_queued_idx ON tcg_matches (created_at) WHERE status = 'queued';

-- Each player's side of a match (private: read only through get_tcg_match)
CREATE TABLE IF NOT EXISTS tcg_match_players (
  match_id UUID NOT NULL REFERENCES tcg_matches(id) ON DELETE CASCADE,
  seat SMALLINT NOT NULL CHECK (seat IN (1, 2)),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  deck_name TEXT NOT NULL,
  -- The deck's robots (kept out of the draw pile)
  robots TEXT[] NOT NULL,
  -- Playing robots: [{"card_id", "active"}]
  playing JSONB NOT NULL DEFAULT '[]',
  draw_pile TEXT[] NOT NULL,
  hand TEXT[] NOT NULL DEFAULT '{}',
  discard TEXT[] NOT NULL DEFAULT '{}',
  score INTEGER NOT NULL DEFAULT 0,
  auto_score INTEGER NOT NULL DEFAULT 0,
  members_played INTEGER NOT NULL DEFAULT 0,
  setup_done BOOLEAN NOT NULL DEFAULT false,
  -- This turn's picks until both players have submitted: {"order": [...], "plays": [{"slot", "card_id"}]}
  submission JSONB,
  PRIMARY KEY (match_id, seat),
  UNIQUE (match_id, user_id)
);

-- What each player did on each finished turn (shown to both players once the turn is over)
CREATE TABLE IF NOT EXISTS tcg_match_turns (
  match_id UUID NOT NULL REFERENCES tcg_matches(id) ON DELETE CASCADE,
  turn INTEGER NOT NULL,
  seat SMALLINT NOT NULL CHECK (seat IN (1, 2)),
  robot_order TEXT[] NOT NULL,
  plays JSONB NOT NULL,
  points INTEGER NOT NULL,
  resolved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, turn, seat)
);

ALTER TABLE tcg_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE tcg_match_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE tcg_match_turns ENABLE ROW LEVEL SECURITY;

-- Players can see their matches' rows (for live updates); writes only go through the functions.
-- tcg_match_players has no policy at all: nobody reads it directly.
DROP POLICY IF EXISTS "Players can view their matches" ON tcg_matches;
CREATE POLICY "Players can view their matches" ON tcg_matches FOR SELECT
  USING (auth.uid() = player1 OR auth.uid() = player2);
DROP POLICY IF EXISTS "Players can view their matches' turns" ON tcg_match_turns;
CREATE POLICY "Players can view their matches' turns" ON tcg_match_turns FOR SELECT
  USING (EXISTS (SELECT 1 FROM tcg_matches m WHERE m.id = match_id AND (auth.uid() = m.player1 OR auth.uid() = m.player2)));

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE tcg_matches;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by players)
-- ---------------------------------------------------------------------------

-- Whether decks must hold exactly 25 cards. Off until the sets have enough non-robot cards.
CREATE OR REPLACE FUNCTION tcg_full_deck_required() RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$ SELECT false $$;

-- Seats a player in a match with one of their decks: checks the deck, shuffles its non-robots
-- into the draw pile and draws the opening hand.
CREATE OR REPLACE FUNCTION tcg_take_seat(p_match UUID, p_seat SMALLINT, p_user UUID, p_deck_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deck tcg_decks%ROWTYPE;
  v_robots TEXT[];
  v_pile TEXT[];
  v_bad TEXT;
BEGIN
  SELECT * INTO v_deck FROM tcg_decks WHERE id = p_deck_id AND user_id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose one of your decks';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(v_deck.card_ids) AS d(card_id) WHERE NOT EXISTS (SELECT 1 FROM tcg_cards c WHERE c.id = d.card_id)) THEN
    RAISE EXCEPTION 'Some cards in "%" no longer exist', v_deck.name;
  END IF;
  SELECT COALESCE(array_agg(id), '{}') INTO v_robots
  FROM unnest(v_deck.card_ids) id JOIN tcg_cards c USING (id) WHERE c.card_kind = 'team';
  IF cardinality(v_robots) < 1 OR cardinality(v_robots) > 4 THEN
    RAISE EXCEPTION '"%" needs 1 to 4 robot cards', v_deck.name;
  END IF;
  IF (SELECT count(DISTINCT r) FROM unnest(v_robots) r) < cardinality(v_robots) THEN
    RAISE EXCEPTION '"%" has the same robot more than once', v_deck.name;
  END IF;
  IF cardinality(v_deck.card_ids) > 25 OR (tcg_full_deck_required() AND cardinality(v_deck.card_ids) <> 25) THEN
    RAISE EXCEPTION '"%" must have exactly 25 cards', v_deck.name;
  END IF;

  -- Copies in the deck beyond what the binder holds
  SELECT c.team_name INTO v_bad
  FROM (SELECT id, count(*) AS n FROM unnest(v_deck.card_ids) id GROUP BY id) d
  JOIN tcg_cards c ON c.id = d.id
  LEFT JOIN user_tcg_cards u ON u.user_id = p_user AND u.card_id = d.id
  WHERE d.n > COALESCE(u.count, 0)
  LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '"%" has more copies of % than you own', v_deck.name, v_bad;
  END IF;

  SELECT COALESCE(array_agg(id ORDER BY random()), '{}') INTO v_pile
  FROM unnest(v_deck.card_ids) id JOIN tcg_cards c USING (id) WHERE c.card_kind <> 'team';

  INSERT INTO tcg_match_players (match_id, seat, user_id, deck_name, robots, draw_pile, hand)
  VALUES (p_match, p_seat, p_user, v_deck.name, v_robots, v_pile[4:], v_pile[1:3]);
END;
$$;

-- Moves the top card of a player's draw pile into their hand (nothing if it's empty)
CREATE OR REPLACE FUNCTION tcg_draw(p_match UUID, p_seat SMALLINT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE tcg_match_players
  SET hand = hand || draw_pile[1:1], draw_pile = draw_pile[2:]
  WHERE match_id = p_match AND seat = p_seat;
$$;

-- Ends the current turn once both players have submitted: plays the cards, resolves the
-- matchups, scores, and either finishes the match or starts the next turn (both draw).
CREATE OR REPLACE FUNCTION tcg_resolve_turn(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_turn INTEGER;
  v_player tcg_match_players%ROWTYPE;
  v_hand TEXT[];
  v_discard TEXT[];
  v_card TEXT;
  v_index INTEGER;
  v_members INTEGER;
  v_points INTEGER;
  p1 tcg_match_players%ROWTYPE;
  p2 tcg_match_players%ROWTYPE;
  v_winner TEXT;
BEGIN
  SELECT turn INTO v_turn FROM tcg_matches WHERE id = p_match;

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

    -- Main moves (matchup by matchup) and played cards' effects go here once cards have them

    -- Every active playing robot scores; Auto (turn 1) counts double
    SELECT COALESCE(SUM(c.scoring_power), 0) * CASE WHEN v_turn = 1 THEN 2 ELSE 1 END INTO v_points
    FROM jsonb_array_elements(v_player.playing) robot
    JOIN tcg_cards c ON c.id = robot ->> 'card_id'
    WHERE (robot ->> 'active')::boolean;

    INSERT INTO tcg_match_turns (match_id, turn, seat, robot_order, plays, points)
    VALUES (
      p_match, v_turn, v_player.seat,
      ARRAY(SELECT jsonb_array_elements_text(v_player.submission -> 'order')),
      v_player.submission -> 'plays', v_points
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

REVOKE ALL ON FUNCTION tcg_take_seat(UUID, SMALLINT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tcg_draw(UUID, SMALLINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tcg_resolve_turn(UUID) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Finding an opponent
-- ---------------------------------------------------------------------------

-- Challenges another user with one of your decks; they accept with a deck of theirs.
CREATE OR REPLACE FUNCTION challenge_tcg_player(p_opponent UUID, p_deck_id UUID)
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
  IF p_opponent IS NULL OR p_opponent = v_user THEN
    RAISE EXCEPTION 'Choose someone else to challenge';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_opponent) THEN
    RAISE EXCEPTION 'That player doesn''t exist';
  END IF;

  INSERT INTO tcg_matches (source, status, player1, player2)
  VALUES ('challenge', 'challenge', v_user, p_opponent)
  RETURNING id INTO v_match;
  PERFORM tcg_take_seat(v_match, 1::SMALLINT, v_user, p_deck_id);
  RETURN v_match;
END;
$$;

-- Accepts a challenge with one of your decks, or declines it (no deck).
CREATE OR REPLACE FUNCTION respond_tcg_challenge(p_match UUID, p_deck_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match tcg_matches%ROWTYPE;
BEGIN
  SELECT * INTO v_match FROM tcg_matches WHERE id = p_match FOR UPDATE;
  IF NOT FOUND OR v_match.player2 IS DISTINCT FROM auth.uid() OR v_match.status <> 'challenge' THEN
    RAISE EXCEPTION 'That challenge isn''t open';
  END IF;

  IF p_deck_id IS NULL THEN
    UPDATE tcg_matches SET status = 'declined', updated_at = now() WHERE id = p_match;
  ELSE
    PERFORM tcg_take_seat(p_match, 2::SMALLINT, auth.uid(), p_deck_id);
    UPDATE tcg_matches SET status = 'setup', updated_at = now() WHERE id = p_match;
  END IF;
END;
$$;

-- Joins the open queue with one of your decks: pairs you with whoever has waited longest, or
-- waits for the next player. Returns the match (the same one if you're already waiting).
CREATE OR REPLACE FUNCTION join_tcg_queue(p_deck_id UUID)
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

  SELECT id INTO v_match FROM tcg_matches WHERE status = 'queued' AND player1 = v_user LIMIT 1;
  IF v_match IS NOT NULL THEN
    RETURN v_match;
  END IF;

  SELECT id INTO v_match FROM tcg_matches
  WHERE status = 'queued' AND player1 <> v_user
  ORDER BY created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_match IS NOT NULL THEN
    UPDATE tcg_matches SET player2 = v_user, status = 'setup', updated_at = now() WHERE id = v_match;
    PERFORM tcg_take_seat(v_match, 2::SMALLINT, v_user, p_deck_id);
  ELSE
    INSERT INTO tcg_matches (source, status, player1) VALUES ('queue', 'queued', v_user) RETURNING id INTO v_match;
    PERFORM tcg_take_seat(v_match, 1::SMALLINT, v_user, p_deck_id);
  END IF;
  RETURN v_match;
END;
$$;

-- Withdraws your challenge or leaves the queue (before anyone has joined).
CREATE OR REPLACE FUNCTION cancel_tcg_match(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE tcg_matches SET status = 'cancelled', updated_at = now()
  WHERE id = p_match AND player1 = auth.uid() AND status IN ('challenge', 'queued');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That can''t be cancelled any more';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Playing
-- ---------------------------------------------------------------------------

-- The caller's seat in a match they're playing (locks the match), or an error.
CREATE OR REPLACE FUNCTION tcg_my_seat(p_match UUID, p_status TEXT)
RETURNS SMALLINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match tcg_matches%ROWTYPE;
BEGIN
  SELECT * INTO v_match FROM tcg_matches WHERE id = p_match FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR auth.uid() NOT IN (v_match.player1, v_match.player2) THEN
    RAISE EXCEPTION 'That match isn''t yours';
  END IF;
  IF v_match.status <> p_status THEN
    RAISE EXCEPTION 'That match has moved on. Refresh to see where it is.';
  END IF;
  RETURN CASE WHEN auth.uid() = v_match.player1 THEN 1 ELSE 2 END;
END;
$$;
REVOKE ALL ON FUNCTION tcg_my_seat(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- Before turn 1: chooses your 1-3 playing robots. Once both players have, Auto starts and both draw.
CREATE OR REPLACE FUNCTION choose_tcg_playing_robots(p_match UUID, p_robots TEXT[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat SMALLINT := tcg_my_seat(p_match, 'setup');
  v_me tcg_match_players%ROWTYPE;
BEGIN
  SELECT * INTO v_me FROM tcg_match_players WHERE match_id = p_match AND seat = v_seat;
  IF v_me.setup_done THEN
    RAISE EXCEPTION 'You''ve already chosen your robots';
  END IF;
  IF COALESCE(cardinality(p_robots), 0) < 1 OR cardinality(p_robots) > 3 THEN
    RAISE EXCEPTION 'Choose 1 to 3 robots to play';
  END IF;
  IF (SELECT count(DISTINCT r) FROM unnest(p_robots) r) < cardinality(p_robots) OR NOT (p_robots <@ v_me.robots) THEN
    RAISE EXCEPTION 'Choose robots from your deck, each once';
  END IF;

  UPDATE tcg_match_players
  SET playing = (SELECT jsonb_agg(jsonb_build_object('card_id', r, 'active', true) ORDER BY i) FROM unnest(p_robots) WITH ORDINALITY AS t(r, i)),
      setup_done = true
  WHERE match_id = p_match AND seat = v_seat;

  IF (SELECT bool_and(setup_done) FROM tcg_match_players WHERE match_id = p_match) THEN
    UPDATE tcg_matches SET status = 'active', turn = 1, updated_at = now() WHERE id = p_match;
    PERFORM tcg_draw(p_match, 1::SMALLINT);
    PERFORM tcg_draw(p_match, 2::SMALLINT);
  ELSE
    UPDATE tcg_matches SET updated_at = now() WHERE id = p_match;
  END IF;
END;
$$;

-- Submits your picks for this turn: the order of all your playing robots, and the member cards
-- you play into matchups ([{"slot": 1, "card_id": ...}], at most one per matchup). Once both
-- players have submitted, the turn resolves.
CREATE OR REPLACE FUNCTION submit_tcg_turn(p_match UUID, p_order TEXT[], p_plays JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat SMALLINT := tcg_my_seat(p_match, 'active');
  v_me tcg_match_players%ROWTYPE;
  v_matchups INTEGER;
  v_hand TEXT[];
  v_slots INTEGER[] := '{}';
  v_play JSONB;
  v_slot INTEGER;
  v_card TEXT;
  v_index INTEGER;
BEGIN
  SELECT * INTO v_me FROM tcg_match_players WHERE match_id = p_match AND seat = v_seat;
  IF v_me.submission IS NOT NULL THEN
    RAISE EXCEPTION 'You''ve already submitted this turn';
  END IF;

  -- Every playing robot, each once
  IF (SELECT array_agg(r ORDER BY r) FROM unnest(p_order) r)
     IS DISTINCT FROM (SELECT array_agg(robot ->> 'card_id' ORDER BY robot ->> 'card_id') FROM jsonb_array_elements(v_me.playing) robot) THEN
    RAISE EXCEPTION 'Put each of your playing robots in the order once';
  END IF;

  -- As many matchups as the smaller number of playing robots
  SELECT LEAST(jsonb_array_length(v_me.playing), jsonb_array_length(o.playing)) INTO v_matchups
  FROM tcg_match_players o WHERE o.match_id = p_match AND o.seat <> v_seat;

  v_hand := v_me.hand;
  FOR v_play IN SELECT * FROM jsonb_array_elements(COALESCE(p_plays, '[]'::jsonb)) LOOP
    v_slot := (v_play ->> 'slot')::INTEGER;
    v_card := v_play ->> 'card_id';
    IF v_slot IS NULL OR v_slot < 1 OR v_slot > v_matchups THEN
      RAISE EXCEPTION 'There are only % matchups this turn', v_matchups;
    END IF;
    IF v_slot = ANY (v_slots) THEN
      RAISE EXCEPTION 'Only one card can be played into each matchup';
    END IF;
    v_slots := array_append(v_slots, v_slot);
    IF (SELECT card_kind FROM tcg_cards WHERE id = v_card) IS DISTINCT FROM 'member' THEN
      RAISE EXCEPTION 'Only member cards can be played into a matchup';
    END IF;
    v_index := array_position(v_hand, v_card);
    IF v_index IS NULL THEN
      RAISE EXCEPTION 'That card isn''t in your hand';
    END IF;
    v_hand := v_hand[:v_index - 1] || v_hand[v_index + 1:];
  END LOOP;

  UPDATE tcg_match_players
  SET submission = jsonb_build_object('order', to_jsonb(p_order), 'plays', COALESCE(p_plays, '[]'::jsonb))
  WHERE match_id = p_match AND seat = v_seat;

  IF (SELECT bool_and(submission IS NOT NULL) FROM tcg_match_players WHERE match_id = p_match) THEN
    PERFORM tcg_resolve_turn(p_match);
  ELSE
    UPDATE tcg_matches SET updated_at = now() WHERE id = p_match;
  END IF;
END;
$$;

-- Concedes a match (during setup or play): your opponent wins.
CREATE OR REPLACE FUNCTION forfeit_tcg_match(p_match UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match tcg_matches%ROWTYPE;
BEGIN
  SELECT * INTO v_match FROM tcg_matches WHERE id = p_match FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR auth.uid() NOT IN (v_match.player1, v_match.player2) OR v_match.status NOT IN ('setup', 'active') THEN
    RAISE EXCEPTION 'That match can''t be forfeited';
  END IF;
  UPDATE tcg_matches
  SET status = 'finished', winner = CASE WHEN auth.uid() = v_match.player1 THEN 'p2' ELSE 'p1' END,
      finish_reason = 'forfeit', finished_at = now(), updated_at = now()
  WHERE id = p_match;
END;
$$;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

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
      SELECT jsonb_agg(jsonb_build_object('turn', t.turn, 'seat', t.seat, 'robot_order', to_jsonb(t.robot_order), 'plays', t.plays, 'points', t.points) ORDER BY t.turn, t.seat)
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
      'my_seat', CASE WHEN m.player1 = auth.uid() THEN 1 ELSE 2 END,
      'winner', m.winner,
      'finish_reason', m.finish_reason,
      'updated_at', m.updated_at,
      'opponent_id', o.id,
      'opponent_name', o.name,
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
  FOREACH f IN ARRAY ARRAY[
    'challenge_tcg_player(UUID, UUID)', 'respond_tcg_challenge(UUID, UUID)', 'join_tcg_queue(UUID)',
    'cancel_tcg_match(UUID)', 'choose_tcg_playing_robots(UUID, TEXT[])', 'submit_tcg_turn(UUID, TEXT[], JSONB)',
    'forfeit_tcg_match(UUID)', 'get_tcg_match(UUID)', 'list_my_tcg_matches()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END;
$$;
