import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * Where your own profile's Back button goes: the dashboard you were last on (scout, manager,
 * strategy or guest). Only dashboards count, so pages opened from the profile (the Shop, ScouTCG,
 * achievements...) never become Back's target and can't make it bounce between them and the
 * profile. Kept in sessionStorage, so it survives a reload.
 */
const PROFILE_BACK_KEY = "profile-back-to";

const DASHBOARDS = ["/dashboard", "/manager", "/strategy", "/guest"];

/** Records the dashboard to go back to from the profile; render once inside the router. */
export function ProfileBackTracker() {
  const location = useLocation();
  useEffect(() => {
    if (!DASHBOARDS.includes(location.pathname)) return;
    try {
      sessionStorage.setItem(PROFILE_BACK_KEY, location.pathname + location.search);
    } catch {
      // Storage blocked: Back goes to the scout dashboard
    }
  }, [location.pathname, location.search]);
  return null;
}

/** The dashboard to go back to from your profile (the scout dashboard if none was recorded). */
export function profileBackTarget(): string {
  try {
    const saved = sessionStorage.getItem(PROFILE_BACK_KEY);
    return saved && DASHBOARDS.includes(saved.split("?")[0]) ? saved : "/dashboard";
  } catch {
    return "/dashboard";
  }
}
