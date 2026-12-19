import { supabase } from "@/lib/supabase";
import { addDevTcgCard, getDevGameProfile, updateDevGameProfile } from "@/lib/devMode";
import { COSMETICS } from "@/config/cosmetics";
import { KICKOFF_DAYS, type KickoffReward } from "@/config/kickoffCountdown";

export interface KickoffClaim {
  /** Whether the event is on today. */
  active: boolean;
  /** The latest reward they have (0 for none yet). */
  day: number;
  /** Whether `day`'s reward was just given now. */
  new: boolean;
  /** Day 14's card is still theirs to pick. */
  cardPickPending: boolean;
}

/**
 * Claims today's Kickoff Countdown reward for the signed-in user (the server gives it, once a
 * day); null if it couldn't be reached.
 */
export async function claimKickoffCountdown(): Promise<KickoffClaim | null> {
  const { data, error } = await supabase.rpc("claim_kickoff_countdown");
  if (error) {
    console.error("Error claiming the Kickoff Countdown reward:", error);
    return null;
  }
  const result = data as { active: boolean; day: number; new: boolean; card_pick_pending: boolean };
  return { active: result.active, day: result.day, new: result.new, cardPickPending: result.card_pick_pending };
}

/** Day 14's card, as picked. In the sandbox it goes in the sandbox's binder. */
export async function pickKickoffCard(cardId: string, devUserId?: string): Promise<void> {
  if (devUserId) {
    addDevTcgCard(devUserId, cardId);
    return;
  }
  const { error } = await supabase.rpc("pick_kickoff_card", { p_card_id: cardId });
  if (error) throw new Error(error.message);
}

/**
 * The developer sandbox's stand-in for the server: gives day `day`'s rewards to the sandbox
 * (whatever day it is, as often as asked). Day 14's card is picked in the popup afterwards.
 */
export function collectDevKickoffDay(userId: string, day: number): void {
  const rewards: KickoffReward[] = KICKOFF_DAYS[day - 1]?.rewards ?? [];
  const profile = getDevGameProfile(userId);
  let points = profile.points;
  const owned = new Set(profile.owned_cosmetics ?? []);
  const crates = { ...(profile.free_crates ?? {}) };
  const packs = { ...(profile.bonus_tcg_packs ?? {}) };
  for (const reward of rewards) {
    if (reward.kind === "points") points += reward.amount;
    else if (reward.kind === "cosmetic" && COSMETICS.some((item) => item.id === reward.id)) owned.add(reward.id);
    else if (reward.kind === "crate") crates[reward.tier] = (crates[reward.tier] ?? 0) + 1;
    else if (reward.kind === "pack") packs[reward.packId] = (packs[reward.packId] ?? 0) + 1;
  }
  updateDevGameProfile(userId, { points, owned_cosmetics: [...owned], free_crates: crates, bonus_tcg_packs: packs });
  for (const reward of rewards) if (reward.kind === "card") addDevTcgCard(userId, reward.cardId);
}
