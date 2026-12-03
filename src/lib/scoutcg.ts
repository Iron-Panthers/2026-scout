import { supabase } from "@/lib/supabase";
import { deleteDevTcgDeck, getDevTcgDecks, isDevModeActive, saveDevTcgDeck } from "@/lib/devMode";
import type { TcgCard } from "@/lib/tcg";

// ---------------------------------------------------------------------------
// ScouTCG rules (the game played with ScouTCG cards)
// ---------------------------------------------------------------------------

/** Rounds a match can last (picked when it's started); whoever has more points after the last one wins. */
export const SCOUTCG_MIN_ROUNDS = 1;
export const SCOUTCG_MAX_ROUNDS = 20;
export const SCOUTCG_DEFAULT_ROUNDS = 5;
/** Cards in a full deck. */
export const SCOUTCG_DECK_SIZE = 25;
/** Most robot cards a deck can hold. */
export const SCOUTCG_MAX_ROBOTS = 4;
/** Fewest non-robot cards a full deck holds (DECK_SIZE − MAX_ROBOTS). */
export const SCOUTCG_MIN_NON_ROBOTS = SCOUTCG_DECK_SIZE - SCOUTCG_MAX_ROBOTS;
/**
 * Whether a deck must be exactly 25 cards (so at least 21 non-robots). Off for now: only one
 * non-robot card exists, so nobody could build a legal deck. Turn on once the set has enough,
 * together with tcg_full_deck_required() on the server.
 */
export const SCOUTCG_ENFORCE_FULL_DECK = false;
/** Most robots PLAYING at once; the rest are BACKUPS. */
export const SCOUTCG_MAX_PLAYING = 3;
/** Cards in each player's opening hand. */
export const SCOUTCG_OPENING_HAND = 3;

/** Most copies of any one non-robot card in a deck (robots: 1). */
export const SCOUTCG_MAX_COPIES = 2;

/**
 * What a robot's ability costs this round: its printed battery cost, less what the tools on it
 * take off (a Hex Key: 1 each), never below 0. An ability that comes to 0 is free and always on.
 */
export function abilityCost(robot: TcgCard | undefined, tools: Array<TcgCard | undefined>): number {
  const off = tools.reduce((sum, tool) => sum + (tool?.ability?.effect === "reduce_battery_cost" ? (tool.ability.amount ?? 1) : 0), 0);
  return Math.max(0, (robot?.battery_cost ?? 0) - off);
}

/** Fewest robot cards a deck can hold. */
export const SCOUTCG_MIN_ROBOTS = 1;

/** Robot cards are the team cards; member cards and tools are non-robots. */
export function isRobotCard(card: Pick<TcgCard, "card_kind">): boolean {
  return (card.card_kind ?? "team") === "team";
}

/** A saved deck. `card_ids` has one entry per copy. */
export interface TcgDeck {
  id: string;
  name: string;
  card_ids: string[];
  updated_at: string;
}

/**
 * Everything wrong with a deck, for the deck builder and (later) the match lobby; empty when
 * it can be played. `owned` is the player's binder (copies per card id).
 */
