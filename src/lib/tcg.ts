import { supabase } from "@/lib/supabase";
import { devFreeTcgPackAvailable, devGodPackOwed, devSecretRareOwed, equipDevTcgEffect, exchangeDevTcgCards, getDevTcgBinder, getDevTcgEffects, getDevTcgEquipped, upgradeDevTcgCard, isDevModeActive, openDevTcgPack, spendDevGodPack, spendDevSecretRare } from "@/lib/devMode";

/** Card rarities, most common first. */
export const TCG_RARITIES = ["common", "uncommon", "rare", "double_rare", "ultra_rare", "secret_rare"] as const;
export type TcgRarity = (typeof TCG_RARITIES)[number];

export const TCG_RARITY_LABEL: Record<TcgRarity, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  // Stored as double_rare / ultra_rare; shown as Epic and Legendary
  double_rare: "Epic",
  ultra_rare: "Legendary",
  secret_rare: "Secret Rare",
};

/**
 * Secret rares are their own set (the "secret" pack, never on sale): any pack can pull one, and
 * the binder keeps them hidden until they're collected.
 */
export const SECRET_PACK_ID = "secret";
export const isSecretRare = (card: { rarity: TcgRarity }) => card.rarity === "secret_rare";

/** "MTTD 26" for the pack "mttd26": a short set code for the card's bottom line. */
export function setCodeFor(packId: string): string {
  const match = /^([a-z]+)(\d+)$/i.exec(packId);
  return match ? `${match[1].toUpperCase()} ${match[2]}` : packId.toUpperCase();
}

/** A card pack sold in ScouTCG's Packs tab. */
export interface TcgPack {
  id: string;
  name: string;
  cost: number;
  cards_per_pack: number;
}

/**
 * A card in a pack's set: a team's, a team member's ("member": team_name is the member's name
 * and team_number is their team), or a tool ("tool": team_name is the tool's name). A team card
 * can also be one of a team's robots by name (the secret set's), with team_name the robot's name.
 */
export interface TcgCard {
  id: string;
  pack_id: string;
  /** Its number in the set ("12/34"). */
  number: number;
  card_kind?: "team" | "member" | "tool";
  /** A mentor card: shown as "Mentor", but plays exactly like a member card (card_kind "member"). */
  is_mentor?: boolean;
  team_number: number;
  team_name: string;
  /** A team or member card's team location. */
  location: string | null;
  /** An item card's short description, shown on its strip (e.g. "Gamepiece from REBUILT (2026)"). */
  description?: string | null;
  image_url: string | null;
  /** "logo": image_url is the team's logo (stored with the card), drawn small and centered. */
  image_kind?: "photo" | "logo";
  rarity: TcgRarity;
  /** A robot's points per turn in ScouTCG (0–10; null when it has none yet). */
  scoring_power?: number | null;
  /** The card's ability in ScouTCG matches (the match engine works out what it does on the server). */
  ability_name?: string | null;
  /** What the ability does, for the engine; the board reads a tool's to show cheaper abilities. */
  ability?: { effect?: string; amount?: number } | null;
  ability_text?: string | null;
  /** Batteries a robot's ability needs each round it's used (0: free, always on). */
  battery_cost?: number | null;
}

/** A card pulled from a pack, in pull order. */
export interface PulledCard {
  card: TcgCard;
  /** The first copy the user has. */
  isNew: boolean;
}

/**
 * The packs on sale, with every card in each one's set, and the secret rares any of them can pull
 * (`secretCards`; not part of the set).
 */
export async function getTcgPacks(): Promise<Array<TcgPack & { cards: TcgCard[]; secretCards: TcgCard[] }>> {
  const [{ data: packs, error: packError }, { data: cards, error: cardError }] = await Promise.all([
    // Not the odds: players can't read them (open_tcg_pack rolls on the server)
    supabase.from("tcg_packs").select("id, name, cost, cards_per_pack").eq("active", true).order("sort_order"),
    supabase.from("tcg_cards").select("*").order("number"),
  ]);
  if (packError || cardError) {
    console.error("Error loading card packs:", packError ?? cardError);
    return [];
  }
  const secretCards = ((cards ?? []) as TcgCard[]).filter(isSecretRare);
  return ((packs ?? []) as TcgPack[]).map((pack) => ({
    ...pack,
    cards: ((cards ?? []) as TcgCard[]).filter((card) => card.pack_id === pack.id),
    secretCards,
  }));
}

