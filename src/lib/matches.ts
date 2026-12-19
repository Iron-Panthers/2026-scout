import { supabase } from "./supabase";
import type { Match, Profile, Event, Role } from "@/types";
import { ALL_ROLE_COLUMNS, roleColumn } from "./roleUtils";
import { getEventMatches } from "./blueAlliance";

// Fetch all events
export async function getEvents(): Promise<Event[]> {
  const { data, error } = await supabase
    .from("events")
    .select("*")
    .order("start_date", { ascending: false });

  if (error) {
    console.error("Error fetching events:", error);
    return [];
  }

  return data || [];
}

// Fetch the currently active event
export async function getActiveEvent(): Promise<Event | null> {
  const { data, error } = await supabase
    .from("events")
    .select("*")
    .eq("is_active", true)
    .single();

  if (error) {
    if (error.code !== "PGRST116") {
      // PGRST116 is "no rows returned", which is expected if no active event
      console.error("Error fetching active event:", error);
    }
    return null;
  }

  return data;
}

/**
 * Parses a date-only string ("2026-09-20") as local midnight.
 * `new Date("2026-09-20")` parses per the ISO spec as UTC midnight, which
 * shifts the effective boundary by the local UTC offset — in any timezone
 * behind UTC (all of the US) that opens/closes the window hours early.
 */
function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("T")[0].split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Whether `now` falls within an event's dates, extended by `graceDays` after
// end_date. Events with no start/end date are treated as always "current"
// on that side, since not every event has dates filled in.
export function isEventWithinWindow(
  event: Event,
  graceDays = 7,
  now: Date = new Date()
): boolean {
  if (event.start_date && now < parseLocalDate(event.start_date)) return false;
  if (event.end_date) {
    const graceEnd = parseLocalDate(event.end_date);
    graceEnd.setDate(graceEnd.getDate() + graceDays);
    if (now > graceEnd) return false;
  }
  return true;
}

// Fetch all matches
export async function getMatches(): Promise<Match[]> {
  const { data, error } = await supabase
    .from("matches")
    .select("*")
    .order("match_number", { ascending: true });

  if (error) {
    console.error("Error fetching matches:", error);
    return [];
  }

  return data || [];
}

// Fetch match from id
export async function getMatch(matchId: string): Promise<Match | null> {
  const { data, error } = await supabase
    .from("matches")
    .select("*")
    .eq("id", matchId)
    .single();

  if (error) {
    console.error("Error fetching matches:", error);
    return null;
  }

  return data;
}

// Fetch all profiles (for scout selection)
export async function getAllProfiles(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .order("name", { ascending: true });

  if (error) {
    console.error("Error fetching profiles:", error);
    return [];
  }

  return data || [];
}

// Fetch matches with populated scouter profiles
export async function getMatchesWithProfiles(): Promise<{
  matches: Match[];
  profiles: Map<string, Profile>;
}> {
  const [matchesResult, profilesResult] = await Promise.all([
    getMatches(),
    getAllProfiles(),
  ]);

  const profilesMap = new Map<string, Profile>();
  profilesResult.forEach((profile) => {
    profilesMap.set(profile.id, profile);
  });

  return {
    matches: matchesResult,
    profiles: profilesMap,
  };
}

// Create or update match assignment
export async function upsertMatch(matchData: {
  name: string;
  match_number: number;
  event_id?: string;
  [key: string]: any;
}): Promise<Match | null> {
  const { data, error } = await supabase
    .from("matches")
    .upsert(matchData, { onConflict: "name" })
    .select()
    .single();

  if (error) {
    console.error("Error upserting match:", error);
    return null;
  }

  return data;
}