export function deckProblems(cardIds: string[], cardsById: Map<string, TcgCard>, owned: Map<string, number>): string[] {
  const problems: string[] = [];
  const copies = new Map<string, number>();
  for (const id of cardIds) copies.set(id, (copies.get(id) ?? 0) + 1);

  const cards = cardIds.map((id) => cardsById.get(id)).filter((card): card is TcgCard => !!card);
  if (cards.length < cardIds.length) problems.push("Some cards in this deck no longer exist.");

  const robots = cards.filter(isRobotCard);
  if (robots.length === 0) problems.push("Add at least one robot card.");
  if (robots.length > SCOUTCG_MAX_ROBOTS) problems.push(`A deck can have at most ${SCOUTCG_MAX_ROBOTS} robots.`);
  if (new Set(robots.map((card) => card.id)).size < robots.length) problems.push("Each robot can only be in a deck once.");

  if (cardIds.length > SCOUTCG_DECK_SIZE || (SCOUTCG_ENFORCE_FULL_DECK && cardIds.length < SCOUTCG_DECK_SIZE)) {
    problems.push(`A deck needs exactly ${SCOUTCG_DECK_SIZE} cards.`);
  }

  for (const [id, count] of copies) {
    const copyCard = cardsById.get(id);
    if (copyCard && !isRobotCard(copyCard) && count > SCOUTCG_MAX_COPIES) {
      problems.push(`A deck can have at most ${SCOUTCG_MAX_COPIES} copies of ${copyCard.team_name}.`);
    }
    const have = owned.get(id) ?? 0;
    if (count > have) {
      const name = cardsById.get(id)?.team_name ?? "a card";
      problems.push(have === 0 ? `You don't own ${name}.` : `You only own ${have} of ${name}.`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Decks (the account's in Supabase; the sandbox's in dev mode)
// ---------------------------------------------------------------------------

export async function getTcgDecks(userId: string): Promise<TcgDeck[]> {
  if (isDevModeActive()) return getDevTcgDecks(userId);
  const { data, error } = await supabase
    .from("tcg_decks")
    .select("id, name, card_ids, updated_at")
    .eq("user_id", userId)
    .order("created_at");
  if (error) {
    console.error("Error loading decks:", error);
    return [];
  }
  return (data ?? []) as TcgDeck[];
}

/** Saves a deck (a new one when it has no id) and returns it as stored. */
export async function saveTcgDeck(userId: string, deck: { id?: string; name: string; card_ids: string[] }): Promise<TcgDeck> {
  if (isDevModeActive()) return saveDevTcgDeck(userId, deck);
  const row = { user_id: userId, name: deck.name, card_ids: deck.card_ids };
  const query = deck.id
    ? supabase.from("tcg_decks").update(row).eq("id", deck.id)
    : supabase.from("tcg_decks").insert(row);
  const { data, error } = await query.select("id, name, card_ids, updated_at").single();
  if (error) throw error;
  return data as TcgDeck;
}

export async function deleteTcgDeck(userId: string, deckId: string): Promise<void> {
  if (isDevModeActive()) return deleteDevTcgDeck(userId, deckId);
  const { error } = await supabase.from("tcg_decks").delete().eq("id", deckId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Matches (all moves go through the server: see 20261127030_create_scoutcg_matches.sql)
// ---------------------------------------------------------------------------

export type TcgMatchStatus = "challenge" | "queued" | "setup" | "active" | "finished" | "declined" | "cancelled";
export type TcgWinner = "p1" | "p2" | "both";

/** A match in the player's list. */
export interface TcgMatchSummary {
  id: string;
  source: "challenge" | "queue" | "ai";
  status: TcgMatchStatus;
  turn: number;
  /** How many rounds the match lasts. */
  rounds: number;
  my_seat: 1 | 2;
  winner: TcgWinner | null;
  finish_reason: "points" | "forfeit" | null;
  updated_at: string;
  opponent_id: string | null;
  opponent_name: string | null;
  my_score: number | null;
  opponent_score: number | null;
  /** Something for this player to do: answer a challenge, pick robots, or submit a turn. */
  my_turn: boolean;
}

export interface TcgPlayingRobot {
  card_id: string;
  active: boolean;
}

/** A card played onto a robot: `slot` is the robot's place in the order (1 = first). */
export interface TcgPlay {
  slot: number;
  card_id: string;
}

/** A match as the signed-in player sees it. */
export interface TcgMatchView {
  id: string;
  source: "challenge" | "queue" | "ai";
  status: TcgMatchStatus;
  /** 0 during setup; 1 is Auto. */
  turn: number;
  /** Matchups this round: as many as the player fielding fewer robots. */
  matchups: number | null;
  /** How many rounds the match lasts. */
  rounds: number;
  my_seat: 1 | 2;
  winner: TcgWinner | null;
  finish_reason: "points" | "forfeit" | null;
  updated_at: string;
  me: {
    deck_name: string;
    robots: string[];
    playing: TcgPlayingRobot[];
    hand: string[];
    draw_count: number;
    discard: string[];
    score: number;
    auto_score: number;
    members_played: number;
    setup_done: boolean;
    submission: { order: string[]; plays: TcgPlay[]; abilities?: string[] } | null;
    /** A playing robot that has to sit out this round (Mixtape); a backup fills in for it. */
    subbed_out: string | null;
    /** This round's roll: batteries to switch abilities on with. */
    batteries: number;
    /** Member cards on robots, by robot: they stay for the rest of the match (one per robot). */
    attached?: Record<string, string>;
    /** Tools on robots, by robot: they stay too (any number per robot). */
    tools?: Record<string, string[]>;
  } | null;
  opponent: {
    id: string;
    name: string | null;
    avatar_url: string | null;
    joined: boolean;
    /** Hidden until both players have chosen their robots. */
    playing: TcgPlayingRobot[] | null;
    robot_count: number | null;
    hand_count: number | null;
    draw_count: number | null;
    discard: string[] | null;
    score: number;
    auto_score: number;
    members_played: number;
    setup_done: boolean;
    submitted: boolean;
    subbed_out: string | null;
    /** The ScouTCG AI rather than a person. */
    is_ai?: boolean;
    /** Their roll this round (rolls are public). */
    batteries: number | null;
    /** Their member cards and tools on robots, by robot (public once played). */
    attached?: Record<string, string>;
    tools?: Record<string, string[]>;
  } | null;
  /** Finished turns, both players' picks (one entry per player per turn). */
  turns: Array<{
    turn: number;
    seat: 1 | 2;
    robot_order: string[];
    plays: TcgPlay[];
    /** The player's points this turn (after Auto doubling). */
    points: number;
    /** What the player's cards' abilities did. */
    effects: TcgEffect[];
    /** Each robot's points this turn before Auto doubling, by card id. */
    robot_points?: Record<string, number>;
    /** What each robot added: the difference it won its matchup by (all of it if unmatched), before Auto doubling. */
    robot_scored?: Record<string, number>;
    /** What they rolled, and the robots whose abilities they switched on. */
    batteries?: number | null;
    abilities_used?: string[];
    /** What was on each robot that round: its member card first, then tools (by robot). */
    attachments?: Record<string, string[]>;
  }>;
}

/** What one card's ability did on a turn: `card_id` used `ability` on `target` (if any), with `result`. */
export interface TcgEffect {
  card_id: string;
  ability: string;
  target: string | null;
  /** e.g. "scoring power halved", "heads: cuts ignored this turn" (missing on turns from before robot abilities). */
  result?: string;
  /** Prime Hightide Rating's roll. */
  percent?: number;
  /** "strategize": Strategize decided this robot's matchup (the lower robot wins it). */
  kind?: string;
  /** A member card's change to the target's scoring power: before and after, and its order in the round. */
  from?: number;
  to?: number;
  step?: number;
}

/** Each robot's printed scoring power is at most this, and it scores at most this a turn (before Modulate! and Auto). */
export const SCOUTCG_SCORING_CAP = 10;

/** Points with their tenths place when they have one ("12", "12.5"). */
export function formatPoints(points: number | null | undefined): string {
  const value = Number(points ?? 0);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Whether this player won ("both" counts). */
export function didIWin(match: Pick<TcgMatchView, "winner" | "my_seat">): boolean {
  return match.winner === "both" || match.winner === `p${match.my_seat}`;
}

/** "Auto" for turn 1, else "Turn n". */
export function turnLabel(turn: number): string {
  return turn === 1 ? "Auto" : `Turn ${turn}`;
}

/** "Auto · round 1 of 5", "Turn 3 · round 3 of 5" */
export function roundLabel(turn: number, rounds: number): string {
  return `${turnLabel(turn)} · round ${turn} of ${rounds}`;
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The player's matches; `sandbox`: dev mode's sandbox matches instead of real ones. */
export const listMyTcgMatches = (sandbox = false) => rpc<TcgMatchSummary[]>("list_my_tcg_matches", { p_sandbox: sandbox });
export const getTcgMatch = (matchId: string) => rpc<TcgMatchView>("get_tcg_match", { p_match: matchId });
export const challengeTcgPlayer = (opponentId: string, deckId: string, rounds: number) =>
  rpc<string>("challenge_tcg_player", { p_opponent: opponentId, p_deck_id: deckId, p_rounds: rounds });
/** Accepts with a deck, or declines (null). */
export const respondTcgChallenge = (matchId: string, deckId: string | null) =>
  rpc<void>("respond_tcg_challenge", { p_match: matchId, p_deck_id: deckId });
/** Joins the open queue; it only pairs players who picked the same number of rounds. */
export const joinTcgQueue = (deckId: string, rounds: number) => rpc<string>("join_tcg_queue", { p_deck_id: deckId, p_rounds: rounds });
/** Starts a match against the ScouTCG AI (it has a random deck and picks its robots right away). */
export const startTcgAiMatch = (deckId: string, rounds: number) => rpc<string>("start_tcg_ai_match", { p_deck_id: deckId, p_rounds: rounds });
/** Dev mode (developers only): an AI match with a sandbox deck's cards (not checked against the account's binder). */
export const startTcgAiSandboxMatch = (cardIds: string[], rounds: number) =>
  rpc<string>("start_tcg_ai_sandbox_match", { p_card_ids: cardIds, p_rounds: rounds });
export const cancelTcgMatch = (matchId: string) => rpc<void>("cancel_tcg_match", { p_match: matchId });
export const chooseTcgPlayingRobots = (matchId: string, robotIds: string[]) =>
  rpc<void>("choose_tcg_playing_robots", { p_match: matchId, p_robots: robotIds });
/** `abilities`: the matched robots whose abilities to switch on (their battery costs within this round's roll). */
export const submitTcgTurn = (matchId: string, order: string[], plays: TcgPlay[], abilities: string[]) =>
  rpc<void>("submit_tcg_turn", { p_match: matchId, p_order: order, p_plays: plays, p_abilities: abilities });
export const forfeitTcgMatch = (matchId: string) => rpc<void>("forfeit_tcg_match", { p_match: matchId });

/**
 * Calls `onChange` whenever one of the player's matches changes (a move, a new challenge, an
 * opponent joining). Returns the unsubscribe.
 */
export function subscribeToTcgMatches(userId: string, onChange: () => void): () => void {
  const channel = supabase
    .channel(`tcg-matches-${userId}-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "tcg_matches" }, onChange)
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

// ---------------------------------------------------------------------------
// Tutorial
// ---------------------------------------------------------------------------

/** Remembers that the tutorial was seen, so it opens by itself only on the first visit. */
const SEEN_KEY = "scoutcg-tutorial-seen";

export function tutorialSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markTutorialSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Private mode or storage blocked: it just opens again next time
  }
}

// ---------------------------------------------------------------------------
// Round reveals
// ---------------------------------------------------------------------------

/** Remembers which rounds' reveals were watched (per match), so they only play once. */
const seenKey = (matchId: string) => `scoutcg-revealed:${matchId}`;
export function revealSeen(matchId: string, turn: number): boolean {
  try {
    return Number(localStorage.getItem(seenKey(matchId)) ?? 0) >= turn;
  } catch {
    return true;
  }
}
export function markRevealSeen(matchId: string, turn: number) {
  try {
    localStorage.setItem(seenKey(matchId), String(turn));
  } catch {
    // Storage blocked: the reveal just doesn't replay later
  }
}
