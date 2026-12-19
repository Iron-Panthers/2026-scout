import { supabase } from "@/lib/supabase";
import { deleteDevTcgDeck, getDevTcgDecks, isDevModeActive, saveDevTcgDeck } from "@/lib/devMode";
import type { TcgCard } from "@/lib/tcg";

// ---------------------------------------------------------------------------
// ScouTCG deck rules (matches are switched off for now; their server functions are still in the database)
// ---------------------------------------------------------------------------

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

/** Most copies of any one non-robot card in a deck (robots: 1). */
export const SCOUTCG_MAX_COPIES = 2;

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
/**
 * A deck's cards less any the player no longer has (exchanged or spent, or the card itself gone):
 * in order, only as many copies of each as they still own. The server trims saved decks the same
 * way when cards are lost.
 */
export function pruneDeck(cardIds: string[], cardsById: Map<string, TcgCard>, owned: Map<string, number>): string[] {
  const kept = new Map<string, number>();
  return cardIds.filter((id) => {
    const n = (kept.get(id) ?? 0) + 1;
    if (!cardsById.has(id) || n > (owned.get(id) ?? 0)) return false;
    kept.set(id, n);
    return true;
  });
}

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