/** Every card, for showing a binder (including sets no longer on sale). */
export async function getAllTcgCards(): Promise<TcgCard[]> {
  const { data, error } = await supabase.from("tcg_cards").select("*").order("pack_id").order("number");
  if (error) {
    console.error("Error loading cards:", error);
    return [];
  }
  return (data ?? []) as TcgCard[];
}

/** A set's name, how many cards its pack holds, and where it's listed, for showing it in a binder. */
export interface TcgPackInfo {
  name: string;
  cardsPerPack: number;
  sortOrder: number;
}

/** Every set's details, by pack id (including packs no longer on sale). */
export async function getTcgPackInfo(): Promise<Record<string, TcgPackInfo>> {
  const { data, error } = await supabase.from("tcg_packs").select("id, name, cards_per_pack, sort_order");
  if (error) {
    console.error("Error loading card packs:", error);
    return {};
  }
  return Object.fromEntries(
    ((data ?? []) as Array<{ id: string; name: string; cards_per_pack: number; sort_order: number }>).map((pack) => [
      pack.id,
      { name: pack.name, cardsPerPack: pack.cards_per_pack, sortOrder: pack.sort_order },
    ])
  );
}

/**
 * A user's collected cards in the order their binder shows them: set by set (secret rares last),
 * then Common through Legendary, then by number. `packId` keeps just that set's (the binder's
 * pack select).
 */
export function binderOrder(
  cards: TcgCard[],
  counts: Map<string, number>,
  packs: Record<string, TcgPackInfo>,
  packId: string | null = null
): TcgCard[] {
  return cards
    .filter((card) => counts.has(card.id) && (!packId || card.pack_id === packId))
    .sort(
      (a, b) =>
        Number(a.pack_id === SECRET_PACK_ID) - Number(b.pack_id === SECRET_PACK_ID) ||
        (packs[a.pack_id]?.sortOrder ?? 0) - (packs[b.pack_id]?.sortOrder ?? 0) ||
        a.pack_id.localeCompare(b.pack_id) ||
        TCG_RARITIES.indexOf(a.rarity) - TCG_RARITIES.indexOf(b.rarity) ||
        a.number - b.number
    );
}

/**
 * How many of each card a user has, by card id. `sandbox`: the dev mode sandbox's binder
 * (only for the signed-in user's own) instead of the account's.
 */
export async function getBinder(userId: string, sandbox = false): Promise<Map<string, number>> {
  if (sandbox) return new Map(Object.entries(getDevTcgBinder(userId)));
  // In the order they were first pulled (the map keeps it), as the sandbox's does
  const { data, error } = await supabase
    .from("user_tcg_cards")
    .select("card_id, count")
    .eq("user_id", userId)
    .order("first_pulled_at", { ascending: true });
  if (error) {
    console.error("Error loading card binder:", error);
    return new Map();
  }
  return new Map(((data ?? []) as Array<{ card_id: string; count: number }>).map((row) => [row.card_id, row.count]));
}

/**
 * A pack's (hidden) odds: each rarity's share per card (or, in `slots`, per card in the pack, the
 * last one repeating), and its chance of being a god pack.
 */
type PackOdds = Partial<Record<TcgRarity, number>> & {
  slots?: Partial<Record<TcgRarity, number>>[];
  god_pack?: number;
  god_pack_odds?: Partial<Record<TcgRarity, number>>;
};

/** The odds the `i`th card (from 0) in a pack rolls from (as open_tcg_pack picks them). */
function slotOdds(odds: PackOdds, i: number): Partial<Record<TcgRarity, number>> {
  const slots = odds.slots;
  return slots && slots.length > 0 ? slots[Math.min(i, slots.length - 1)] : odds;
}

/**
 * A random card from the set, by the pack's odds (as open_tcg_pack rolls on the server). Never a
 * secret rare: those only come as an extra card on the end (see openTcgPack).
 */
