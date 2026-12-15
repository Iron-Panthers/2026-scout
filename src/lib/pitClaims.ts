import { supabase } from "./supabase";

/** A scout's claim on a team they're pit scouting (pit_scouting_claims). */
export interface PitClaim {
  team_number: number;
  user_id: string;
  scouter_name: string | null;
  claimed_at: string;
}

/** How long a claim lasts without being renewed (matches pit_claim_lifetime() on the server). */
export const PIT_CLAIM_LIFETIME_MS = 20 * 60 * 1000;

/** How often an open pit scouting page renews its claim. */
export const PIT_CLAIM_RENEW_MS = 5 * 60 * 1000;

/** Whether a claim still holds (claims lapse unless renewed). */
export function isLiveClaim(claim: PitClaim, now: number): boolean {
  return now - new Date(claim.claimed_at).getTime() < PIT_CLAIM_LIFETIME_MS;
}

export async function getPitClaims(eventId: string): Promise<PitClaim[]> {
  const { data, error } = await supabase
    .from("pit_scouting_claims")
    .select("team_number, user_id, scouter_name, claimed_at")
    .eq("event_id", eventId);
  if (error) {
    console.error("Error loading pit scouting claims:", error);
    return [];
  }
  return (data ?? []) as PitClaim[];
}

/**
 * Claims (or renews) a team for the signed-in scout, letting go of any other team they'd claimed
 * at the event. Resolves to null when it's theirs, or the name of whoever else is scouting it.
 */
export async function claimPitTeam(eventId: string, teamNumber: number): Promise<string | null> {
  const { data, error } = await supabase.rpc("claim_pit_team", { p_event_id: eventId, p_team_number: teamNumber });
  if (error) {
    console.error("Error claiming pit team:", error);
    return null;
  }
  return (data as string | null) ?? null;
}

/** Lets go of the signed-in scout's claim at an event. */
export async function releasePitTeam(eventId: string): Promise<void> {
  const { error } = await supabase.rpc("release_pit_team", { p_event_id: eventId });
  if (error) console.error("Error releasing pit team:", error);
}