// Create a new event with matches
export async function createEventWithMatches(
  eventName: string,
  eventCode: string,
  numMatches: number
): Promise<{ success: boolean; event?: Event; error?: string }> {
  try {
    // Create the event (database will generate UUID for id)
    const { data: eventData, error: eventError } = await supabase
      .from("events")
      .insert({
        name: eventName,
        event_code: eventCode,
      })
      .select()
      .single();

    if (eventError) {
      console.error("Error creating event:", eventError);
      return { success: false, error: eventError.message };
    }

    // Create matches for the event using the eventCode as prefix
    const matchesToCreate = Array.from({ length: numMatches }, (_, i) => ({
      name: `${eventCode}-Q${i + 1}`,
      match_number: i + 1,
      event_id: eventData.id,
    }));

    const { error: matchesError } = await supabase
      .from("matches")
      .insert(matchesToCreate);

    if (matchesError) {
      console.error("Error creating matches:", matchesError);
      return { success: false, error: matchesError.message };
    }

    return { success: true, event: eventData };
  } catch (error) {
    console.error("Error in createEventWithMatches:", error);
    return { success: false, error: "Unknown error occurred" };
  }
}

// Update a specific scouter assignment. `slot` 2 targets the co-scout column
// for that role (see ROLE_TO_COLUMN_2 in roleUtils.ts) instead of the primary.
export async function updateMatchAssignment(
  matchId: string,
  role: string,
  scouterId: string | null,
  slot: 1 | 2 = 1
): Promise<boolean> {
  const column = roleColumn(role as Role, slot);

  if (!column) {
    console.error(`Invalid role: ${role}`);
    return false;
  }

  console.log("Updating assignment:", {
    matchId,
    role,
    slot,
    column,
    scouterId,
  });

  const { error } = await supabase
    .from("matches")
    .update({ [column]: scouterId })
    .eq("id", matchId);

  if (error) {
    console.error("Error updating match assignment:", error);
    return false;
  }

  return true;
}

// Puts one scouter (or nobody) in a role's slot for several matches at once.
export async function updateMatchAssignments(
  matchIds: string[],
  role: string,
  scouterId: string | null,
  slot: 1 | 2 = 1
): Promise<boolean> {
  const column = roleColumn(role as Role, slot);
  if (!column) {
    console.error(`Invalid role: ${role}`);
    return false;
  }
  if (matchIds.length === 0) return true;

  const { error } = await supabase
    .from("matches")
    .update({ [column]: scouterId })
    .in("id", matchIds);

  if (error) {
    console.error("Error updating match assignments:", error);
    return false;
  }
  return true;
}

// Get matches assigned to a specific user.
// Pass activeEventOnly=true to restrict results to the currently active event.
export async function getUserMatches(
  userId: string,
  activeEventOnly = false
): Promise<{
  matches: Match[];
  profile: Profile | null;
}> {
  const roleFilter = ALL_ROLE_COLUMNS
    .map(({ column }) => `${column}.eq.${userId}`)
    .join(",");

  const selectClause = activeEventOnly
    ? "*, events!inner(is_active)"
    : "*";

  let matchQuery = supabase
    .from("matches")
    .select(selectClause)
    .or(roleFilter)
    .order("match_number", { ascending: true });

  if (activeEventOnly) {
    matchQuery = matchQuery.eq("events.is_active", true);
  }

  const [profileResult, matchesResult] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).single(),
    matchQuery,
  ]);

  if (matchesResult.error) {
    console.error("Error fetching user matches:", matchesResult.error);
  }

  return {
    // The select clause is built at runtime, so Supabase can't infer the row type
    matches: (matchesResult.data ?? []) as unknown as Match[],
    profile: profileResult.data ?? null,
  };
}

// Remove a user's assignment from a match
export async function removeUserFromMatch(
  matchId: string,
  userId: string,
  role: string,
  slot: 1 | 2 = 1
): Promise<boolean> {
  const column = roleColumn(role as Role, slot);

  if (!column) {
    console.error(`Invalid role: ${role}`);
    return false;
  }

  const { error } = await supabase
    .from("matches")
    .update({ [column]: null })
    .eq("id", matchId)
    .eq(column, userId);

  if (error) {
    console.error("Error removing user from match:", error);
    return false;
  }

  return true;
}

