import { supabase } from "@/lib/supabase";
import { addDevAchievement, getDevAchievements, getDevPitSubmissions, getDevScoutedEventSummaries, isDevModeActive } from "@/lib/devMode";
import { getScoutedEvents, type ScoutedEvent } from "@/lib/scoutingHistory";

/**
 * Achievements come two ways, and anyone viewing a profile sees the same ones:
 *   - worked out live from what's already public on a scouter's profile (events and
 *     matches scouted, team years, event leaderboards);
 *   - "unlocked" the moment they happen, for things only the scouter can see (FRCdle
 *     rolls, owned cosmetics, picklists, bets, pages they open, long comments), and saved in
 *     user_achievements via unlockAchievement().
 */

export type AchievementIcon =
  | "clipboard"
  | "map"
  | "trophy"
  | "users"
  | "crown"
  | "bug"
  | "star"
  | "calendar"
  | "globe"
  | "sparkles"
  | "shirt"
  | "flame"
  | "house"
  | "dice"
  | "list"
  | "eye"
  | "trending"
  | "radio"
  | "message"
  | "cards"
  | "skull"
  | "cat";

export interface AchievementDefinition {
  id: string;
  name: string;
  description: string;
  icon: AchievementIcon;
  /** How far along the scouter is, and the target; earned once progress reaches the goal. */
  measure: (data: AchievementData) => number;
  goal: number;
  /** Hidden until earned: shown as "???" (name, description, icon and progress). */
  secret?: boolean;
}

export interface AchievementData {
  events: ScoutedEvent[];
  teamYears: number[];
  /** Events where they had the most submissions on the leaderboard (ties count). */
  topScoutEvents: number;
  /** Achievements saved as they happened (user_achievements). */
  unlocked: Set<string>;
  /** Teams they've pit scouted (each team at each event once), and the most at one event. */
  pitScouted: PitScoutedCounts;
}

export interface PitScoutedCounts {
  teams: number;
  mostAtOneEvent: number;
}

export interface AchievementProgress extends AchievementDefinition {
  progress: number;
  earned: boolean;
  /** Points paid once, when it's earned. */
  points: number;
}

const matchesScouted = (data: AchievementData) => data.events.reduce((sum, event) => sum + (event.matchesScouted ?? 0), 0);
const seasonsScouted = (data: AchievementData) =>
  new Set(data.events.map((event) => event.startDate?.slice(0, 4) ?? event.eventCode?.slice(0, 4)).filter(Boolean)).size;
const isChampionship = (event: ScoutedEvent) => /\b(division|einstein|championship)\b/i.test(event.name);
const mostMatchesAtOneEvent = (data: AchievementData) => Math.max(0, ...data.events.map((event) => event.matchesScouted ?? 0));
/** For achievements earned in the moment: done once it's been unlocked. */
const unlocked = (id: string) => (data: AchievementData) => (data.unlocked.has(id) ? 1 : 0);
const pitTeams = (data: AchievementData) => data.pitScouted.teams;

/** Pit scouting counts from someone's submissions: each team at each event counts once. */
function countPitScouted(submissions: Array<{ event_id: string; team_num: number }>): PitScoutedCounts {
  const byEvent = new Map<string, Set<number>>();
  for (const { event_id, team_num } of submissions) {
    if (!byEvent.has(event_id)) byEvent.set(event_id, new Set());
    byEvent.get(event_id)!.add(team_num);
  }
  const perEvent = [...byEvent.values()].map((teams) => teams.size);
  return { teams: perEvent.reduce((sum, n) => sum + n, 0), mostAtOneEvent: Math.max(0, ...perEvent) };
}

