/**
 * 2026 Kickoff Countdown: a daily login reward from Dec 19, 2026 to Jan 9, 2027 (Pacific time).
 * Each day someone opens the app during it they get the next reward in line: day 1's on their
 * first day, day 2's on their second, and so on. There are as many rewards as days, so missing
 * a day means never reaching the last ones.
 *
 * The server hands the rewards out (claim_kickoff_countdown, in
 * supabase/migrations/20261218020_kickoff_countdown.sql); this list is what the app shows, so keep
 * the two in step.
 */

export const KICKOFF_COUNTDOWN = {
  id: "kickoff_countdown_2026",
  name: "2026 Kickoff Countdown",
  /** First and last day, inclusive, Pacific time ("YYYY-MM-DD"). */
  startDate: "2026-12-19",
  endDate: "2027-01-09",
} as const;

export type KickoffReward =
  | { kind: "points"; amount: number }
  | { kind: "cosmetic"; id: string }
  | { kind: "crate"; tier: "common" | "uncommon" | "rare" }
  | { kind: "pack"; packId: string; name: string }
  | { kind: "card"; cardId: string }
  /** A card of their choosing, Common to Legendary (picked in the popup). */
  | { kind: "card_pick" };

export interface KickoffDay {
  rewards: KickoffReward[];
  /** Shown big in that day's popup. */
  message?: string;
}

const points = (amount: number): KickoffDay => ({ rewards: [{ kind: "points", amount }] });

export const KICKOFF_DAYS: KickoffDay[] = [
  /* 1 */ { rewards: [{ kind: "cosmetic", id: "decoration_snowman" }] },
  /* 2 */ points(100),
  /* 3 */ { rewards: [{ kind: "crate", tier: "uncommon" }] },
  /* 4 */ points(100),
  /* 5 */ { rewards: [{ kind: "pack", packId: "ip26", name: "Iron Panthers" }] },
  /* 6 */ points(200),
  /* 7 */ {
    rewards: [
      { kind: "cosmetic", id: "theme_blizzard" },
      { kind: "cosmetic", id: "decoration_christmas_tree" },
    ],
    message: "Merry Chrysler!",
  },
  /* 8 */ { rewards: [{ kind: "crate", tier: "rare" }] },
  /* 9 */ points(200),
  /* 10 */ points(200),
  /* 11 */ points(500),
  /* 12 */ points(500),
  /* 13 */ {
    rewards: [
      { kind: "card", cardId: "ip26-m-pranav-bajaj" },
      { kind: "points", amount: 500 },
    ],
    message: "Happy birthday Pranav!",
  },
  /* 14 */ { rewards: [{ kind: "card_pick" }], message: "Happy new years!" },
  /* 15 */ points(1000),
  /* 16 */ points(1000),
  /* 17 */ points(1000),
  /* 18 */ points(1000),
  /* 19 */ points(1000),
  /* 20 */ points(1000),
  /* 21 */ points(1000),
  /* 22 */ { rewards: [{ kind: "cosmetic", id: "theme_chill_out" }], message: "Have a nice kickoff!" },
];

export const KICKOFF_DAY_COUNT = KICKOFF_DAYS.length;

/** Today, Pacific time ("YYYY-MM-DD"), as the event counts days. */
export function kickoffToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

export const isKickoffCountdownOn = (now = new Date()) => {
  const today = kickoffToday(now);
  return KICKOFF_COUNTDOWN.startDate <= today && today <= KICKOFF_COUNTDOWN.endDate;
};

/** Days of the event still to come after today (0 on its last day). */
export function kickoffDaysLeftAfterToday(now = new Date()): number {
  const toDay = (key: string) => {
    const [year, month, day] = key.split("-").map(Number);
    return Date.UTC(year, month - 1, day) / 86_400_000;
  };
  return Math.max(0, toDay(KICKOFF_COUNTDOWN.endDate) - toDay(kickoffToday(now)));
}

/**
 * Sent on `window` (detail: { day }) by the developer tools to preview a day's popup and collect
 * its rewards in the sandbox.
 */
export const KICKOFF_PREVIEW_EVENT = "kickoff-countdown-preview";

/** Sent on `window` after a reward is given, so an open Shop or Packs tab can refresh. */
export const KICKOFF_REWARDED_EVENT = "kickoff-countdown-rewarded";
