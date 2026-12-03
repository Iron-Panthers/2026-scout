// The Blue Alliance API client
// API Documentation: https://www.thebluealliance.com/apidocs/v3

import { supabase } from "./supabase";
import { bbotDemoNumber } from "./bbots";

const TBA_BASE_URL = "https://www.thebluealliance.com/api/v3";
const TBA_AUTH_KEY = import.meta.env.VITE_TBA_AUTH_KEY;

// Current competition year
export const CURRENT_YEAR = 2026;

if (!TBA_AUTH_KEY) {
  console.warn("Missing TBA_AUTH_KEY environment variable");
}

interface TBAMatch {
  key: string;
  comp_level: string;
  /** Playoff series (1-13 in double elimination); always 1 for qualifications. */
  set_number: number;
  match_number: number;
  /** "" for a tie or an unplayed match; playoffs name the tiebreak winner. */
  winning_alliance?: "red" | "blue" | "";
  alliances: {
    red: {
      team_keys: string[]; // ["frc254", "frc971", "frc1678"]
      score: number;
    };
    blue: {
      team_keys: string[]; // ["frc1323", "frc5940", "frc2928"]
      score: number;
    };
  };
  /** Unix seconds: scheduled, predicted and actual start times (null when unknown). */
  time?: number | null;
  predicted_time?: number | null;
  actual_time?: number | null;
  score_breakdown?: {
    red: TBAScoreBreakdown;
    blue: TBAScoreBreakdown;
  };
  /** Match videos the event has posted; "youtube" keys are YouTube video ids. */
  videos?: Array<{ type: string; key: string }>;
}

interface TBAScoreBreakdown {
  autoTowerRobot1: string;
  autoTowerRobot2: string;
  autoTowerRobot3: string;
  endGameTowerRobot1: string;
  endGameTowerRobot2: string;
  endGameTowerRobot3: string;
  /** Fuel scored in the alliance's hub, by match period. */
  hubScore?: { autoCount: number; teleopCount: number; totalCount: number };
  totalTowerPoints?: number;
  /** Points awarded to this alliance for the opponent's fouls. */
  foulPoints?: number;
  rp?: number;
  [key: string]: unknown;
}

export interface MatchTowerStatus {
  auto: [string, string, string];
  endgame: [string, string, string];
}

interface TBAMedia {
  type: string; // "imgur", "cdphotothread", "youtube", etc.
  foreign_key: string; // The ID/key for the media platform
  details?: {
    base64Image?: string;
  };
  preferred?: boolean;
  direct_url?: string;
  view_url?: string;
}

/**
 * Makes a request to The Blue Alliance API
 */
async function tbaFetch<T>(endpoint: string): Promise<T | null> {
  if (!TBA_AUTH_KEY) {
    console.error("TBA_AUTH_KEY is not configured");
    return null;
  }

  try {
    const response = await fetch(`${TBA_BASE_URL}${endpoint}`, {
      headers: {
        "X-TBA-Auth-Key": TBA_AUTH_KEY,
      },
    });

    if (!response.ok) {
      console.error(`TBA API error: ${response.status} ${response.statusText}`);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.error("Error fetching from TBA:", error);
    return null;
  }
}

/** Where an event is held, from TBA (lat/lng are often missing for recent events). */
export interface TBAEventLocation {
  city: string | null;
  state_prov: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
}

export async function getEventLocation(eventCode: string): Promise<TBAEventLocation | null> {
  const event = await tbaFetch<TBAEventLocation>(`/event/${eventCode}`);
  if (!event) return null;
  return {
    city: event.city ?? null,
    state_prov: event.state_prov ?? null,
    country: event.country ?? null,
    lat: event.lat ?? null,
    lng: event.lng ?? null,
  };
}

/** An event's official name on TBA, e.g. "Silicon Valley Regional". */
export async function getEventName(eventCode: string): Promise<string | null> {
  const event = await tbaFetch<{ name?: string }>(`/event/${eventCode}/simple`);
  return event?.name ?? null;
}

/** An event in TBA's season list. */
export interface TBAEventSimple {
  key: string;
  name: string;
  city: string | null;
  state_prov: string | null;
  country: string | null;
  start_date: string;
  end_date: string;
  event_type: number;
}

/** Every event in a season, by start date. */
export async function getEventsForYear(year: number): Promise<TBAEventSimple[]> {
  const events = await tbaFetch<TBAEventSimple[]>(`/events/${year}/simple`);
  return (events ?? []).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name));
}

