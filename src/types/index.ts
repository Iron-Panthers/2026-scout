import type { PitMapLayout } from "@/lib/pitMapBoxes";

// Scout/User Types
export interface Scout {
  id: string; // Changed from number to string (UUID from database)
  name: string;
  initials: string;
  avatar: string;
  // Whether this scout is on the currently selected event's registered
  // roster (availableScouts) vs. only found in the full scout list
  // (allScouts) as a fallback — false surfaces a "Not registered for
  // Event" warning in the manager's assignment grid.
  registered?: boolean;
}

// Profile Type (from Supabase)
export interface Profile {
  id: string;
  name: string | null;
  role: "scout" | "manager" | "admin" | "developer";
  is_manager: boolean;
  // Gates access to the internal dev/test tools (mirrors is_manager) —
  // separate from `role`, which is just a display label.
  is_developer: boolean;
  /** Whether they're clocked in at an event right now, and since when. */
  clocked_in?: boolean;
  clocked_in_at?: string | null;
  avatar_url: string | null;
  // Push notifications for new messages (Settings → Notifications → Messages)
  message_notifications?: boolean;
  // Seasons they were on the team (set on their profile page)
  team_years?: number[];
  created_at: string;
  updated_at: string;
}

// Event Type (database event)
export interface Event {
  id: string;
  name: string;
  event_code: string | null; // TBA event code (e.g., "2024cmp", "2024caln")
  is_active: boolean; // Only one event should be active at a time
  location: string | null;
  start_date: string | null;
  end_date: string | null;
  scouting_map_url: string | null; // URL to the scouting map image
  // Where each team's pit is on that map, found from the numbers printed on it (lib/pitMap);
  // for another map (imageUrl not the current one) it's out of date and found again
  pit_map_layout?: PitMapLayout | null;
  // Scouters assigned per robot each match: 2 = primary + co-scout, 1 = primary only.
  // Missing on sandbox events created before the setting existed; treat that as 2.
  scouters_per_robot?: 1 | 2;
  // The scouter who runs the live picklist for this event (set on the Event Information tab).
  picklist_host_id?: string | null;
  // Off-season demo team numbers that are really a team's B/C/D/E robot, as {"9991": "581B"},
  // shown with the main team's logo and letter while convert_bbots is on (see lib/bbots).
  convert_bbots?: boolean;
  bbot_teams?: Record<string, string> | null;
  // A demo replaying a real event: results are hidden until a manager reveals each one
  // (reveal_match_result), never filled in from TBA.
  manual_results?: boolean;
  // Accounts created on this day (Pacific) join the event and start with signup_points coins.
  signup_date?: string | null;
  signup_points?: number | null;
  created_at: string;
  updated_at: string;
  users: string[];
}

// Scouting Event (action logged during match)
export interface ScoutingEvent {
  type: string;
  timestamp: number;
}

// Shot Event (shot location with timestamp)
export interface ShotEvent {
  x: number;
  y: number;
  timestamp: number;
}

// Match Type (from Supabase)
export interface Match {
  id: string;
  name: string;
  event_id: string | null;
  match_number: number;
  red1_scouter_id: string | null;
  red2_scouter_id: string | null;
  red3_scouter_id: string | null;
  qual_red_scouter_id: string | null;
  blue1_scouter_id: string | null;
  blue2_scouter_id: string | null;
  blue3_scouter_id: string | null;
  qual_blue_scouter_id: string | null;
  // Second ("co-scout") slot per role — see ROLE_TO_COLUMN_2 in roleUtils.ts.
  red1_scouter_id_2: string | null;
  red2_scouter_id_2: string | null;
  red3_scouter_id_2: string | null;
  qual_red_scouter_id_2: string | null;
  blue1_scouter_id_2: string | null;
  blue2_scouter_id_2: string | null;
  blue3_scouter_id_2: string | null;
  qual_blue_scouter_id_2: string | null;
  winning_alliance: "red" | "blue" | "tie" | null;
  // Deprecated — predictions now come from match13 (see match13_red_win_prob).
  // Left in place since dropping the column isn't necessary; nothing writes to it anymore.
  statbotics_red_win_prob: number | null;
  match13_red_win_prob: number | null;
  pred_time: string | null;
  red_score: number | null;
  blue_score: number | null;
  created_at: string;
  updated_at: string;
}