export const ACHIEVEMENTS: AchievementDefinition[] = [
  // Scouting
  { id: "first_match", name: "First Scout", description: "Scout your first match", icon: "clipboard", measure: matchesScouted, goal: 1 },
  { id: "matches_25", name: "Getting the Hang of It", description: "Scout 25 matches", icon: "clipboard", measure: matchesScouted, goal: 25 },
  { id: "matches_100", name: "Centurion", description: "Scout 100 matches", icon: "clipboard", measure: matchesScouted, goal: 100 },
  { id: "matches_250", name: "Scouting Machine", description: "Scout 250 matches", icon: "clipboard", measure: matchesScouted, goal: 250 },
  // Pit scouting
  { id: "pit_1", name: "Cat ears?", description: "Pit scout a team", icon: "cat", measure: pitTeams, goal: 1 },
  { id: "pit_10", name: "Cat ears...", description: "Pit scout 10 teams", icon: "cat", measure: pitTeams, goal: 10 },
  { id: "pit_100", name: "Cat ears!!!", description: "Pit scout 100 teams", icon: "cat", measure: pitTeams, goal: 100 },
  {
    id: "pit_event_10",
    name: "Need... More... Questions...",
    description: "Pit scout 10 teams at one event",
    icon: "cat",
    measure: (d) => d.pitScouted.mostAtOneEvent,
    goal: 10,
  },
  { id: "yapper", name: "Yapper", description: "Write 200 words in one comment", icon: "message", measure: unlocked("yapper"), goal: 1 },
  // Events
  { id: "events_1", name: "On the Map", description: "Scout at an event", icon: "map", measure: (d) => d.events.length, goal: 1 },
  { id: "events_5", name: "Road Warrior", description: "Scout at 5 events", icon: "map", measure: (d) => d.events.length, goal: 5 },
  { id: "events_10", name: "Globetrotter", description: "Scout at 10 events", icon: "globe", measure: (d) => d.events.length, goal: 10 },
  {
    id: "championship",
    name: "World Stage",
    description: "Scout at the FIRST Championship",
    icon: "trophy",
    measure: (d) => (d.events.some(isChampionship) ? 1 : 0),
    goal: 1,
  },
  { id: "seasons_3", name: "Through the Years", description: "Scout events in 3 different seasons", icon: "calendar", measure: seasonsScouted, goal: 3 },
  // Team
  { id: "no_life", name: "No Life", description: "Scout 50+ matches at a single event", icon: "flame", measure: mostMatchesAtOneEvent, goal: 50, secret: true },
  { id: "veteran", name: "Veteran", description: "Be on the team for 3 seasons", icon: "users", measure: (d) => d.teamYears.length, goal: 3 },
  {
    id: "top_scout",
    name: "Top Scout",
    description: "Have the most submissions at an event",
    icon: "star",
    measure: (d) => d.topScoutEvents,
    goal: 1,
  },
  // Strategy
  { id: "picklist", name: "Strategist", description: "Complete a picklist (sort every team)", icon: "list", measure: unlocked("picklist"), goal: 1 },
  { id: "match_view", name: "Analyst", description: "View a match in the match dashboard", icon: "eye", measure: unlocked("match_view"), goal: 1 },
  { id: "live_picklist", name: "Picklister", description: "Open the live picklist", icon: "radio", measure: unlocked("live_picklist"), goal: 1 },
  {
    id: "picklist_suggestion",
    name: "Erm... ackshually...",
    description: "Suggest a move in the live picklist",
    icon: "message",
    measure: unlocked("picklist_suggestion"),
    goal: 1,
  },
  // Betting
  {
    id: "upset",
    name: "Called It",
    description: "Win a bet on an alliance with under a 20% chance of winning",
    icon: "trending",
    measure: unlocked("upset"),
    goal: 1,
    secret: true,
  },
  { id: "rip", name: "RIP", description: "Lose 10,000 points on bets", icon: "skull", measure: unlocked("rip"), goal: 1 },
  // FRCdle
  { id: "mythic", name: "Mythic", description: "Get a Mythic roll in FRCdle", icon: "sparkles", measure: unlocked("mythic"), goal: 1, secret: true },
  {
    id: "frcdle_5026",
    name: "Home Team",
    description: "Roll 5026 somewhere in an FRCdle number",
    icon: "house",
    measure: unlocked("frcdle_5026"),
    goal: 1,
    secret: true,
  },
  {
    id: "theres_nothing",
    name: "There's Nothing.",
    description: "Spin an FRCdle number without a single team inside",
    icon: "dice",
    measure: unlocked("theres_nothing"),
    goal: 1,
    secret: true,
  },
  {
    id: "full_roll",
    name: "Perfect Roll",
    description: "Roll every FRC team across all your FRCdle rolls",
    icon: "dice",
    measure: unlocked("full_roll"),
    goal: 1,
    secret: true,
  },
  { id: "frcdle_xp_1k", name: "Roller", description: "Earn 1,000 total xP in FRCdle", icon: "dice", measure: unlocked("frcdle_xp_1k"), goal: 1 },
  { id: "frcdle_xp_10k", name: "Spinner", description: "Earn 10,000 total xP in FRCdle", icon: "dice", measure: unlocked("frcdle_xp_10k"), goal: 1 },
  { id: "frcdle_xp_100k", name: "Gambler", description: "Earn 100,000 total xP in FRCdle", icon: "dice", measure: unlocked("frcdle_xp_100k"), goal: 1 },
  // Shop
  { id: "collector", name: "Collector", description: "Own every cosmetic item", icon: "shirt", measure: unlocked("collector"), goal: 1 },
  {
    id: "mad_collector",
    name: "Mad collector",
    description: "Collect every card in the 2026 Madtown Throwdown pack",
    icon: "cards",
    measure: unlocked("mad_collector"),
    goal: 1,
  },
  {
    id: "dedication",
    name: "Dedication",
    description: "Collect every card in the Iron Panthers pack",
    icon: "cards",
    measure: unlocked("dedication"),
    goal: 1,
  },
  // Easter eggs
  {
    id: "find_verity",
    name: "Find Verity.",
    description: "Hey! It's me!",
    icon: "eye",
    measure: unlocked("find_verity"),
    goal: 1,
    secret: true,
  },
];

