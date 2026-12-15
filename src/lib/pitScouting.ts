import { getEvents } from "./matches";
import { supabase } from "./supabase";
import {
  addDevPitSubmission,
  getDevEvent,
  getDevPitSubmissions,
  isDevEventId,
  isDevPitSubmissionId,
  updateDevPitSubmission,
} from "./devMode";
import { requestAchievementCheck } from "./achievementEvents";
import type { PitScoutingSubmission, PitScoutingFormData } from "@/types/pitScouting";

/**
 * Current pit scouting schema version
 */
export const PIT_SCHEMA_VERSION = 1;

/**
 * Submit pit scouting data to the database
 * @param teamNum - Team number
 * @param eventId - Event ID
 * @param scouterId - Scouter's user ID
 * @param scouterName - Scouter's name
 * @param formData - Form data object
 * @param photoUrls - Array of photo URLs from storage
 * @returns Created submission record
 */
export async function submitPitScouting(
  teamNum: number,
  eventId: string,
  scouterId: string,
  scouterName: string,
  formData: PitScoutingFormData,
  photoUrl: string | null = null
): Promise<PitScoutingSubmission> {
  // Sandbox events aren't in Supabase (the insert would violate its event foreign key); keep these locally.
  if (isDevEventId(eventId) && scouterId) {
    formData.event_code = getDevEvent(scouterId, eventId).event_code || "UNKNOWN";
    const created = addDevPitSubmission(scouterId, {
      team_num: teamNum, event_id: eventId, scouter_name: scouterName, pit_data: formData, photo_url: photoUrl, schema_version: PIT_SCHEMA_VERSION,
    });
    requestAchievementCheck(); // the pit scouting achievements
    return created;
  }
  formData.event_code = (await getEvents()).find((e) => e.id === eventId)?.event_code || "UNKNOWN";

  const { data, error } = await supabase
    .from("pit_scouting_submissions")
    .insert({
      team_num: teamNum,
      event_id: eventId,
      scouter_id: scouterId || null,
      scouter_name: scouterName,
      pit_data: formData,
      photo_url: photoUrl,
      schema_version: PIT_SCHEMA_VERSION,
    })
    .select()
    .single();

  if (error) {
    throw new Error(`Failed to submit pit scouting: ${error.message}`);
  }

  requestAchievementCheck(); // the pit scouting achievements
  return data;
}

/**
 * Check if a pit scouting submission already exists for the given team/event/scouter
 * @param teamNum - Team number
 * @param eventId - Event ID
 * @param scouterId - Scouter's user ID
 * @returns True if submission exists
 */
export async function hasExistingPitScouting(
  teamNum: number,
  eventId: string,
  scouterId: string
): Promise<boolean> {
  if (isDevEventId(eventId)) {
    return getDevPitSubmissions(scouterId, eventId).some((s) => s.team_num === teamNum);
  }
  const { data, error } = await supabase
    .from("pit_scouting_submissions")
    .select("id")
    .eq("team_num", teamNum)
    .eq("event_id", eventId)
    .eq("scouter_id", scouterId)
    .maybeSingle();

  if (error) {
    console.error("Error checking existing pit scouting:", error);
    return false;
  }

  return data !== null;
}

/**
 * Get pit scouting submissions for an event
 * @param eventId - Event ID
 * @returns Array of pit scouting submissions
 */
export async function getPitScoutingByEvent(
  eventId: string,
  devUserId?: string
): Promise<PitScoutingSubmission[]> {
  if (isDevEventId(eventId) && devUserId) {
    return getDevPitSubmissions(devUserId, eventId).sort((a, b) => a.team_num - b.team_num);
  }
  const { data, error } = await supabase
    .from("pit_scouting_submissions")
    .select("*")
    .eq("event_id", eventId)
    .order("team_num", { ascending: true });

  if (error) {
    throw new Error(`Failed to fetch pit scouting: ${error.message}`);
  }

  return data || [];
}

/**
 * Get pit scouting submissions for a specific team
 * @param teamNum - Team number
 * @param eventId - Optional event ID to filter by
 * @returns Array of pit scouting submissions
 */
export async function getPitScoutingByTeam(
  teamNum: number,
  eventId?: string
): Promise<PitScoutingSubmission[]> {
  let query = supabase
    .from("pit_scouting_submissions")
    .select("*")
    .eq("team_num", teamNum);

  if (eventId) {
    query = query.eq("event_id", eventId);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch pit scouting: ${error.message}`);
  }

  return data || [];
}

/**
 * Update an existing pit scouting submission
 * @param submissionId - Submission ID
 * @param updates - Partial updates to apply
 * @returns Updated submission record
 */
export async function updatePitScouting(
  submissionId: string,
  updates: Partial<{
    pit_data: PitScoutingFormData;
    photo_url: string | null;
    scouter_name: string;
  }>,
  devUserId?: string
): Promise<PitScoutingSubmission> {
  if (isDevPitSubmissionId(submissionId)) {
    const updated = devUserId ? updateDevPitSubmission(devUserId, submissionId, updates) : null;
    if (!updated) throw new Error("Failed to update pit scouting: sandbox submission not found");
    return updated;
  }
  const { data, error } = await supabase
    .from("pit_scouting_submissions")
    .update(updates)
    .eq("id", submissionId)
    .select()
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to update pit scouting: ${error.message}`);
  }
  // RLS hides rows the user can't edit, so a disallowed update just matches nothing
  if (!data) {
    throw new Error("Failed to update pit scouting: you don't have permission to edit this submission");
  }

  return data;
}

/**
 * Delete a pit scouting submission (managers only)
 * @param submissionId - Submission ID
 */
export async function deletePitScouting(submissionId: string): Promise<void> {
  const { error } = await supabase
    .from("pit_scouting_submissions")
    .delete()
    .eq("id", submissionId);

  if (error) {
    throw new Error(`Failed to delete pit scouting: ${error.message}`);
  }
}

/**
 * Get any existing pit scouting submission for a team at an event (by anyone)
 * Used to detect rescout situations and pre-fill rescout form
 */
export async function getPitScoutingForTeamAtEvent(
  teamNum: number,
  eventId: string,
  devUserId?: string
): Promise<PitScoutingSubmission | null> {
  if (isDevEventId(eventId)) {
    if (!devUserId) return null;
    const matches = getDevPitSubmissions(devUserId, eventId).filter((s) => s.team_num === teamNum);
    return matches.sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  }
  const { data, error } = await supabase
    .from("pit_scouting_submissions")
    .select("*")
    .eq("team_num", teamNum)
    .eq("event_id", eventId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("Error fetching existing pit scouting:", error);
    return null;
  }
  return data;
}

/**
 * Get team photo URL from pit scouting submissions
 * @param teamNum - Team number
 * @param eventId - Event ID
 * @returns First photo URL if available, null otherwise
 */
export async function getTeamPhotoFromPitScouting(
  teamNum: number,
  eventId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from("pit_scouting_submissions")
    .select("photo_url")
    .eq("team_num", teamNum)
    .eq("event_id", eventId)
    .maybeSingle();

  if (error || !data || !data.photo_url) {
    return null;
  }

  return data.photo_url;
}