// Roster Type (from Supabase) - scout assignment templates
export interface Roster {
  id: string;
  name: string;
  description: string | null;
  event_id: string;
  created_by: string | null; // null once its creator deleted their account
  red1_scouter_id: string | null;
  red2_scouter_id: string | null;
  red3_scouter_id: string | null;
  qual_red_scouter_id: string | null;
  blue1_scouter_id: string | null;
  blue2_scouter_id: string | null;
  blue3_scouter_id: string | null;
  qual_blue_scouter_id: string | null;
  // Second ("co-scout") slot per role — see ROLE_TO_COLUMN_2 in roleUtils.ts.
  red1_scouter_id_2: string | null;
  red2_scouter_id_2: string | null;
  red3_scouter_id_2: string | null;
  qual_red_scouter_id_2: string | null;
  blue1_scouter_id_2: string | null;
  blue2_scouter_id_2: string | null;
  blue3_scouter_id_2: string | null;
  qual_blue_scouter_id_2: string | null;
  created_at: string;
  updated_at: string;
}

// Role Types
export type Role =
  | "red1"
  | "red2"
  | "red3"
  | "blue1"
  | "blue2"
  | "blue3"
  | "qualRed"
  | "qualBlue";

// Match Types
export interface ScheduledMatch {
  id: number;
  scouterName: string;
  matchNumber: string;
  team: number;
  role: Role;
  time: string;
}

export interface PastMatch {
  id: number;
  scouterName: string;
  matchNumber: string;
  team: number;
  role: Role;
  time: string;
}

// Manager Assignment Types
export interface MatchAssignment {
  matchNumber: number;
  matchId?: string;
  assignments: Partial<Record<Role, Scout | null>>;
  // Second ("co-scout") slot per role, shown/edited alongside `assignments`.
  assignments2?: Partial<Record<Role, Scout | null>>;
}

export interface SelectedCell {
  matchNumber: number;
  role: Role;
  slot?: 1 | 2;
}

// Component Props Types
export interface DashboardHeaderProps {
  userName: string;
  subtitle?: string;
  subtitles?: string[];
}

export interface UserProfileMenuProps {
  userName: string;
  userInitials: string;
  avatarUrl?: string;
  isManager?: boolean;
}

// Pit Scouting Types
export * from "./pitScouting";

export interface PitScoutingAssignment {
  id: string;
  event_id: string;
  team_number: number;
  scouter_id: string | null;
  /** Question ids (and "photo") a rescout asks the scouter to redo; null for a regular assignment. */
  rescout_fields?: string[] | null;
  created_at: string;
  updated_at: string;
}

// Picklist Types
export interface PicklistRow {
  id: string;
  user_id: string;
  event_id: string;
  picked_team_numbers: number[];
  do_not_pick_team_numbers: number[];
  created_at: string;
  updated_at: string;
}

export interface PicklistTeamNote {
  id: string;
  user_id: string;
  event_id: string;
  team_number: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

// Game Shop Types
export interface GameDefinition {
  id: string;
  name: string;
  description: string;
  cost: number;
  iframeUrl: string;
  thumbnailUrl: string;
  /** "contain" shows the whole thumbnail (e.g. a wide logo) instead of cropping it to fill. Defaults to "cover". */
  thumbnailFit?: "cover" | "contain";
  /** A game built into the app with its own page: playing it opens this route instead of iframeUrl. */
  route?: string;
}

export interface GameProfile {
  id: string;
  user_id: string;
  points: number;
  event_points: number; // separate currency, spent on event-exclusive cosmetics
  unlocked_games: string[];
  owned_cosmetics: string[];
  equipped_cosmetics: Record<string, string>; // slot -> cosmetic id
  event_cosmetic_sources: Record<string, string>; // cosmetic id -> event name it was purchased from
  /** Shop crates to open for free, by crate tier id (e.g. from the Kickoff Countdown). */
  free_crates?: Record<string, number>;
  /** ScouTCG packs to open for free, by pack id (e.g. from the Kickoff Countdown). */
  bonus_tcg_packs?: Record<string, number>;
  created_at: string;
  updated_at: string;
}