export async function getMatchScores(
  eventCode: string,
  matchNumber: number
): Promise<number[] | null> {
  const matchKey = `${eventCode}_qm${matchNumber}`;
  const match = await tbaFetch<TBAMatch>(`/match/${matchKey}`);
  if (!match) return null;
  return [ match.alliances.red.score, match.alliances.blue.score ]
}

/**
 * Gets the team number that should be in a specific match role
 * @param eventCode - The event code (e.g., "2024cmp", "2024caln")
 * @param matchNumber - The match number
 * @param role - The role (red1, red2, red3, blue1, blue2, blue3) - NOT qual roles
 * @returns The team number (e.g., 1678) or null if not found
 */
export async function getMatchTeam(
  eventCode: string,
  matchNumber: number,
  role: string
): Promise<number | null> {
  // Map role to alliance and position
  const isRed = role.toLowerCase().startsWith("red");
  const alliance = isRed ? "red" : "blue";

  // Extract position number (red1 -> 0, red2 -> 1, red3 -> 2)
  const positionMatch = role.match(/\d+$/);
  if (!positionMatch) {
    console.error("Invalid role format:", role);
    return null;
  }
  const position = parseInt(positionMatch[0]) - 1; // Convert to 0-indexed

  // Fetch match data from TBA
  const matchKey = `${eventCode}_qm${matchNumber}`;
  const match = await tbaFetch<TBAMatch>(`/match/${matchKey}`);

  if (!match || !match.alliances) {
    console.error("Could not fetch match data for:", matchKey);
    return null;
  }

  // Get the team key from the appropriate alliance and position
  const teamKeys = match.alliances[alliance].team_keys;
  if (!teamKeys || position >= teamKeys.length) {
    console.error(`Position ${position} not found in ${alliance} alliance`);
    return null;
  }

  const teamKey = teamKeys[position]; // e.g., "frc1678", or "frc581B" for a team's B bot
  const [, number, bot] = teamKey.match(/^frc(\d+)([A-Z]?)$/i) ?? [];
  const teamNumber = parseInt(number);
  if (!bot) return teamNumber;

  // Scout a B bot under the off-season demo number the event lists for it, so its data and
  // pit scouting stay its own; the main team's number if the event doesn't list one.
  const { data: event } = await supabase.from("events").select("bbot_teams").eq("event_code", eventCode).limit(1).maybeSingle();
  return bbotDemoNumber(event?.bbot_teams, teamNumber, bot) ?? teamNumber;
}

/**
 * Extracts a usable photo URL from a team's media list for a single year.
 */
function selectPhotoFromMedia(
  media: TBAMedia[] | null,
  teamNumber: number,
  year: number
): string | null {
  if (!media || media.length === 0) {
    console.log(`No media found for team ${teamNumber} in ${year}`);
    return null;
  }

  // Filter out unsupported media types like avatar
  const supportedTypes = ["imgur", "cdphotothread"];
  const supportedMedia = media.filter(
    (m) => supportedTypes.includes(m.type) || m.direct_url || m.view_url
  );

  if (supportedMedia.length === 0) {
    console.log(
      `No supported media types found for team ${teamNumber} in ${year}`
    );
    return null;
  }

  // Find the preferred media entry from supported types
  const preferredMedia = supportedMedia.find((m) => m.preferred === true);
  const targetMedia = preferredMedia || supportedMedia[0]; // Fall back to first supported if no preferred

  console.log(`Selected media for team ${teamNumber}:`, targetMedia);

  // Handle different media types
  if (targetMedia.type === "imgur") {
    // Imgur can be jpg, png, or other formats - try without extension first
    return `https://i.imgur.com/${targetMedia.foreign_key}.jpg`;
  } else if (targetMedia.type === "cdphotothread") {
    // Chief Delphi photo thread - use direct_url if available
    return targetMedia.direct_url || null;
  } else if (targetMedia.direct_url) {
    return targetMedia.direct_url;
  } else if (targetMedia.view_url) {
    return targetMedia.view_url;
  }

  console.log(`Unsupported media type: ${targetMedia.type}`);
  return null;
}

/**
 * Gets the preferred team photo for a given year, falling back to the
 * team's other participated years (most recent first) if that year has
 * no usable media - teams often only upload photos for some seasons.
 * @param teamNumber - The team number (e.g., 1678)
 * @param year - The year (e.g., 2024, 2025)
 * @returns URL to the preferred team photo or null if not found
 */
