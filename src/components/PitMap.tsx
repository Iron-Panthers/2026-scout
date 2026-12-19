import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { getEventTeams } from "@/lib/blueAlliance";
import { eventBBots, withBBotNames } from "@/lib/bbots";
import { getDevPitAssignments, getDevTeams, isDevEventId } from "@/lib/devMode";
import { getPitScoutingByEvent } from "@/lib/pitScouting";
import { getPitAssignmentsForEvent } from "@/lib/pitScoutingAssignments";
import { getPitClaims, isLiveClaim, type PitClaim } from "@/lib/pitClaims";
import { detectPitMapLayout, PIT_MAP_DETECT_VERSION, savePitMapLayout, type PitMapLayout } from "@/lib/pitMap";
import { supabase } from "@/lib/supabase";
import type { Event } from "@/types";

// Layouts found this session, by map image (so a map isn't read twice, even where it can't be saved)
const foundLayouts = new Map<string, PitMapLayout>();

/** The teams at an event (with their names), to pick out of the numbers on its map (empty when unknown). */
async function eventTeams(event: Event, devUserId?: string): Promise<Array<{ team_number: number; nickname: string }>> {
  if (isDevEventId(event.id) && devUserId) return getDevTeams(devUserId);
  if (!event.event_code) return [];
  try {
    // Converted demo numbers go by their main team's name
    return withBBotNames(await getEventTeams(event.event_code), eventBBots(event));
  } catch {
    return [];
  }
}

/**
 * An event's pit map, with each team's pit found on it automatically (from the numbers printed on
 * the map, the first time it's opened) and turned green once the team's been pit scouted, live as
 * scouts submit. Tapping a team's pit picks it (`onPickTeam`), unless it's assigned to someone
 * else; `selectedTeam` gets a marker. Hovering a pit shows a popup beside it (its team, and who
 * scouted it or is assigned it, with any `renderActions` buttons); a tap on a touch screen keeps
 * it up until somewhere else is tapped.
 */
