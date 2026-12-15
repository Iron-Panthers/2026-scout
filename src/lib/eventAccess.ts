import type { Event, Profile } from "@/types";

/** Managers (by flag or role) and developers can scout any event. */
export function isEventManager(profile: Pick<Profile, "is_manager" | "is_developer" | "role"> | null | undefined): boolean {
  return !!profile && (profile.is_manager || profile.is_developer || profile.role === "manager" || profile.role === "admin");
}

/**
 * Whether someone can scout an event's matches: scouts added to it (its `users`), managers and
 * developers; a guest (not signed in) only the active event. Everyone can still look at an event's
 * strategy dashboards and bet on it. The server checks the same when a submission comes in
 * (can_scout_event).
 */
export function canScoutEvent(
  event: Pick<Event, "users" | "is_active">,
  userId: string | null | undefined,
  profile: Pick<Profile, "is_manager" | "is_developer" | "role"> | null | undefined
): boolean {
  if (!userId) return event.is_active;
  if (isEventManager(profile)) return true;
  return (event.users ?? []).map(String).includes(userId);
}