// Update event details
export async function setActiveEvent(eventId: string): Promise<boolean> {
  // Deactivate all events first
  const { error: deactivateError } = await supabase
    .from("events")
    .update({ is_active: false })
    .neq("id", "00000000-0000-0000-0000-000000000000"); // update all rows

  if (deactivateError) {
    console.error("Error deactivating events:", deactivateError);
    return false;
  }

  // Activate the selected event
  const { error } = await supabase
    .from("events")
    .update({ is_active: true })
    .eq("id", eventId);

  if (error) {
    console.error("Error setting active event:", error);
    return false;
  }

  return true;
}

export async function updateEvent(
  eventId: string,
  updates: {
    name?: string;
    event_code?: string;
    location?: string;
    start_date?: string;
    end_date?: string;
    scouting_map_url?: string;
    users?: string[];
    scouters_per_robot?: 1 | 2;
    picklist_host_id?: string | null;
    convert_bbots?: boolean;
    bbot_teams?: Record<string, string>;
  }
): Promise<boolean> {
  const { error } = await supabase
    .from("events")
    .update(updates)
    .eq("id", eventId);

  if (error) {
    console.error("Error updating event:", error);
    return false;
  }

  return true;
}

/**
 * Saves an event's B-bot list and moves each robot's existing data to its new number (see the
 * set_event_bbot_teams migration). A robot newly listed was scouted under its main team's
 * number, so its match and qual scouting is found by the stations TBA put it in; without TBA
 * (`slotsFound` false) that part is skipped. Returns how many submissions moved, or null on failure.
 */
export async function saveEventBBotTeams(
  event: Pick<Event, "id" | "event_code">,
  bbotTeams: Record<string, string>
): Promise<{ moved: number; slotsFound: boolean } | null> {
  const tbaMatches = event.event_code ? await getEventMatches(event.event_code) : null;
  const slots = (tbaMatches ?? [])
    .filter((match) => match.comp_level === "qm")
    .flatMap((match) =>
      (["red", "blue"] as const).flatMap((alliance) =>
        match.alliances[alliance].team_keys.flatMap((key, index) => {
          const [, team, bot] = key.match(/^frc(\d+)([A-Z])$/i) ?? [];
          return bot ? [{ match_number: match.match_number, alliance, station: index + 1, team: Number(team), bot }] : [];
        })
      )
    );

  const { data, error } = await supabase.rpc("set_event_bbot_teams", {
    p_event_id: event.id,
    p_bbot_teams: bbotTeams,
    p_slots: slots,
  });
  if (error) {
    console.error("Error saving B-bot list:", error);
    return null;
  }
  return { moved: data ?? 0, slotsFound: !!tbaMatches };
}

// Backfill event_id for matches that don't have it set
// Uses the active event as the event_id
export async function backfillMatchEventIds(): Promise<{
  success: boolean;
  updated: number;
  error?: string;
}> {
  try {
    // Get active event
    const activeEvent = await getActiveEvent();

    if (!activeEvent) {
      return { success: false, updated: 0, error: "No active event found" };
    }

    // Get all matches without event_id
    const { data: matchesWithoutEvent, error: fetchError } = await supabase
      .from("matches")
      .select("id")
      .is("event_id", null);

    if (fetchError) {
      console.error("Error fetching matches without event_id:", fetchError);
      return { success: false, updated: 0, error: fetchError.message };
    }

    if (!matchesWithoutEvent || matchesWithoutEvent.length === 0) {
      return { success: true, updated: 0 };
    }

    // Update all matches to have the active event_id
    const { error: updateError } = await supabase
      .from("matches")
      .update({ event_id: activeEvent.id })
      .is("event_id", null);

    if (updateError) {
      console.error("Error updating matches:", updateError);
      return { success: false, updated: 0, error: updateError.message };
    }

    console.log(
      `Backfilled event_id for ${matchesWithoutEvent.length} matches with event: ${activeEvent.name}`
    );

    return { success: true, updated: matchesWithoutEvent.length };
  } catch (error) {
    console.error("Error in backfillMatchEventIds:", error);
    return {
      success: false,
      updated: 0,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