export type UnlockableAchievement =
  | "yapper"
  | "picklist"
  | "match_view"
  | "live_picklist"
  | "picklist_suggestion"
  | "upset"
  | "mythic"
  | "frcdle_5026"
  | "theres_nothing"
  | "full_roll"
  | "collector"
  | "rip"
  | "frcdle_xp_1k"
  | "frcdle_xp_10k"
  | "frcdle_xp_100k"
  | "mad_collector"
  | "dedication"
  | "find_verity";

/**
 * Points each achievement pays (once, when it's earned). The database pays them from its
 * own copy: keep these in sync with achievement_rewards (latest amounts in
 * supabase/migrations/20261027030_match_achievement_points_to_app.sql,
 * supabase/migrations/20261027050_add_live_picklist_achievements.sql,
 * supabase/migrations/20261102010_add_yapper_achievement.sql and
 * supabase/migrations/20261105040_add_theres_nothing_achievement.sql and
 * supabase/migrations/20261124050_add_tcg_frcdle_betting_achievements.sql and
 * supabase/migrations/20261203010_add_find_verity_achievement.sql and
 * supabase/migrations/20261203020_find_verity_203_points.sql and
 * supabase/migrations/20261216010_add_dedication_achievement.sql and
 * supabase/migrations/20261216020_add_pit_scouting_achievements.sql).
 */