function rollCard(
  pack: TcgPack & { cards: TcgCard[]; secretCards?: TcgCard[] },
  odds: Partial<Record<TcgRarity, number>>,
  godPack = false
): TcgCard {
  const roll = Math.random();
  let upTo = 0;
  const rarity =
    TCG_RARITIES.filter((tier) => tier !== "secret_rare").find((tier) => roll < (upTo += odds[tier] ?? 0)) ??
    (godPack ? "double_rare" : "common");
  const pool = pack.cards.filter((card) => card.rarity === rarity);
  const fallback = godPack ? pack.cards.filter((card) => card.rarity === "double_rare" || card.rarity === "ultra_rare") : pack.cards;
  const from = pool.length > 0 ? pool : fallback.length > 0 ? fallback : pack.cards;
  return from[Math.floor(Math.random() * from.length)];
}

/** Whether the user still has today's free pack (in dev mode, the sandbox's). */
export async function getFreePackAvailable(userId: string): Promise<boolean> {
  if (isDevModeActive()) return devFreeTcgPackAvailable(userId);
  const { data, error } = await supabase.rpc("tcg_free_pack_available");
  if (error) {
    console.error("Error checking the free pack:", error);
    return false;
  }
  return !!data;
}

/**
 * Opens a pack for the signed-in user: pays for it (or, with `free`, spends the day's free pack)
 * and adds the cards to their binder. In dev mode it's the sandbox's points and binder
 * (`userId`), never the account's.
 */
export async function openTcgPack(
  pack: TcgPack & { cards: TcgCard[]; secretCards?: TcgCard[] },
  userId: string,
  free = false,
  /** One of their bonus packs of this pack (game profile bonus_tcg_packs, e.g. from the Kickoff Countdown). */
  bonus = false
): Promise<{ points: number; pulled: PulledCard[]; godPack: boolean }> {
  if (isDevModeActive()) {
    if (pack.cards.length === 0) throw new Error("That pack has no cards yet");
    // Odds are hidden from players; dev mode (developers only) gets them to roll the sandbox's pack
    const { data: odds, error: oddsError } = await supabase.rpc("get_tcg_pack_odds", { p_pack_id: pack.id });
    if (oddsError) throw oddsError;
    const packOdds = (odds ?? {}) as PackOdds;
    // A god pack (only Epic and Legendary cards) rolls its cards from its own odds; one the
    // sandbox is owed comes first, and is used up once the pack is paid for
    const owed = !!packOdds.god_pack_odds && devGodPackOwed(userId);
    const godPack = owed || (!!packOdds.god_pack_odds && Math.random() < (packOdds.god_pack ?? 0));
    const cardOdds: PackOdds = godPack ? packOdds.god_pack_odds! : packOdds;
    const cards = Array.from({ length: pack.cards_per_pack }, (_, i) => rollCard(pack, slotOdds(cardOdds, i), godPack));
    // Then, by its own chance (or because the sandbox is owed one), an extra card on the end: a secret rare
    const secrets = pack.secretCards ?? [];
    const secretOwed = secrets.length > 0 && devSecretRareOwed(userId);
    if (secrets.length > 0 && (secretOwed || Math.random() < (cardOdds.secret_rare ?? 0))) {
      cards.push(secrets[Math.floor(Math.random() * secrets.length)]);
    }
    const result = openDevTcgPack(userId, pack.cost, cards.map((card) => card.id), free, bonus ? pack.id : undefined);
    if ("error" in result) throw new Error(result.error);
    if (owed) spendDevGodPack(userId);
    if (secretOwed) spendDevSecretRare(userId);
    return { points: result.points, pulled: cards.map((card, i) => ({ card, isNew: result.isNew[i] })), godPack };
  }

  const { data, error } = await supabase.rpc("open_tcg_pack", { p_pack_id: pack.id, p_free: free, p_bonus: bonus });
  if (error) throw error;
  const result = data as { points: number; cards: Array<{ card_id: string; is_new: boolean }>; god_pack?: boolean };
  const byId = new Map([...pack.cards, ...(pack.secretCards ?? [])].map((card) => [card.id, card]));
  return {
    points: result.points,
    godPack: !!result.god_pack,
    pulled: result.cards
      .map((pull) => ({ card: byId.get(pull.card_id), isNew: pull.is_new }))
      .filter((pull): pull is PulledCard => !!pull.card),
  };
}