export async function getTeamPhoto(
  teamNumber: number,
  year: number
): Promise<string | null> {
  const teamKey = `frc${teamNumber}`;

  const media = await tbaFetch<TBAMedia[]>(`/team/${teamKey}/media/${year}`);
  const photo = selectPhotoFromMedia(media, teamNumber, year);
  if (photo) return photo;

  // Fall back to other years this team has participated in, most recent first
  const years = await tbaFetch<number[]>(
    `/team/${teamKey}/years_participated`
  );
  const otherYears = (years || [])
    .filter((y) => y !== year)
    .sort((a, b) => b - a);

  for (const fallbackYear of otherYears) {
    const fallbackMedia = await tbaFetch<TBAMedia[]>(
      `/team/${teamKey}/media/${fallbackYear}`
    );
    const fallbackPhoto = selectPhotoFromMedia(
      fallbackMedia,
      teamNumber,
      fallbackYear
    );
    if (fallbackPhoto) return fallbackPhoto;
  }

  return null;
}

const TBA_LOGO_CACHE_PFX = "tba_logo_";
const TBA_LOGO_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days — avatars rarely change
// Session-only cache for bulk views that shouldn't fill localStorage (offline scouting data lives there too).
const memoryLogoCache = new Map<string, string | null>();

/**
 * Gets a team's FIRST-issued avatar/logo for a given year (as a data URI).
 * @param teamNumber - The team number (e.g., 1678)
 * @param year - The year (e.g., 2024, 2025)
 * @param persist - Cache the result in localStorage (default) or only in memory for this session
 * @returns Data URI for the team's logo, or null if not found
 */
export async function getTeamLogo(
  teamNumber: number,
  year: number,
  persist = true
): Promise<string | null> {
  const cKey = `${TBA_LOGO_CACHE_PFX}${teamNumber}_${year}`;
  if (memoryLogoCache.has(cKey)) return memoryLogoCache.get(cKey)!;
  try {
    const raw = localStorage.getItem(cKey);
    if (raw) {
      const { data, ts } = JSON.parse(raw) as { data: string | null; ts: number };
      if (Date.now() - ts < TBA_LOGO_CACHE_TTL) return data;
    }
  } catch { /* ignore */ }

  const teamKey = `frc${teamNumber}`;
  const media = await tbaFetch<TBAMedia[]>(`/team/${teamKey}/media/${year}`);
  const avatar = media?.find((m) => m.type === "avatar" && m.details?.base64Image);
  const logo = avatar?.details?.base64Image
    ? `data:image/png;base64,${avatar.details.base64Image}`
    : null;

  if (!persist) {
    memoryLogoCache.set(cKey, logo);
    return logo;
  }
  try {
    localStorage.setItem(cKey, JSON.stringify({ data: logo, ts: Date.now() }));
  } catch { /* ignore */ }

  return logo;
}

/**
 * Gets basic team information
 * @param teamNumber - The team number (e.g., 1678)
 * @returns Team data or null if not found
 */
export async function getTeamInfo(teamNumber: number) {
  const teamKey = `frc${teamNumber}`;
  return await tbaFetch(`/team/${teamKey}`);
}

const TBA_EV_CACHE_PFX = "tba_ev_";
const TBA_EV_CACHE_TTL = 5 * 60 * 1000; // 5 min

/**
 * Gets all matches for an event (with 5-min localStorage cache)
 * @param eventCode - The event code (e.g., "2024cmp", "2024caln")
 * @returns Array of matches or null if not found
 */
export async function getEventMatches(eventCode: string) {
  const cKey = TBA_EV_CACHE_PFX + eventCode;
  try {
    const raw = localStorage.getItem(cKey);
    if (raw) {
      const { data, ts } = JSON.parse(raw) as { data: TBAMatch[]; ts: number };
      if (Date.now() - ts < TBA_EV_CACHE_TTL) return data;
    }
  } catch { /* ignore */ }

  const data = await tbaFetch<TBAMatch[]>(`/event/${eventCode}/matches`);
  if (data) {
    try {
      localStorage.setItem(cKey, JSON.stringify({ data, ts: Date.now() }));
    } catch { /* ignore */ }
  }
  return data;
}