export const ACHIEVEMENT_POINTS: Record<string, number> = {
  first_match: 10,
  matches_25: 400,
  matches_100: 1000,
  matches_250: 3000,
  yapper: 50,
  events_1: 25,
  events_5: 500,
  events_10: 2000,
  championship: 100,
  seasons_3: 1000,
  no_life: 1000,
  veteran: 800,
  top_scout: 500,
  picklist: 100,
  match_view: 10,
  live_picklist: 10,
  picklist_suggestion: 25,
  upset: 150,
  mythic: 200,
  frcdle_5026: 200,
  theres_nothing: 1500,
  full_roll: 200000,
  collector: 1500,
  rip: 500,
  frcdle_xp_1k: 100,
  frcdle_xp_10k: 1000,
  frcdle_xp_100k: 5000,
  mad_collector: 3000,
  dedication: 10000,
  pit_1: 25,
  pit_10: 250,
  pit_100: 2500,
  pit_event_10: 500,
  find_verity: 203,
};

import { ACHIEVEMENT_UNLOCKED_EVENT } from "@/lib/achievementEvents";
export { ACHIEVEMENT_UNLOCKED_EVENT, ACHIEVEMENT_CHECK_EVENT, requestAchievementCheck } from "@/lib/achievementEvents";

// Already saved (or being saved) this session, so repeat checks don't hit the database
const unlockedThisSession = new Set<string>();

function announce(id: string) {
  const achievement = ACHIEVEMENTS.find((a) => a.id === id);
  if (achievement) {
    window.dispatchEvent(
      new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, { detail: { ...achievement, points: ACHIEVEMENT_POINTS[achievement.id] ?? 0 } })
    );
  }
}

/**
 * Records an achievement earned in the moment (no-op if they already have it), paying its
 * points, and announces it if it's new. In the developer sandbox it's recorded in the
 * sandbox's own data (and pays sandbox points), never the real account.
 */
export async function unlockAchievement(userId: string | null | undefined, id: UnlockableAchievement | string): Promise<void> {
  if (!userId) return;
  if (isDevModeActive()) {
    if (addDevAchievement(userId, id, ACHIEVEMENT_POINTS[id] ?? 0)) announce(id);
    return;
  }
  const sessionKey = `${userId}:${id}`;
  if (unlockedThisSession.has(sessionKey)) return;
  unlockedThisSession.add(sessionKey);
  const { data, error } = await supabase
    .from("user_achievements")
    .upsert({ user_id: userId, achievement_id: id }, { onConflict: "user_id,achievement_id", ignoreDuplicates: true })
    .select("achievement_id");
  if (error) {
    unlockedThisSession.delete(sessionKey); // try again next time
    console.error("Error recording achievement:", error);
    return;
  }
  // A row back means it was just inserted (an existing one is ignored and not returned)
  if (data && data.length > 0) announce(id);
}

// "Yapper": words needed in a single comment (quant comments, or one team's qual comments)
const YAPPER_WORDS = 200;
const COMMENT_FIELDS = ["comments", "commentsTeam1", "commentsTeam2", "commentsTeam3"];
const wordCount = (text: unknown) => (typeof text === "string" ? text.trim().split(/\s+/).filter(Boolean).length : 0);

/** After scouting is submitted: unlocks "Yapper" if any one of its comments is long enough. */
export function checkCommentAchievements(userId: string | null | undefined, scoutingData: Record<string, unknown>) {
  if (COMMENT_FIELDS.some((field) => wordCount(scoutingData[field]) >= YAPPER_WORDS)) void unlockAchievement(userId, "yapper");
}

/**
 * Achievements earned from live profile data (matches, events, team years...) aren't
 * saved when they happen; this records the ones they've reached but not been paid for yet,
 * which pays out their points. Only for the signed-in scouter's own achievements.
 */
export function claimEarnedAchievements(userId: string, achievements: AchievementProgress[], data: AchievementData) {
  for (const achievement of achievements) {
    if (achievement.earned && !data.unlocked.has(achievement.id)) void unlockAchievement(userId, achievement.id);
  }
}

export function evaluateAchievements(data: AchievementData): AchievementProgress[] {
  return ACHIEVEMENTS.map((achievement) => {
    const progress = achievement.measure(data);
    return {
      ...achievement,
      progress: Math.min(progress, achievement.goal),
      earned: progress >= achievement.goal,
      points: ACHIEVEMENT_POINTS[achievement.id] ?? 0,
    };
  });
}