export function PitMap({
  event,
  userId,
  devUserId,
  selectedTeam,
  onPickTeam,
  scoutNames,
  renderActions,
  claimsSelected,
  highlightTeam,
}: {
  event: Event;
  /** The signed-in user: teams assigned to anyone else can't be picked. */
  userId?: string;
  devUserId?: string;
  selectedTeam?: number | null;
  onPickTeam?: (team: number) => void;
  /** Scouts' names by id, to say who a team is assigned to (otherwise just "another scout"). */
  scoutNames?: Map<string, string>;
  /** Buttons for a team, shown in its popup. */
  renderActions?: (team: number) => ReactNode;
  /**
   * `selectedTeam` is the signed-in scout's claim: shown as theirs at once (and any other claim of
   * theirs gone), without waiting for the server.
   */
  claimsSelected?: boolean;
  /**
   * With `renderActions` (the manager's map): a team being worked on outside the map (its dialog
   * open), highlighted like the team whose popup is up.
   */
  highlightTeam?: number | null;
}) {
  const imageUrl = event.scouting_map_url;
  const eventId = event.id;
  const eventCode = event.event_code;
  // A layout found on another map, or an older way, is found again
  const saved =
    event.pit_map_layout?.imageUrl === imageUrl && (event.pit_map_layout.version ?? 1) >= PIT_MAP_DETECT_VERSION ? event.pit_map_layout : null;
  const [found, setFound] = useState<{ for: string; layout: PitMapLayout | null; failed: boolean } | null>(null);
  const layout = saved ?? (imageUrl ? foundLayouts.get(imageUrl) : undefined) ?? (found?.for === imageUrl ? found.layout : null);
  const failed = found?.for === imageUrl && found.failed;
  const [scouted, setScouted] = useState<Set<number>>(new Set());
  // Who pit scouted each team (more than one, if it was scouted more than once)
  const [scoutedBy, setScoutedBy] = useState<Map<number, string[]>>(new Map());
  // The pit under the pointer (or focused), whose popup shows beside it, and the one tapped on a
  // touch screen, whose popup stays until somewhere else is tapped
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  // Who each team's open pit scouting assignment is for (assignments go once they're done)
  const [assignmentRows, setAssignmentRows] = useState<Map<number, { scouterId: string | null; updatedAt: string }>>(new Map());
  // When each team was last pit scouted, to tell a rescout (assigned after it) from a done assignment
  const [lastScoutedAt, setLastScoutedAt] = useState<Map<number, string>>(new Map());
  // Teams scouts have picked to pit scout right now (claims lapse unless renewed, so the time's
  // kept to tell which still hold)
  const [claims, setClaims] = useState<PitClaim[]>([]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  // The event's teams (and their names), to name them and say which couldn't be found on the map
  const [teams, setTeams] = useState<{ for: string; list: number[]; names: Map<number, string> } | null>(null);
  const bbotTeams = event.convert_bbots ? JSON.stringify(event.bbot_teams ?? {}) : "";
  // The event's teams as it is now, read from inside the effects below
  const loadEventTeams = useEffectEvent(() => eventTeams(event, devUserId));

  useEffect(() => {
    let cancelled = false;
    loadEventTeams().then((list) => {
      if (!cancelled) {
        setTeams({ for: eventId, list: list.map((team) => team.team_number), names: new Map(list.map((team) => [team.team_number, team.nickname])) });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [eventId, eventCode, bbotTeams, devUserId]);

  // A pinned popup goes when anywhere outside it is tapped (another pit pins its own instead)
  useEffect(() => {
    if (pinned === null) return;
    const away = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (popupRef.current?.contains(target as Node) || target?.closest?.("[data-pit]")) return;
      setPinned(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [pinned]);

  // A hovered (not selected) popup is only there while the pointer's on its team
  const hoverOn = (team: number) => setHovered(team);
  const hoverOff = () => setHovered(null);

  // Find the teams' pits on a map that hasn't been read yet (then save them for everyone)
  useEffect(() => {
    if (!imageUrl || layout || failed) return;
    let cancelled = false;
    loadEventTeams()
      .then((list) => detectPitMapLayout(imageUrl, list.map((team) => team.team_number)))
      .then((detected) => {
        foundLayouts.set(imageUrl, detected);
        if (!isDevEventId(eventId)) void savePitMapLayout(eventId, detected);
        if (!cancelled) setFound({ for: imageUrl, layout: detected, failed: false });
      })
      .catch((error) => {
        console.error("Couldn't find the teams on the pit map:", error);
        if (!cancelled) setFound({ for: imageUrl, layout: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [imageUrl, layout, failed, eventId, eventCode, devUserId]);

  // Which teams have been pit scouted, and who's assigned the rest, kept up to date as
  // submissions and assignments change
  useEffect(() => {
    let cancelled = false;
    const loadScouted = () =>
      getPitScoutingByEvent(eventId, devUserId)
        .then((submissions) => {
          if (cancelled) return;
          setScouted(new Set(submissions.map((submission) => submission.team_num)));
          const latest = new Map<number, string>();
          for (const submission of submissions) {
            const at = submission.updated_at ?? submission.created_at;
            if (at && (!latest.has(submission.team_num) || at > latest.get(submission.team_num)!)) latest.set(submission.team_num, at);
          }
          setLastScoutedAt(latest);
          const names = new Map<number, string[]>();
          for (const submission of submissions) {
            const name = submission.scouter_name?.trim() || "Unknown scout";
            const list = names.get(submission.team_num) ?? [];
            if (!list.includes(name)) list.push(name);
            names.set(submission.team_num, list);
          }
          setScoutedBy(names);
        })
        .catch((error) => console.error("Error loading pit scouting progress:", error));
    const loadAssignments = () =>
      (isDevEventId(eventId) && devUserId ? Promise.resolve(getDevPitAssignments(devUserId, eventId)) : getPitAssignmentsForEvent(eventId)).then(
        (assignments) => {
          if (!cancelled) {
            setAssignmentRows(
              new Map(assignments.map((assignment) => [assignment.team_number, { scouterId: assignment.scouter_id, updatedAt: assignment.updated_at }]))
            );
          }
        }
      );
    const loadClaims = () =>
      getPitClaims(eventId).then((list) => {
        if (cancelled) return;
        setClaims(list);
        setNow(Date.now());
      });
    void loadScouted();
    void loadAssignments();
    if (!isDevEventId(eventId)) void loadClaims();
    if (isDevEventId(eventId)) {
      return () => {
        cancelled = true;
      };
    }
    const channel = supabase
      .channel(`pit-map-${eventId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "pit_scouting_submissions", filter: `event_id=eq.${eventId}` }, () => void loadScouted())
      .on("postgres_changes", { event: "*", schema: "public", table: "pit_scouting_assignments", filter: `event_id=eq.${eventId}` }, () => void loadAssignments())
      // A claim change is applied straight from the message (no reload), so a switch shows at once
      .on("postgres_changes", { event: "*", schema: "public", table: "pit_scouting_claims", filter: `event_id=eq.${eventId}` }, (payload) => {
        if (cancelled) return;
        if (payload.eventType === "DELETE") {
          // Deletes come through for every event (filters don't apply to them): only this one's
          const old = payload.old as Partial<PitClaim> & { event_id?: string };
          if (old.event_id !== undefined && old.event_id !== eventId) return;
          const gone = old.team_number;
          if (gone === undefined) return void loadClaims();
          setClaims((current) => current.filter((claim) => claim.team_number !== gone));
          return;
        }
        const changed = payload.new as PitClaim;
        setClaims((current) => [...current.filter((claim) => claim.team_number !== changed.team_number), changed]);
        setNow(Date.now());
      })
      .subscribe();
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [eventId, devUserId]);

  if (!imageUrl || imageFailed === imageUrl) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-lg border-2 border-dashed border-border bg-muted">
        <p className="text-muted-foreground">{imageUrl ? "Failed to load map" : "No map available"}</p>
      </div>
    );
  }

  // Who each team's open assignment is for: one made before the team's latest pit scouting is done
  // with (only one made after it, a rescout, still stands)
  const assignedTo = new Map<number, string>();
  for (const [team, row] of assignmentRows) {
    const scoutedAt = lastScoutedAt.get(team);
    if (row.scouterId && (!scoutedAt || row.updatedAt > scoutedAt)) assignedTo.set(team, row.scouterId);
  }
  const pits = Object.entries(layout?.boxes ?? {}).map(([team, box]) => ({ team: Number(team), box }));
  // Who's pit scouting each team right now (a live claim)
  const claimedBy = new Map(
    claims
      .filter((claim) => isLiveClaim(claim, now) && !(claimsSelected && userId && claim.user_id === userId))
      .map((claim) => [claim.team_number, claim])
  );
  if (claimsSelected && userId && selectedTeam && !scouted.has(selectedTeam) && !claimedBy.has(selectedTeam)) {
    claimedBy.set(selectedTeam, { team_number: selectedTeam, user_id: userId, scouter_name: null, claimed_at: new Date(now).toISOString() });
  }
  const done = pits.filter((pit) => scouted.has(pit.team)).length;
  // Being worked on: assigned (a first scouting or a rescout) or picked by a scout, and not done
  const assigned = pits.filter((pit) => !!assignedTo.get(pit.team) || (!scouted.has(pit.team) && claimedBy.has(pit.team))).length;
  const missing = layout && teams?.for === eventId ? teams.list.filter((team) => !layout.boxes[String(team)]).sort((a, b) => a - b) : [];

  return (
    <div className="space-y-2">
      {/* The map (its popups can reach past its edges) */}
      <div className="relative">
      <div className="relative overflow-hidden rounded-lg border-2 border-border bg-white">
        <img
          src={imageUrl}
          alt="Pit map"
          className="block h-auto w-full"
          onError={() => setImageFailed(imageUrl)}
        />
        {/* Each pit drawn over the map as it is on it (at its angle, for slanted ones), in a
            1000×1000 space stretched over the image */}
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          {pits.map(({ team, box }) => {
            const isScouted = scouted.has(team);
            const assignee = assignedTo.get(team);
            const claim = claimedBy.get(team);
            // Assigned to, or being scouted by, someone else: theirs, so it can't be picked here
            const othersTeam = (!!assignee && assignee !== userId) || (!!claim && claim.user_id !== userId);
            const pickable = !!onPickTeam && !othersTeam;
            // Assigned to a scout, or picked by one, but not done yet
            // An open assignment (on a scouted team, that's a rescout) or a scout's pick, not yet done
            const isAssigned = !!assignee || (!isScouted && !!claim);
            const status = isScouted ? "pit scouted" : othersTeam ? "assigned to another scout" : isAssigned ? "assigned to you" : null;
            const corners = box.corners ?? [[0, 0], [1, 0], [1, 1], [0, 1]];
            const points = corners.map(([cx, cy]) => `${(box.x + cx * box.w) * 1000},${(box.y + cy * box.h) * 1000}`).join(" ");
            const pick = () => pickable && onPickTeam?.(team);
            return (
              <polygon
                key={team}
                points={points}
                role="button"
                tabIndex={pickable || renderActions ? 0 : -1}
                aria-disabled={!pickable}
                aria-label={`Team ${team}${status ? `, ${status}` : ""}`}
                data-pit={team}
                onClick={() => {
                  pick();
                  // On the manager's map a click selects the team too, keeping its popup up
                  if (renderActions) setPinned(team);
                }}
                onPointerEnter={(e) => e.pointerType === "mouse" && hoverOn(team)}
                onPointerLeave={(e) => e.pointerType === "mouse" && hoverOff()}
                // A tap on a touch screen keeps its popup up
                onPointerUp={(e) => e.pointerType !== "mouse" && setPinned(team)}
                onFocus={() => hoverOn(team)}
                onBlur={hoverOff}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    pick();
                  }
                }}
                vectorEffect="non-scaling-stroke"
                // Yellow while assigned (a rescout too), green once scouted, nothing while it's free to
                // take; a hand
                // over any that can be picked
                className={`outline-none transition-colors ${
                  isAssigned ? "fill-yellow-400/45" : isScouted ? "fill-green-500/45" : "fill-transparent"
                } focus-visible:stroke-primary [stroke-width:2] stroke-transparent ${
                  pickable ? "cursor-pointer" : "cursor-default"
                }`}
              >
              </polygon>
            );
          })}
          {/* On the manager's map, a dark green outline: solid over the team under the mouse,
              pulsing over the one actually selected (clicked or tapped, or one of its dialogs open) */}
          {(() => {
            if (!renderActions) return null;
            const selected = highlightTeam ?? pinned;
            const outline = (team: number | null, pulsing: boolean) => {
              const pit = pits.find((each) => each.team === team);
              if (!pit) return null;
              const { box } = pit;
              const corners = box.corners ?? [[0, 0], [1, 0], [1, 1], [0, 1]];
              return (
                <polygon
                  key={`${pulsing ? "selected" : "hovered"}-${pit.team}`}
                  points={corners.map(([cx, cy]) => `${(box.x + cx * box.w) * 1000},${(box.y + cy * box.h) * 1000}`).join(" ")}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  className={`pointer-events-none fill-green-800/25 stroke-green-800 [stroke-width:1.75] ${pulsing ? "pit-select-pulse" : ""}`}
                  aria-hidden
                />
              );
            };
            return (
              <>
                {hovered !== selected && outline(hovered, false)}
                {outline(selected, true)}
              </>
            );
          })()}
        </svg>
        {/* A red location marker over the team being scouted (the opened assignment's, or the one
            picked), popping in each time it lands on a team */}
        {(() => {
          const pit = pits.find((each) => each.team === selectedTeam);
          if (!pit) return null;
          const { box } = pit;
          return (
            <div
              key={pit.team}
              className="pointer-events-none absolute z-10"
              // Its tip on the middle of the pit's top edge
              style={{
                left: `${(box.x + box.w / 2) * 100}%`,
                top: `${box.y * 100}%`,
                width: `${Math.max(box.w * 38, 2.5)}%`,
                transform: "translate(-50%, -100%)",
              }}
              aria-hidden
            >
              <svg viewBox="0 0 24 32" className="pit-marker-pop block w-full drop-shadow-md" overflow="visible">
                <path
                  d="M12 31 C12 31 2 18.5 2 11.5 A10 10 0 0 1 22 11.5 C22 18.5 12 31 12 31 Z"
                  fill="#ef4444"
                  stroke="white"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="11.5" r="4" fill="white" />
              </svg>
            </div>
          );
        })()}
      </div>
        {/* Beside the pit under the pointer (or tapped): its team, and who pit scouted it or is
            assigned it, with any buttons for it (on its right, or its left near the map's right edge) */}
        {(() => {
          const pit = pits.find((each) => each.team === (pinned ?? hovered));
          if (!pit) return null;
          const { box } = pit;
          const onLeft = box.x + box.w > 0.62;
          const names = scoutedBy.get(pit.team);
          const assignee = assignedTo.get(pit.team);
          // By name where names are known (the manager's map), even for the one looking
          const assigneeText = !assignee
            ? null
            : scoutNames?.get(assignee) ?? (assignee === userId ? "you" : "another scout");
          const teamName = teams?.for === eventId ? teams.names.get(pit.team) : undefined;
          const claim = claimedBy.get(pit.team);
          const claimName = claim ? claim.scouter_name?.trim() || scoutNames?.get(claim.user_id) : undefined;
          const claimText = !claim ? null : scoutNames && claimName ? claimName : claim.user_id === userId ? "you" : claimName || "another scout";
          // Its buttons, and the popup taking the pointer, only once the team's selected (clicked or
          // tapped): a popup that's only hovered goes as soon as the pointer leaves the team
          const isSelected = pinned === pit.team;
          const actions = isSelected ? renderActions?.(pit.team) : null;
          return (
            <div
              ref={popupRef}
              // Only in the way of the pits under it when it has buttons to reach
              className={`absolute z-20 w-max min-w-[9rem] max-w-[min(18rem,60%)] rounded-md border border-border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-lg ${
                actions ? "" : "pointer-events-none"
              }`}
              style={{
                top: `${(box.y + box.h / 2) * 100}%`,
                ...(onLeft ? { right: `calc(${(1 - box.x) * 100}% + 6px)` } : { left: `calc(${(box.x + box.w) * 100}% + 6px)` }),
                transform: "translateY(-50%)",
              }}
              role={actions ? "dialog" : "tooltip"}
              aria-label={`Team ${pit.team}`}
            >
              <p className="font-semibold">Team {pit.team}</p>
              {teamName && <p className="text-muted-foreground">{teamName}</p>}
              <div className="mt-1 space-y-0.5">
                {names ? (
                  <p className="text-green-600 dark:text-green-400">Pit scouted by {names.join(", ")}</p>
                ) : (
                  <p className="text-muted-foreground">Not pit scouted yet</p>
                )}
                {assigneeText && (
                  <p className="text-yellow-600 dark:text-yellow-400">
                    {names ? "Rescout assigned to" : "Assigned to"} {assigneeText}
                  </p>
                )}
                {claimText && !names && <p className="text-yellow-600 dark:text-yellow-400">Being pit scouted by {claimText}</p>}
              </div>
              {actions && <div className="mt-2 flex flex-wrap gap-1.5">{actions}</div>}
              {renderActions && !isSelected && <p className="mt-1.5 text-[0.7rem] italic text-muted-foreground">Click to select</p>}
            </div>
          );
        })()}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {layout ? (
          pits.length > 0 ? (
            <>
              <span className="inline-block h-3 w-3 rounded-sm bg-green-500/60" aria-hidden />
              {done}/{pits.length} teams pit scouted
              {assigned > 0 && (
                <>
                  <span className="ml-1 inline-block h-3 w-3 rounded-sm bg-yellow-400/60" aria-hidden />
                  {assigned} assigned
                </>
              )}
              {missing.length > 0 && (
                <span className="text-amber-500">
                  · Not found on the map: {missing.join(", ")}
                </span>
              )}
            </>
          ) : (
            "No team numbers were found on this map."
          )
        ) : failed ? (
          "Couldn't find the teams on this map."
        ) : (
          <>
            <Loader2 className="h-3 w-3 animate-spin" />
            Finding the teams on the map…
          </>
        )}
      </p>
    </div>
  );
}