/** A playoff alliance from TBA's alliance selection, in seed order. */
export interface TBAEventAlliance {
  /** e.g. "Alliance 1"; missing for some older events. */
  name?: string | null;
  /** Team keys: the captain first, then picks in order. */
  picks: string[];
  /** A backup robot called in to replace one of the picks. */
  backup?: { in: string; out: string } | null;
  status?: {
    /** "won", "eliminated" or "playing". */
    status?: string;
    /** The last playoff level reached: "ef", "qf", "sf" or "f". */
    level?: string;
    /** Double-elimination events: the last round reached, e.g. "Round 3" or "Finals". */
    double_elim_round?: string | null;
  } | null;
}

/** The event's playoff alliances; null until alliance selection is published. */
export async function getEventAlliances(eventCode: string) {
  return tbaFetch<TBAEventAlliance[]>(`/event/${eventCode}/alliances`);
}

export interface TBATeamRanking {
  rank: number;
  /** Average ranking points per qualification match; null when TBA doesn't report it. */
  rpAverage: number | null;
  /** Qualification wins, losses and ties; null when TBA doesn't report it. */
  record: { wins: number; losses: number; ties: number } | null;
}

/** Each team's current qualification rank at an event, by team number; empty until TBA posts rankings. */
export async function getEventRankings(eventCode: string): Promise<Map<number, TBATeamRanking>> {
  const data = await tbaFetch<{
    rankings: Array<{
      rank: number;
      team_key: string;
      matches_played: number;
      sort_orders: number[] | null;
      extra_stats: number[] | null;
      record: { wins: number; losses: number; ties: number } | null;
    }> | null;
    sort_order_info: Array<{ name: string }> | null;
    extra_stats_info: Array<{ name: string }> | null;
  }>(`/event/${eventCode}/rankings`);
  // TBA's "Ranking Score" sort order is the average RP; failing that, total RP over matches played.
  const scoreIndex = data?.sort_order_info?.findIndex((info) => /ranking score/i.test(info.name)) ?? -1;
  const totalIndex = data?.extra_stats_info?.findIndex((info) => /ranking points/i.test(info.name)) ?? -1;
  return new Map((data?.rankings ?? []).map((row) => {
    const score = row.sort_orders?.[scoreIndex];
    const total = row.extra_stats?.[totalIndex];
    const rpAverage = score != null ? score : total != null && row.matches_played > 0 ? total / row.matches_played : null;
    return [Number(row.team_key.replace(/^frc/, "")), { rank: row.rank, rpAverage, record: row.record ?? null }];
  }));
}

/**
 * Returns cached TBA event matches without making a network request.
 * Returns null if nothing is cached or cache is stale.
 */
export function getCachedEventMatches(eventCode: string): TBAMatch[] | null {
  try {
    const raw = localStorage.getItem(TBA_EV_CACHE_PFX + eventCode);
    if (!raw) return null;
    const { data, ts } = JSON.parse(raw) as { data: TBAMatch[]; ts: number };
    if (Date.now() - ts < TBA_EV_CACHE_TTL) return data;
  } catch { /* ignore */ }
  return null;
}

export interface TBATeamSimple {
  team_number: number;
  nickname: string;
  city: string | null;
  state_prov: string | null;
}

/**
 * Gets all teams at an event (simple format)
 * @param eventCode - The event code (e.g., "2024cmp", "2024caln")
 * @returns Array of teams or empty array if not found
 */
export async function getEventTeams(eventCode: string): Promise<TBATeamSimple[]> {
  return (await tbaFetch<TBATeamSimple[]>(`/event/${eventCode}/teams/simple`)) ?? [];
}

/**
 * Gets autoTowerRobot1-3 and endgameRobotTower1-3 from TBA match score breakdown
 * @param eventCode - The event code (e.g., "2026caln")
 * @param matchNumber - The qual match number
 * @param alliance - "red" or "blue"
 * @returns Tower status for all three robots, or null if not available
 */
export async function getMatchTowerStatus(
  eventCode: string,
  matchNumber: number,
  alliance: "red" | "blue"
): Promise<MatchTowerStatus | null> {
  const matchKey = `${eventCode}_qm${matchNumber}`;
  const match = await tbaFetch<TBAMatch>(`/match/${matchKey}`);

  if (!match?.score_breakdown) {
    console.error("No score breakdown available for:", matchKey);
    return null;
  }

  const breakdown = match.score_breakdown[alliance];
  return {
    auto: [breakdown.autoTowerRobot1, breakdown.autoTowerRobot2, breakdown.autoTowerRobot3],
    endgame: [breakdown.endGameTowerRobot1, breakdown.endGameTowerRobot2, breakdown.endGameTowerRobot3],
  };
}