/**
 * The sandbox's version of the data: its own scouting history and the achievements earned
 * there, starting from nothing (no team years or leaderboard wins carried over).
 */
export function getDevAchievementData(userId: string): AchievementData {
  const events: ScoutedEvent[] = getDevScoutedEventSummaries(userId).map((event) => ({
    key: event.eventId,
    name: event.name,
    eventCode: event.eventCode,
    location: null,
    startDate: null,
    endDate: null,
    matchesScouted: event.matches,
    submissions: event.matches,
  }));
  return {
    events,
    teamYears: [],
    topScoutEvents: 0,
    unlocked: getDevAchievements(userId),
    pitScouted: countPitScouted(getDevPitSubmissions(userId)),
  };
}

/** How many scouters hold each achievement, out of every scouter on the app. */
export interface AchievementHolderCounts {
  scouters: number;
  /** Scouters holding it, by achievement id (missing means nobody yet). */
  holders: Map<string, number>;
}

/**
 * Every achievement's holder count. Profile-based achievements are counted once they're
 * recorded, which the app does in the background whenever a scouter opens it.
 */
export async function getAchievementHolderCounts(): Promise<AchievementHolderCounts | null> {
  const { data, error } = await supabase.rpc("get_achievement_holder_counts");
  if (error || !data) {
    if (error) console.error("Error loading achievement holder counts:", error);
    return null;
  }
  const { scouters, holders } = data as { scouters: number; holders: Record<string, number> };
  return { scouters, holders: new Map(Object.entries(holders)) };
}

/** Everything the achievements are worked out from, for one scouter. */
export async function getAchievementData(
  userId: string,
  teamYears: number[],
  events?: ScoutedEvent[],
  /** Which events' leaderboards to bring up to date first (see getScoutedEvents). */
  refresh: "all" | "active" = "all"
): Promise<AchievementData> {
  const scouted = events ?? (await getScoutedEvents(userId, refresh));
  // Leaderboards only exist for events the app recorded (not ones the scouter added)
  const recordedEventIds = scouted.filter((event) => !event.addedByScouter).map((event) => event.key);

  const [leaderboards, saved, pit] = await Promise.all([
    recordedEventIds.length > 0
      ? supabase.from("event_leaderboards").select("event_id, scouter_id, submission_count").in("event_id", recordedEventIds)
      : Promise.resolve({ data: [] as Array<{ event_id: string; scouter_id: string; submission_count: number }>, error: null }),
    supabase.from("user_achievements").select("achievement_id").eq("user_id", userId),
    supabase.from("pit_scouting_submissions").select("event_id, team_num").eq("scouter_id", userId),
  ]);
  if (pit.error) console.error("Error loading pit scouting for achievements:", pit.error);
  if (saved.error) console.error("Error loading achievements:", saved.error);
  if (leaderboards.error) console.error("Error loading leaderboards:", leaderboards.error);

  // Events where nobody had more submissions than them
  const best = new Map<string, number>();
  const mine = new Map<string, number>();
  for (const row of (leaderboards.data ?? []) as Array<{ event_id: string; scouter_id: string; submission_count: number }>) {
    best.set(row.event_id, Math.max(best.get(row.event_id) ?? 0, row.submission_count));
    if (row.scouter_id === userId) mine.set(row.event_id, row.submission_count);
  }
  const topScoutEvents = [...mine.entries()].filter(([eventId, count]) => count > 0 && count >= (best.get(eventId) ?? 0)).length;

  return {
    events: scouted,
    teamYears,
    topScoutEvents,
    unlocked: new Set(((saved.data ?? []) as Array<{ achievement_id: string }>).map((row) => row.achievement_id)),
    pitScouted: countPitScouted((pit.data ?? []) as Array<{ event_id: string; team_num: number }>),
  };
}