/** Points one copy of a card exchanges for, by rarity (as tcg_exchange_value on the server). */
export const TCG_EXCHANGE_POINTS: Record<TcgRarity, number> = {
  common: 4,
  uncommon: 12,
  rare: 40,
  double_rare: 120,
  ultra_rare: 400,
  secret_rare: 4000,
};

/** Effects a card can be upgraded with, unlocked in this order; the one equipped plays when the card is played. */
export const TCG_CARD_EFFECTS = [
  { id: "sparkle", name: "Sparkle", description: "Stars burst out around the card." },
  { id: "glimmer", name: "Glimmer", description: "Glitter twinkles across the card." },
  { id: "slam", name: "Slam", description: "The card slams down onto the table." },
] as const;
export type TcgCardEffect = (typeof TCG_CARD_EFFECTS)[number]["id"];

/** Duplicates each effect costs (one copy is always kept). */
export const TCG_UPGRADE_COST = 3;

/** The effects a card has, given how many it's unlocked. */
export function effectsAt(level: number): TcgCardEffect[] {
  return TCG_CARD_EFFECTS.slice(0, level).map((effect) => effect.id);
}

/** The effect that plays for a card: the one equipped, or else the latest unlocked (none: null). */
export function equippedEffectOf(level: number, equipped: string | null | undefined): TcgCardEffect | null {
  const unlocked = effectsAt(level);
  return unlocked.find((effect) => effect === equipped) ?? unlocked[unlocked.length - 1] ?? null;
}

/** How many copies of one card a user has, how many effects it's unlocked, and the one equipped. */
export async function getOwnedCard(
  userId: string,
  cardId: string,
  sandbox = false
): Promise<{ count: number; effectLevel: number; equipped: TcgCardEffect | null }> {
  if (sandbox) {
    const effectLevel = getDevTcgEffects(userId)[cardId] ?? 0;
    return { count: getDevTcgBinder(userId)[cardId] ?? 0, effectLevel, equipped: equippedEffectOf(effectLevel, getDevTcgEquipped(userId)[cardId]) };
  }
  const { data, error } = await supabase
    .from("user_tcg_cards")
    .select("count, effect_level, equipped_effect")
    .eq("user_id", userId)
    .eq("card_id", cardId)
    .maybeSingle();
  if (error) console.error("Error loading card:", error);
  const effectLevel = data?.effect_level ?? 0;
  return { count: data?.count ?? 0, effectLevel, equipped: equippedEffectOf(effectLevel, data?.equipped_effect) };
}

/** Equips one of a card's unlocked effects (the one that plays). */
export async function equipTcgCardEffect(cardId: string, effect: TcgCardEffect, userId: string): Promise<void> {
  if (isDevModeActive()) {
    equipDevTcgEffect(userId, cardId, effect);
    return;
  }
  const { error } = await supabase.rpc("equip_tcg_card_effect", { p_card_id: cardId, p_effect: effect });
  if (error) throw error;
}

/** Exchanges `amount` copies of a card for points; the user's points after, and copies left. */
export async function exchangeTcgCards(card: TcgCard, amount: number, userId: string): Promise<{ points: number; count: number }> {
  if (isDevModeActive()) {
    const result = exchangeDevTcgCards(userId, card.id, amount, TCG_EXCHANGE_POINTS[card.rarity]);
    if ("error" in result) throw new Error(result.error);
    return result;
  }
  const { data, error } = await supabase.rpc("exchange_tcg_cards", { p_card_id: card.id, p_amount: amount });
  if (error) throw error;
  return data as { points: number; count: number };
}

/** Spends TCG_UPGRADE_COST duplicates of a card on its next effect (which is equipped); copies left, and effects unlocked. */
export async function upgradeTcgCard(cardId: string, userId: string): Promise<{ count: number; effectLevel: number }> {
  if (isDevModeActive()) {
    const result = upgradeDevTcgCard(userId, cardId, TCG_UPGRADE_COST, TCG_CARD_EFFECTS.map((effect) => effect.id));
    if ("error" in result) throw new Error(result.error);
    return { count: result.count, effectLevel: result.level };
  }
  const { data, error } = await supabase.rpc("upgrade_tcg_card", { p_card_id: cardId });
  if (error) throw error;
  const result = data as { count: number; effect_level: number };
  return { count: result.count, effectLevel: result.effect_level };
}
