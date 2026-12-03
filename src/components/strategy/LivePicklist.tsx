import { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  useSensor,
  useSensors,
  PointerSensor,
  TouchSensor,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, arrayMove, rectSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, Equal, Clapperboard, Loader2, MessageCircle, MessageSquareText, Send, Square, Undo2, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PicklistCardContent } from "@/components/strategy/PicklistCardContent";
import { LiveTeamNoteEditor } from "@/components/strategy/LiveTeamNote";
import { TagFilter, TeamTagEditor, TeamTags } from "@/components/strategy/TeamTag";
import { StatFilterButton } from "@/components/strategy/StatFilter";
import { matchesStatFilter, useTeamStats, type StatFilterValue } from "@/lib/statFilter";
import { TeamInfoDialog } from "@/components/TeamInfoDialog";
import { MatchVideoDialog } from "@/components/MatchVideoDialog";
import { EvidencePicker } from "@/components/strategy/EvidencePicker";
import {
  loadEventData,
  recentRobotProblems,
  RECENT_MATCH_COUNT,
  type QualScheduleMatch,
  type TeamDashboard,
  type TeamNote,
} from "@/lib/strategyData";
import { formatVideoTime } from "@/lib/youtube";
import { getEventPicklists, getProfileNames } from "@/lib/picklists";
import { getEventTeamNotes, type UserTeamNote } from "@/lib/picklistNotes";
import {
  getPendingSuggestions,
  publishLivePicklist,
  resolveSuggestion,
  suggestMove,
  suggestionEvidence,
  countPendingSuggestions,
  SUGGESTION_LIMIT,
  SUGGESTION_REASON_MAX,
  type LivePicklistEntry,
  type LivePicklistRow,
  type LivePicklistTag,
  distinctTags,
  entryTags,
  pitTags,
  sameTag,
  syncPitTags,
  type LivePicklistSuggestion,
  type SuggestionDirection,
  type SuggestionEvidence,
} from "@/lib/livePicklists";
import { unlockAchievement } from "@/lib/achievements";
import { getDevPicklist, isDevEventId } from "@/lib/devMode";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import type { TBATeamSimple } from "@/lib/blueAlliance";
import type { Event } from "@/types";

/** One person's picklist at the event. */
interface SourcePicklist {
  userId: string;
  picked: number[];
  doNotPick: number[];
}

/** What the host has done so far, kept in this browser so a reload mid-meeting doesn't lose it. */
interface SavedLiveState {
  selectedIds: string[];
  compiledIds: string[] | null;
  /** The host's hand-arranged list, and the compiled picklists it was arranged from. */
  manual: { entries: LivePicklistEntry[]; signature: string } | null;
  /** The host's tags, by team number. (Saved before teams could have several: one tag each.) */
  tags?: Record<number, LivePicklistTag[] | LivePicklistTag>;
  /** The host's live picklist notes, by team number. */
  notes?: Record<number, string>;
  /** Teams the host moved into (true) or out of (false) DNP Teams, by team number. */
  dnpOverrides?: Record<number, boolean>;
  /** The pit scouting tags last added to each team, by team number (see syncPitTags). */
  pitTags?: Record<number, string[]>;
  /**
   * The robot problem comments (scouting submission ids) the host marked resolved, by team
   * number. (Saved before comments could be resolved one at a time: a match number, ignored.)
   */
  resolvedProblems?: Record<number, string[] | number>;
}

type RankLabel = { label: string; tied: boolean };

interface LiveMenuItem {
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}

/** Columns at each window width: the Event page's grid (Tailwind's sm, md and lg), then 6 from xl up. */
const columnsForWidth = (width: number) =>
  width >= 1280 ? 6 : width >= 1024 ? 5 : width >= 768 ? 4 : width >= 640 ? 3 : 2;

const storageKey = (eventId: string) => `live_picklist:${eventId}`;

function loadSavedState(eventId: string): SavedLiveState | null {
  try {
    const raw = localStorage.getItem(storageKey(eventId));
    return raw ? (JSON.parse(raw) as SavedLiveState) : null;
  } catch {
    return null;
  }
}

/**
 * Each team's place in one person's picklist. Teams they left in Available Teams share the
 * places right after their picklist, and their Do Not Pick teams share the last places.
 */
function personalRanks(source: SourcePicklist, roster: number[]): Map<number, number> {
  const inRoster = new Set(roster);
  const picked = source.picked.filter((team) => inRoster.has(team));
  const pickedSet = new Set(picked);
  const doNotPick = source.doNotPick.filter((team) => inRoster.has(team) && !pickedSet.has(team));
  const doNotPickSet = new Set(doNotPick);
  const unranked = roster.filter((team) => !pickedSet.has(team) && !doNotPickSet.has(team));
  const sharedPlace = (first: number, count: number) => first + (count - 1) / 2;

  const ranks = new Map<number, number>();
  picked.forEach((team, index) => ranks.set(team, index + 1));
  unranked.forEach((team) => ranks.set(team, sharedPlace(picked.length + 1, unranked.length)));
  doNotPick.forEach((team) =>
    ranks.set(team, sharedPlace(picked.length + unranked.length + 1, doNotPick.length))
  );
  return ranks;
}

const byNumber = (roster: number[]): LivePicklistEntry[] =>
  roster.map((teamNumber) => ({ teamNumber, averageRank: null, moved: false }));

function compile(sources: SourcePicklist[], roster: number[]): LivePicklistEntry[] {
  if (sources.length === 0) return byNumber(roster);
  const ranks = sources.map((source) => personalRanks(source, roster));
  return roster
    .map((teamNumber) => ({
      teamNumber,
      averageRank: ranks.reduce((sum, rank) => sum + rank.get(teamNumber)!, 0) / ranks.length,
      moved: false,
    }))
    .sort((a, b) => a.averageRank - b.averageRank || a.teamNumber - b.teamNumber);
}

const isTie = (a: LivePicklistEntry, b: LivePicklistEntry) =>
  !a.moved &&
  !b.moved &&
  a.averageRank != null &&
  b.averageRank != null &&
  Math.abs(a.averageRank - b.averageRank) < 1e-9;

/** `entries` with a team moved to where another is, out of any tie it was in; null if it can't move. */
function movedEntries(entries: LivePicklistEntry[], teamNumber: number, overTeamNumber: number): LivePicklistEntry[] | null {
  const from = entries.findIndex((entry) => entry.teamNumber === teamNumber);
  const to = entries.findIndex((entry) => entry.teamNumber === overTeamNumber);
  if (from < 0 || to < 0 || from === to) return null;
  // Moved by hand, so it no longer ties on its average either
  return arrayMove(entries, from, to).map((entry, index) => (index === to ? { ...entry, moved: true, tieGroup: undefined } : entry));
}

/** `entries` with two teams tied, joining any tie either is already in. They should be next to each other. */
function tiedEntries(entries: LivePicklistEntry[], teamNumber: number, otherTeamNumber: number): LivePicklistEntry[] {
  const self = entries.find((entry) => entry.teamNumber === teamNumber);
  const other = entries.find((entry) => entry.teamNumber === otherTeamNumber);
  if (!self || !other) return entries;
  const id = other.tieGroup ?? self.tieGroup ?? Math.max(0, ...entries.map((entry) => entry.tieGroup ?? 0)) + 1;
  const merging = [self.tieGroup, other.tieGroup].filter((group): group is number => group != null);
  return entries.map((entry) =>
    entry.teamNumber === teamNumber ||
    entry.teamNumber === otherTeamNumber ||
    (entry.tieGroup != null && merging.includes(entry.tieGroup))
      ? { ...entry, tieGroup: id }
      : entry
  );
}

/** Two teams next to each other share a place: the same average, or tied by the host. */
const tiedWith = (a: LivePicklistEntry, b: LivePicklistEntry) =>
  (a.tieGroup != null && a.tieGroup === b.tieGroup) || isTie(a, b);

/** Place labels, with tied teams side by side sharing one place (both "3", marked `tied`). */
function rankLabels(entries: LivePicklistEntry[]): RankLabel[] {
  const labels: RankLabel[] = [];
  let start = 0;
  while (start < entries.length) {
    let end = start;
    while (end + 1 < entries.length && tiedWith(entries[end], entries[end + 1])) end++;
    for (let index = start; index <= end; index++) {
      labels.push({ label: `${start + 1}`, tied: end > start });
    }
    start = end + 1;
  }
  return labels;
}

const isDnpMove = (direction: SuggestionDirection) => direction === "to_dnp" || direction === "from_dnp";

/** "move 254 up 3 spots", "move 254 up" when no number was given, "move 254 to DNP Teams" or "tie 254 with 1678". */
const describeMove = (
  suggestion: Pick<LivePicklistSuggestion, "team_number" | "direction" | "spots"> & { tie_team_number?: number | null }
) => {
  if (suggestion.direction === "tie") return `tie ${suggestion.team_number} with ${suggestion.tie_team_number}`;
  if (suggestion.direction === "to_dnp") return `move ${suggestion.team_number} to DNP Teams`;
  if (suggestion.direction === "from_dnp") return `move ${suggestion.team_number} out of DNP Teams`;
  return `move ${suggestion.team_number} ${suggestion.direction}${
    suggestion.spots ? ` ${suggestion.spots} spot${suggestion.spots === 1 ? "" : "s"}` : ""
  }`;
};

/** Marks a move into DNP Teams. */
function DnpMark({ className = "" }: { className?: string }) {
  return <span className={`shrink-0 font-bold ${className}`}>DNP</span>;
}

/** The optional "why" box on both suggestion forms. */
function ReasonField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Why? (optional)</Label>
      <Textarea
        id={id}
        placeholder="Tell the host why they should make this change"
        maxLength={SUGGESTION_REASON_MAX}
        value={value}
        onChange={(changeEvent) => onChange(changeEvent.target.value)}
        className="max-h-40"
      />
    </div>
  );
}

function SuggestionIcon({ direction }: { direction: SuggestionDirection }) {
  if (direction === "up") return <ArrowUp className="h-4 w-4 shrink-0 text-emerald-600" />;
  if (direction === "down") return <ArrowDown className="h-4 w-4 shrink-0 text-red-600" />;
  if (direction === "to_dnp") return <DnpMark className="text-[10px] leading-4 text-red-600" />;
  if (direction === "tie") return <Equal className="h-4 w-4 shrink-0 text-amber-500" />;
  return <Undo2 className="h-4 w-4 shrink-0 text-emerald-600" />;
}

/** For the host: moves a team into or out of DNP Teams, with how many people DNP'd it. */
function DnpButton({
  dnp,
  listedCount,
  moved,
  onChange,
}: {
  dnp: boolean;
  /** How many people have it on their Do Not Pick list. */
  listedCount: number;
  /** The host moved it, so it's not where everyone's lists put it. */
  moved: boolean;
  onChange: (dnp: boolean) => void;
}) {
  // Only said for teams taken out of DNP Teams, not ones put in it
  const showMoved = moved && !dnp;
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        className="gap-1.5 border-foreground/40 dark:border-foreground/40"
        onClick={() => onChange(!dnp)}
      >
        {dnp ? <Undo2 className="h-3.5 w-3.5" /> : <DnpMark className="text-sm" />}
        {dnp ? "Move out of DNP" : ""}
      </Button>
      {(listedCount > 0 || showMoved) && (
        <p className="text-right text-[11px] text-muted-foreground">
          {listedCount > 0 && `On ${listedCount} DNP list${listedCount === 1 ? "" : "s"}`}
          {listedCount > 0 && showMoved && " · "}
          {showMoved && (listedCount > 0 ? "moved by you" : "Moved by you")}
        </p>
      )}
    </div>
  );
}

function LiveStatus() {
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
      </span>
      Live
    </span>
  );
}

/** Switches the list between the main picklist and the teams on anyone's Do Not Pick list. */
function DnpToggle({ checked, onChange, count }: { checked: boolean; onChange: (checked: boolean) => void; count: number }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm font-medium">
      <Switch checked={checked} onCheckedChange={onChange} />
      DNP
      <span className="text-xs text-muted-foreground tabular-nums">({count})</span>
    </label>
  );
}

const SUGGESTION_COUNT_CLASS =
  "flex shrink-0 items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary";

/** One waiting suggestion for the host, with its reason (if given) behind a button. */
/** "Quals 12, 1:05–1:28". */
const evidenceLabel = (evidence: SuggestionEvidence) =>
  `Quals ${evidence.matchNumber}, ${formatVideoTime(evidence.start)}–${formatVideoTime(evidence.end)}`;

function SuggestionRow({
  suggestion,
  author,
  place,
  revealActions,
  onResolve,
  onWatchEvidence,
}: {
  suggestion: LivePicklistSuggestion;
  author: string;
  /** Where the team is now, e.g. "Now #4". */
  place: string | null;
  /** Apply and dismiss only show while the row is hovered or focused (always on touch screens). */
  revealActions?: boolean;
  onResolve: (accept: boolean) => void;
  /** Plays the suggestion's evidence clip. */
  onWatchEvidence: (evidence: SuggestionEvidence) => void;
}) {
  const evidence = suggestionEvidence(suggestion);
  const [reasonOpen, setReasonOpen] = useState(false);
  const actionsClass = revealActions
    ? "flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
    : "flex shrink-0 items-center";

  return (
    <li className="group px-3 py-2 hover:bg-accent/40">
      <div className="flex items-center gap-2">
        <SuggestionIcon direction={suggestion.direction} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="wrap-anywhere">
            <span className="font-medium">{author}</span>: {describeMove(suggestion)}
          </p>
          {place && <p className="text-xs text-muted-foreground">{place}</p>}
          {evidence && <p className="text-xs text-muted-foreground">Evidence: {evidenceLabel(evidence)}</p>}
        </div>
        {evidence && (
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0 text-muted-foreground"
            aria-label="Watch the evidence"
            title={`Watch the evidence (${evidenceLabel(evidence)})`}
            onClick={() => onWatchEvidence(evidence)}
          >
            <Clapperboard className="h-4 w-4" />
          </Button>
        )}
        {suggestion.reason && (
          <Button
            size="icon"
            variant={reasonOpen ? "secondary" : "ghost"}
            className="h-8 w-8 shrink-0 text-muted-foreground"
            aria-label={reasonOpen ? "Hide reason" : "Show reason"}
            aria-expanded={reasonOpen}
            title={reasonOpen ? "Hide reason" : "Why?"}
            onClick={() => setReasonOpen(!reasonOpen)}
          >
            <MessageSquareText className="h-4 w-4" />
          </Button>
        )}
        <div className={actionsClass}>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0 text-emerald-600"
            aria-label="Apply suggestion"
            title={suggestion.spots || isDnpMove(suggestion.direction) || suggestion.direction === "tie" ? "Apply" : "Apply (moves it one spot)"}
            onClick={() => onResolve(true)}
          >
            <Check className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0 text-muted-foreground"
            aria-label="Dismiss suggestion"
            title="Dismiss"
            onClick={() => onResolve(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {suggestion.reason && reasonOpen && (
        <p className="mt-1.5 ml-6 whitespace-pre-wrap rounded-md bg-muted px-2 py-1.5 text-sm wrap-anywhere">
          {suggestion.reason}
        </p>
      )}
    </li>
  );
}

const formatNoteDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/**
 * A small button in a team card's corner that opens a panel beside the card: on hover with a
 * mouse (staying open while the pointer is over the panel, so it can be scrolled), or on tap.
 */
function CardCornerHover({
  label,
  buttonClassName,
  button,
  children,
}: {
  /** What the button opens, for screen readers. */
  label: string;
  /** Positions and styles the button. */
  buttonClassName: string;
  button: React.ReactNode;
  /** The panel; given a way to close it (e.g. after an action in it). */
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // A short delay before closing, so the pointer can cross from the button to the panel
  const show = (pointerEvent: React.PointerEvent) => {
    if (pointerEvent.pointerType !== "mouse") return;
    window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hide = (pointerEvent: React.PointerEvent) => {
    if (pointerEvent.pointerType !== "mouse") return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 150);
  };
  // React events bubble through the portal to the card: keep clicks and drags off it
  const stop = (syntheticEvent: React.SyntheticEvent) => syntheticEvent.stopPropagation();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={buttonClassName}
          aria-label={label}
          onPointerEnter={show}
          onPointerLeave={hide}
          onPointerDown={stop}
          onClick={(clickEvent) => {
            // Opens on tap too; hovering already opened it with a mouse
            clickEvent.preventDefault();
            clickEvent.stopPropagation();
            setOpen(true);
          }}
        >
          {button}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        className="w-72 p-0"
        onOpenAutoFocus={(focusEvent) => focusEvent.preventDefault()}
        onCloseAutoFocus={(focusEvent) => focusEvent.preventDefault()}
        onPointerEnter={show}
        onPointerLeave={hide}
        onClick={stop}
        onPointerDown={stop}
        onTouchStart={stop}
        onContextMenu={stop}
      >
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

/** A corner panel's heading, with how many items it lists. */
function CornerPanelHeading({ icon, title, count }: { icon: React.ReactNode; title: string; count: number }) {
  return (
    <p className="flex items-center gap-2 border-b px-3 py-2 text-sm font-semibold">
      {icon}
      {title}
      <span className="text-xs font-normal text-muted-foreground tabular-nums">({count})</span>
    </p>
  );
}

const CORNER_LIST_CLASS = "max-h-72 space-y-2 overflow-y-auto overscroll-contain p-3";

/** A comment icon in a team card's top right corner, opening everyone's personal notes on the team. */
function PersonalNotesHover({
  teamNumber,
  notes,
  names,
  currentUserId,
}: {
  teamNumber: number;
  /** Newest first. */
  notes: UserTeamNote[];
  names: Map<string, string>;
  /** Whose note is marked "(you)". */
  currentUserId?: string;
}) {
  return (
    <CardCornerHover
      label={`${notes.length} personal note${notes.length === 1 ? "" : "s"} on team ${teamNumber}`}
      buttonClassName="absolute top-1.5 right-1.5 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      button={<MessageSquareText className="h-3.5 w-3.5" />}
    >
      {() => (
        <>
          <CornerPanelHeading
            icon={<MessageSquareText className="h-4 w-4 text-muted-foreground" />}
            title="Personal notes"
            count={notes.length}
          />
          <ul className={CORNER_LIST_CLASS}>
            {notes.map((note) => (
              <li key={note.userId} className="rounded-md bg-muted/50 p-2.5">
                <p className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate font-semibold">
                    {names.get(note.userId) ?? "Unknown"}
                    {note.userId === currentUserId && <span className="font-normal text-muted-foreground"> (you)</span>}
                  </span>
                  {note.updatedAt && <span className="shrink-0 text-muted-foreground">{formatNoteDate(note.updatedAt)}</span>}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm wrap-anywhere">{note.notes}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </CardCornerHover>
  );
}

/**
 * A red "!" in a team card's bottom right corner, opening the robot problems scouts reported in
 * its last few matches. The host can mark each one resolved (or all of them at once); once none
 * are left the "!" goes away, until a scout reports a new one.
 */
function RobotProblemsHover({
  teamNumber,
  problems,
  onResolve,
}: {
  teamNumber: number;
  /** The unresolved ones, in match order. */
  problems: TeamNote[];
  /** Marks these comments (by id) resolved (the host only). */
  onResolve?: (ids: string[]) => void;
}) {
  return (
    <CardCornerHover
      label={`Robot problems for team ${teamNumber} in its last ${RECENT_MATCH_COUNT} matches`}
      buttonClassName="absolute right-1.5 bottom-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] leading-none font-bold text-white transition-transform hover:scale-110"
      button="!"
    >
      {(close) => (
        <>
          <CornerPanelHeading
            icon={<span className="flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] leading-none font-bold text-white">!</span>}
            title={`Robot problems, last ${RECENT_MATCH_COUNT} matches`}
            count={problems.length}
          />
          <ul className={CORNER_LIST_CLASS}>
            {problems.map((note) => (
              <li key={note.id} className="rounded-md bg-muted/50 p-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <p className="flex min-w-0 items-baseline gap-2">
                    <span className="font-semibold">Q{note.matchNumber}</span>
                    {note.scouterName && <span className="min-w-0 truncate text-muted-foreground">{note.scouterName}</span>}
                  </p>
                  {onResolve && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="-my-1 -mr-1 h-6 shrink-0 gap-1 px-1.5 text-xs"
                      title="Mark this comment resolved"
                      onClick={() => onResolve([note.id])}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Resolve
                    </Button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm wrap-anywhere">{note.text}</p>
              </li>
            ))}
          </ul>
          {onResolve && problems.length > 1 && (
            <div className="border-t p-2">
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() => {
                  close();
                  onResolve(problems.map((note) => note.id));
                }}
              >
                <Check className="h-4 w-4" />
                Resolve all
              </Button>
            </div>
          )}
        </>
      )}
    </CardCornerHover>
  );
}

function LiveTeamCard({
  team,
  entry,
  rank,
  editable,
  suggestionCount,
  suggestionPanel,
  onClick,
  onContextMenu,
  faded,
  robotProblems,
  onResolveProblems,
  corner,
}: {
  team: TBATeamSimple;
  entry: LivePicklistEntry;
  rank: RankLabel;
  editable: boolean;
  suggestionCount?: number;
  /** Opens beside the card from its suggestion count (for the host). */
  suggestionPanel?: (teamNumber: number) => React.ReactNode;
  onClick: (team: TBATeamSimple) => void;
  /** Right-click, with where it happened (for the host's menu). */
  onContextMenu?: (teamNumber: number, x: number, y: number) => void;
  /** Left out by the tag filter, so it's nearly see-through. */
  faded?: boolean;
  /** Unresolved robot problems scouts noted in its last few matches; any put a "!" in the card's corner. */
  robotProblems?: TeamNote[];
  /** Marks some of its robot problem comments (by id) resolved (the host only). */
  onResolveProblems?: (teamNumber: number, ids: string[]) => void;
  /** Shown in the card's top right corner (the host's personal notes icon). */
  corner?: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: team.team_number,
    disabled: !editable,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      className={`h-full min-w-0 ${editable ? "touch-none" : ""}`}
    >
      <Card
        onClick={() => onClick(team)}
        onContextMenu={
          onContextMenu &&
          ((menuEvent) => {
            menuEvent.preventDefault();
            onContextMenu(team.team_number, menuEvent.clientX, menuEvent.clientY);
          })
        }
        className={`relative h-full gap-0 py-0 transition-opacity hover:bg-accent/50 ${
          editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
        } ${rank.tied ? "border-l-4 border-l-amber-500" : ""} ${isDragging ? "opacity-50" : faded ? "opacity-20" : ""}`}
        title={rank.tied ? "Tied with the teams next to it" : undefined}
      >
        <PicklistCardContent
          team={team}
          className="min-h-20 flex-1 py-3"
          showRank
          rankLabel={rank.label}
          below={entryTags(entry).length > 0 && <TeamTags tags={entryTags(entry)} />}
          detail={
            <>
              {!!suggestionCount && (suggestionPanel ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className={`${SUGGESTION_COUNT_CLASS} transition-colors hover:bg-primary/25`}
                      title={`${suggestionCount} suggestion${suggestionCount === 1 ? "" : "s"} waiting. Click to see them.`}
                      aria-label={`See ${suggestionCount} suggestion${suggestionCount === 1 ? "" : "s"} for team ${team.team_number}`}
                      onClick={(clickEvent) => clickEvent.stopPropagation()}
                    >
                      <MessageCircle className="h-3 w-3" />
                      {suggestionCount}
                    </button>
                  </PopoverTrigger>
                  {/* Portaled, but React events still bubble to the card: keep clicks and drags off it */}
                  <PopoverContent
                    side="right"
                    align="start"
                    className="w-80 p-0"
                    onClick={(clickEvent) => clickEvent.stopPropagation()}
                    onPointerDown={(pointerEvent) => pointerEvent.stopPropagation()}
                    onTouchStart={(touchEvent) => touchEvent.stopPropagation()}
                    onContextMenu={(menuEvent) => menuEvent.stopPropagation()}
                  >
                    {suggestionPanel(team.team_number)}
                  </PopoverContent>
                </Popover>
              ) : (
                <span
                  className={SUGGESTION_COUNT_CLASS}
                  title={`${suggestionCount} suggestion${suggestionCount === 1 ? "" : "s"} waiting`}
                >
                  <MessageCircle className="h-3 w-3" />
                  {suggestionCount}
                </span>
              ))}
            </>
          }
        />
        {!!robotProblems?.length && (
          <RobotProblemsHover
            teamNumber={team.team_number}
            problems={robotProblems}
            onResolve={onResolveProblems && ((ids) => onResolveProblems(team.team_number, ids))}
          />
        )}
        {corner}
      </Card>
    </div>
  );
}

/**
 * Every team in one list that reads left to right, then on to the next row, with as many
 * columns as fit. Only the host's copy can be dragged.
 */
function LiveGrid({
  entries,
  teamsByNumber,
  editable,
  suggestionCounts,
  suggestionPanel,
  onReorder,
  onTeamClick,
  menuItems,
  tagFilter,
  statMatches,
  teamStats,
  cardCorner,
  onResolveProblems,
  emptyMessage,
}: {
  entries: LivePicklistEntry[];
  teamsByNumber: Map<number, TBATeamSimple>;
  editable: boolean;
  suggestionCounts?: Map<number, number>;
  /** The host's list of a team's suggestions, opened from the count on its card. */
  suggestionPanel?: (teamNumber: number) => React.ReactNode;
  /** Moves a team to where another team is. */
  onReorder?: (teamNumber: number, overTeamNumber: number) => void;
  onTeamClick: (team: TBATeamSimple) => void;
  /** The host's right-click menu for a team. */
  menuItems?: (teamNumber: number) => LiveMenuItem[];
  /** Fades every team that doesn't have all of these tags (when there are any). */
  tagFilter?: LivePicklistTag[];
  /** Whether a team fits the stat filter; teams that don't are faded. */
  statMatches?: (teamNumber: number) => boolean;
  /** Every team's scouting, for the "!" on teams that broke in their last few matches. */
  teamStats?: Map<number, TeamDashboard> | null;
  /** What goes in a team card's top right corner, if anything (the host's personal notes icon). */
  cardCorner?: (teamNumber: number) => React.ReactNode;
  /** Marks some of a team's robot problem comments (by id) resolved (the host only). */
  onResolveProblems?: (teamNumber: number, ids: string[]) => void;
  emptyMessage?: string;
}) {
  const [activeTeamNumber, setActiveTeamNumber] = useState<number | null>(null);
  // The team whose right-click menu is open, and where it opened
  const [menu, setMenu] = useState<{ teamNumber: number; x: number; y: number } | null>(null);
  const [columns, setColumns] = useState(() => columnsForWidth(window.innerWidth));

  // From the window's width, like the Event page's breakpoints, so the scrollbar coming or
  // going as the list reflows can't change the column count.
  useEffect(() => {
    const update = () => setColumns(columnsForWidth(window.innerWidth));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const visible = useMemo(() => entries.filter((entry) => teamsByNumber.has(entry.teamNumber)), [entries, teamsByNumber]);
  const labels = useMemo(() => rankLabels(visible), [visible]);
  const ids = useMemo(() => visible.map((entry) => entry.teamNumber), [visible]);
  const robotProblems = useMemo(() => {
    const problems = new Map<number, TeamNote[]>();
    teamStats?.forEach((team, teamNumber) => {
      const recent = recentRobotProblems(team);
      if (recent.length > 0) problems.set(teamNumber, recent);
    });
    return problems;
  }, [teamStats]);
  // Leaves out the problems the host has marked resolved
  const unresolvedProblems = (entry: LivePicklistEntry) => {
    const problems = robotProblems.get(entry.teamNumber);
    const resolved = entry.resolvedProblemIds;
    return resolved?.length ? problems?.filter((note) => !resolved.includes(note.id)) : problems;
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } })
  );

  const handleDragStart = (dragEvent: DragStartEvent) => setActiveTeamNumber(Number(dragEvent.active.id));

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveTeamNumber(null);
    if (!over || active.id === over.id) return;
    onReorder?.(Number(active.id), Number(over.id));
  };

  const activeTeam = activeTeamNumber != null ? teamsByNumber.get(activeTeamNumber) : undefined;

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        {visible.length === 0 && emptyMessage && (
          <Card className="p-8 text-center">
            <p className="text-muted-foreground">{emptyMessage}</p>
          </Card>
        )}
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {visible.map((entry, index) => (
            <LiveTeamCard
              key={entry.teamNumber}
              team={teamsByNumber.get(entry.teamNumber)!}
              entry={entry}
              rank={labels[index]}
              editable={editable}
              suggestionCount={suggestionCounts?.get(entry.teamNumber)}
              suggestionPanel={suggestionPanel}
              onClick={onTeamClick}
              onContextMenu={menuItems && ((teamNumber, x, y) => setMenu({ teamNumber, x, y }))}
              faded={
                (!!tagFilter?.length && !tagFilter.every((chosen) => entryTags(entry).some((tag) => sameTag(tag, chosen)))) ||
                (!!statMatches && !statMatches(entry.teamNumber))
              }
              robotProblems={unresolvedProblems(entry)}
              onResolveProblems={onResolveProblems}
              corner={cardCorner?.(entry.teamNumber)}
            />
          ))}
        </div>
      </SortableContext>
      {menuItems && (
        <DropdownMenu open={menu != null} onOpenChange={(open) => !open && setMenu(null)}>
          {/* An invisible anchor at the pointer, so the menu opens where they right-clicked */}
          <DropdownMenuTrigger asChild>
            <span aria-hidden className="pointer-events-none fixed h-0 w-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {menu && (
              <>
                <DropdownMenuLabel>Team {menu.teamNumber}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {menuItems(menu.teamNumber).map((item) => (
                  <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={item.onSelect}>
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <DragOverlay dropAnimation={null}>
        {activeTeam ? (
          <Card className="cursor-grabbing gap-0 py-0 shadow-lg">
            <PicklistCardContent team={activeTeam} className="min-h-20 py-3" />
          </Card>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

interface LivePicklistProps {
  event: Event;
  /** Every team at the event. */
  teams: TBATeamSimple[];
  userId: string;
  userName: string | null;
  devMode: boolean;
  /** Whether the shared picklist is live; null until known (and in the sandbox). */
  live: boolean | null;
  onExit: () => void;
  onEnd: () => void;
}

/**
 * The picklist host's live picklist, averaged from the picklists the host picks and updated
 * as people change them. Everything the host does is shared so others can watch and suggest.
 */
export function LivePicklist({ event, teams, userId, userName, devMode, live, onExit, onEnd }: LivePicklistProps) {
  const isSandbox = devMode && isDevEventId(event.id);
  const { toast } = useToast();
  const [saved] = useState(() => loadSavedState(event.id));
  const [remotePicklists, setRemotePicklists] = useState<SourcePicklist[]>([]);
  const [remoteNames, setRemoteNames] = useState<Map<string, string>>(new Map());
  const [suggestions, setSuggestions] = useState<LivePicklistSuggestion[]>([]);
  // Everyone's personal notes on each team, for the comment icon on its card
  const [teamNotes, setTeamNotes] = useState<Map<number, UserTeamNote[]>>(new Map());
  // The evidence clip the host is watching (kept while the player closes, so it doesn't blank)
  const [watchingEvidence, setWatchingEvidence] = useState<SuggestionEvidence | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(saved?.selectedIds ?? []);
  const [compiledIds, setCompiledIds] = useState<string[] | null>(saved?.compiledIds ?? null);
  const [manual, setManual] = useState<SavedLiveState["manual"]>(saved?.manual ?? null);
  const [ending, setEnding] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [showDnp, setShowDnp] = useState(false);
  const [tags, setTags] = useState<Record<number, LivePicklistTag[]>>(() =>
    Object.fromEntries(
      Object.entries(saved?.tags ?? {}).map(([team, value]) => [team, Array.isArray(value) ? value : [value]])
    )
  );
  const existingTags = useMemo(() => distinctTags(Object.values(tags)), [tags]);
  // The tag filter's choices, each dropped once nobody has that tag any more
  const [tagFilter, setTagFilter] = useState<LivePicklistTag[]>([]);
  const activeTagFilter = tagFilter.filter((chosen) => existingTags.some((tag) => sameTag(tag, chosen)));
  const teamStats = useTeamStats(event, isSandbox ? { userId, userName } : null);
  const [statFilter, setStatFilter] = useState<StatFilterValue | null>(null);
  const statMatches =
    statFilter && teamStats ? (teamNumber: number) => matchesStatFilter(teamStats.get(teamNumber), statFilter) : undefined;
  // Pre-made tags from pit scouting (shooter type, robot height), added once the team stats
  // load. Done while rendering rather than in an effect, so the first share already has them.
  const [pitTagged, setPitTagged] = useState<Record<number, string[]>>(() => saved?.pitTags ?? {});
  const [pitTagStats, setPitTagStats] = useState<typeof teamStats>(null);
  if (teamStats && teamStats !== pitTagStats) {
    setPitTagStats(teamStats);
    const made = new Map([...teamStats].map(([teamNumber, team]) => [teamNumber, pitTags(team)]));
    const synced = syncPitTags(tags, pitTagged, made);
    setTags(synced.tags);
    setPitTagged(synced.added);
  }
  const [notes, setNotes] = useState<Record<number, string>>(() => saved?.notes ?? {});
  const [dnpOverrides, setDnpOverrides] = useState<Record<number, boolean>>(() => saved?.dnpOverrides ?? {});
  const [resolvedProblems, setResolvedProblems] = useState<Record<number, string[]>>(() =>
    Object.fromEntries(Object.entries(saved?.resolvedProblems ?? {}).filter((pair): pair is [string, string[]] => Array.isArray(pair[1])))
  );
  // The team whose info popup is open (kept while it closes, so it doesn't blank mid-animation)
  const [infoTeam, setInfoTeam] = useState<number | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  // Chains shares so they land in the order they were made.
  const publishRef = useRef<Promise<unknown>>(Promise.resolve());
  // Set once the host ends the picklist, so a late share can't switch it back on.
  const endedRef = useRef(false);
  // Whether this copy has shared yet (its first share starts the picklist), and whether it
  // has seen the picklist live since (so it can tell when it's ended somewhere else)
  const startedRef = useRef(false);
  const sawLiveRef = useRef(false);

  // The sandbox only has this user's own picklist.
  const sandboxPicklists = useMemo(() => {
    if (!isSandbox) return [];
    const own = getDevPicklist(userId, event.id);
    return own ? [{ userId, picked: own.picked_team_numbers, doNotPick: own.do_not_pick_team_numbers }] : [];
  }, [isSandbox, userId, event.id]);
  const picklists = isSandbox ? sandboxPicklists : remotePicklists;
  const names = useMemo(
    () => (isSandbox ? new Map([[userId, "You"]]) : remoteNames),
    [isSandbox, userId, remoteNames]
  );

  // Everyone's picklists, personal notes and the suggestions waiting, refetched whenever one
  // changes. (The sandbox's event isn't in the database, so it has none of these.)
  useEffect(() => {
    if (isSandbox) return;

    let cancelled = false;
    const loadPicklists = async () => {
      const rows = await getEventPicklists(event.id);
      if (cancelled) return;
      setRemotePicklists(
        rows.map((row) => ({
          userId: row.user_id,
          picked: row.picked_team_numbers,
          doNotPick: row.do_not_pick_team_numbers,
        }))
      );
    };
    const loadSuggestions = async () => {
      const pending = await getPendingSuggestions(event.id);
      if (!cancelled) setSuggestions(pending);
    };
    const loadNotes = async () => {
      const loaded = await getEventTeamNotes(event.id);
      if (!cancelled && loaded) setTeamNotes(loaded);
    };
    void loadPicklists();
    void loadSuggestions();
    void loadNotes();
    const channel = supabase
      .channel(`live-picklist-${event.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "picklist_team_notes", filter: `event_id=eq.${event.id}` },
        () => void loadNotes()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "picklists", filter: `event_id=eq.${event.id}` },
        () => void loadPicklists()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_picklist_suggestions", filter: `event_id=eq.${event.id}` },
        () => void loadSuggestions()
      )
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [event.id, userId, isSandbox]);

  const peopleIds = useMemo(
    () =>
      [
        ...new Set([
          ...picklists.map((picklist) => picklist.userId),
          ...suggestions.map((s) => s.author_id),
          ...[...teamNotes.values()].flatMap((list) => list.map((note) => note.userId)),
        ]),
      ]
        .sort()
        .join(","),
    [picklists, suggestions, teamNotes]
  );
  useEffect(() => {
    if (isSandbox || !peopleIds) return;
    let cancelled = false;
    getProfileNames(peopleIds.split(",")).then((map) => {
      if (!cancelled) setRemoteNames(map);
    });
    return () => {
      cancelled = true;
    };
  }, [peopleIds, isSandbox]);

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey(event.id),
        JSON.stringify({ selectedIds, compiledIds, manual, tags, notes, dnpOverrides, pitTags: pitTagged, resolvedProblems })
      );
    } catch {
      /* private window or full storage: the list just won't survive a reload */
    }
  }, [event.id, selectedIds, compiledIds, manual, tags, notes, dnpOverrides, pitTagged, resolvedProblems]);

  const teamsByNumber = useMemo(() => new Map(teams.map((team) => [team.team_number, team])), [teams]);
  const roster = useMemo(() => teams.map((team) => team.team_number).sort((a, b) => a - b), [teams]);
  // Only people who've actually sorted some teams have a picklist worth averaging.
  const choices = useMemo(
    () =>
      picklists
        .filter((picklist) => picklist.picked.length + picklist.doNotPick.length > 0)
        .sort((a, b) => (names.get(a.userId) ?? "").localeCompare(names.get(b.userId) ?? "")),
    [picklists, names]
  );

  const compiledSources = useMemo(
    () => (compiledIds ? picklists.filter((picklist) => compiledIds.includes(picklist.userId)) : []),
    [picklists, compiledIds]
  );
  const compiledSignature = useMemo(() => JSON.stringify(compiledSources), [compiledSources]);
  const compiledEntries = useMemo(
    () => (compiledIds ? compile(compiledSources, roster) : byNumber(roster)),
    [compiledIds, compiledSources, roster]
  );

  // The host's own arrangement wins until they compile again. Teams that weren't in the
  // roster when it was made go at the end, and ones no longer at the event drop out.
  const entries = useMemo(() => {
    if (!manual) return compiledEntries;
    const kept = manual.entries.filter((entry) => teamsByNumber.has(entry.teamNumber));
    const keptNumbers = new Set(kept.map((entry) => entry.teamNumber));
    return [...kept, ...compiledEntries.filter((entry) => !keptNumbers.has(entry.teamNumber))];
  }, [manual, compiledEntries, teamsByNumber]);
  // Teams on anyone's Do Not Pick list, then the host's own calls, which win. DNP teams are
  // kept out of the main list and shown on their own with the DNP Teams toggle; each list
  // keeps its own order and places.
  const listedDnp = useMemo(() => new Set(picklists.flatMap((picklist) => picklist.doNotPick)), [picklists]);
  const dnpTeams = useMemo(() => {
    const teams = new Set(listedDnp);
    for (const [team, dnp] of Object.entries(dnpOverrides)) {
      if (dnp) teams.add(Number(team));
      else teams.delete(Number(team));
    }
    return teams;
  }, [listedDnp, dnpOverrides]);
  // Moves a team into or out of DNP Teams. Putting it back where everyone's lists have it
  // drops the host's call, so it follows their lists again.
  const setDnp = (teamNumber: number, dnp: boolean) =>
    setDnpOverrides((current) => {
      const next = { ...current };
      if (dnp === listedDnp.has(teamNumber)) delete next[teamNumber];
      else next[teamNumber] = dnp;
      return next;
    });
  // Tags (and resolved robot problems) ride along on the entries shown and shared, but stay out
  // of `entries` itself so a hand-arranged list never saves an old copy of them.
  const visibleEntries = useMemo(
    () =>
      entries
        .filter((entry) => dnpTeams.has(entry.teamNumber) === showDnp)
        .map((entry) => ({
          ...entry,
          ...(tags[entry.teamNumber] ? { tags: tags[entry.teamNumber] } : {}),
          ...(resolvedProblems[entry.teamNumber]?.length ? { resolvedProblemIds: resolvedProblems[entry.teamNumber] } : {}),
        })),
    [entries, dnpTeams, showDnp, tags, resolvedProblems]
  );
  const groupOf = (teamNumber: number) =>
    entries.filter((entry) => dnpTeams.has(entry.teamNumber) === dnpTeams.has(teamNumber));
  // Someone changed a compiled picklist after the host started arranging by hand.
  const updatesWaiting = manual != null && compiledIds != null && manual.signature !== compiledSignature;
  const compiledCount = compiledIds?.length ?? 0;

  // Shares the list for everyone watching, shortly after it settles.
  useEffect(() => {
    if (isSandbox) return;
    const timer = window.setTimeout(() => {
      if (endedRef.current) return;
      const shared = entries.map((entry) => ({
        ...entry,
        dnp: dnpTeams.has(entry.teamNumber),
        ...(tags[entry.teamNumber] ? { tags: tags[entry.teamNumber] } : {}),
        ...(notes[entry.teamNumber] ? { note: notes[entry.teamNumber] } : {}),
        ...(resolvedProblems[entry.teamNumber]?.length ? { resolvedProblemIds: resolvedProblems[entry.teamNumber] } : {}),
      }));
      const start = !startedRef.current;
      startedRef.current = true;
      publishRef.current = publishRef.current.then(() =>
        publishLivePicklist(event.id, userId, shared, compiledCount, start)
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [isSandbox, event.id, userId, entries, dnpTeams, tags, notes, resolvedProblems, compiledCount]);

  // Ended from another tab or device: stop sharing (so this copy can't restart it) and leave.
  useEffect(() => {
    if (live) {
      sawLiveRef.current = true;
    } else if (live === false && sawLiveRef.current && !endedRef.current) {
      endedRef.current = true;
      toast({ title: "The live picklist was ended", description: "It was ended from another window or device." });
      onExit();
    }
  }, [live, toast, onExit]);

  const suggestionCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const suggestion of suggestions) {
      counts.set(suggestion.team_number, (counts.get(suggestion.team_number) ?? 0) + 1);
    }
    return counts;
  }, [suggestions]);

  // Resolves some of a team's robot problem comments (the "!" goes once none are left, and comes
  // back for new ones), with an Undo in case it was a misclick
  const resolveProblems = (teamNumber: number, ids: string[]) => {
    const withIds = (current: Record<number, string[]>, change: (resolved: string[]) => string[]) => {
      const resolved = change(current[teamNumber] ?? []);
      const next = { ...current };
      if (resolved.length > 0) next[teamNumber] = resolved;
      else delete next[teamNumber];
      return next;
    };
    setResolvedProblems((current) => withIds(current, (resolved) => [...new Set([...resolved, ...ids])]));
    toast({
      title: ids.length === 1 ? `Resolved a robot problem for ${teamNumber}` : `Resolved ${teamNumber}'s robot problems`,
      action: (
        <ToastAction
          altText="Undo"
          onClick={() => setResolvedProblems((current) => withIds(current, (resolved) => resolved.filter((id) => !ids.includes(id))))}
        >
          Undo
        </ToastAction>
      ),
    });
  };

  const handleCompile = () => {
    setCompiledIds(selectedIds.filter((id) => choices.some((choice) => choice.userId === id)));
    setManual(null);
  };

  const toggleSelected = (id: string, checked: boolean) =>
    setSelectedIds((current) => (checked ? [...current, id] : current.filter((item) => item !== id)));

  // Moves a team to where another one is. Both are in the same list (main or DNP), so the
  // teams in the other list keep their places.
  const reorder = (teamNumber: number, overTeamNumber: number) => {
    const next = movedEntries(entries, teamNumber, overTeamNumber);
    if (next) setManual({ entries: next, signature: manual?.signature ?? compiledSignature });
  };

  // Ties a team with the one above or below it in its list (main or DNP).
  const tieWith = (teamNumber: number, neighbor: LivePicklistEntry) =>
    setManual({ entries: tiedEntries(entries, teamNumber, neighbor.teamNumber), signature: manual?.signature ?? compiledSignature });

  // A tie suggestion: moves the team next to the other one (unless it already is), then ties
  // them. Only teams in the same list (main or DNP) can tie.
  const tieSuggested = (teamNumber: number, otherTeamNumber: number) => {
    if (dnpTeams.has(teamNumber) !== dnpTeams.has(otherTeamNumber)) {
      toast({ title: "Can't tie those teams", description: "One is in DNP Teams and the other isn't.", variant: "destructive" });
      return;
    }
    const group = groupOf(teamNumber);
    const gap = Math.abs(
      group.findIndex((entry) => entry.teamNumber === teamNumber) - group.findIndex((entry) => entry.teamNumber === otherTeamNumber)
    );
    const placed = gap === 1 ? entries : movedEntries(entries, teamNumber, otherTeamNumber) ?? entries;
    setManual({ entries: tiedEntries(placed, teamNumber, otherTeamNumber), signature: manual?.signature ?? compiledSignature });
  };

  const untie = (teamNumber: number) =>
    setManual({
      entries: entries.map((entry) => (entry.teamNumber === teamNumber ? { ...entry, tieGroup: undefined } : entry)),
      signature: manual?.signature ?? compiledSignature,
    });

  const teamMenu = (teamNumber: number): LiveMenuItem[] => {
    const group = groupOf(teamNumber);
    const index = group.findIndex((entry) => entry.teamNumber === teamNumber);
    const self = group[index];
    const above = index > 0 ? group[index - 1] : undefined;
    const below = index >= 0 ? group[index + 1] : undefined;
    return [
      {
        label: above ? `Tie with team above (${above.teamNumber})` : "Tie with team above",
        disabled: !above || tiedWith(above, self),
        onSelect: () => above && tieWith(teamNumber, above),
      },
      {
        label: below ? `Tie with team below (${below.teamNumber})` : "Tie with team below",
        disabled: !below || tiedWith(self, below),
        onSelect: () => below && tieWith(teamNumber, below),
      },
      ...(self?.tieGroup != null ? [{ label: "Untie", onSelect: () => untie(teamNumber) }] : []),
    ];
  };

  const handleResolve = async (suggestion: LivePicklistSuggestion, accept: boolean) => {
    if (accept && suggestion.direction === "tie") {
      if (suggestion.tie_team_number != null) tieSuggested(suggestion.team_number, suggestion.tie_team_number);
    } else if (accept && isDnpMove(suggestion.direction)) {
      setDnp(suggestion.team_number, suggestion.direction === "to_dnp");
    } else if (accept) {
      // Spots count within the team's own list (main or DNP), the one the suggester saw it in
      const group = groupOf(suggestion.team_number);
      const from = group.findIndex((entry) => entry.teamNumber === suggestion.team_number);
      if (from >= 0) {
        // "Up" is toward first place. With no number given, move it one spot.
        const step = (suggestion.spots ?? 1) * (suggestion.direction === "up" ? -1 : 1);
        const to = Math.min(group.length - 1, Math.max(0, from + step));
        if (to !== from) reorder(suggestion.team_number, group[to].teamNumber);
      }
    }
    setSuggestions((current) => current.filter((item) => item.id !== suggestion.id));
    if (!(await resolveSuggestion(suggestion.id, accept ? "accepted" : "dismissed"))) {
      toast({ title: "Could not update the suggestion", variant: "destructive" });
    }
  };

  // One suggestion with where its team is now; `revealActions` hides apply/dismiss until hovered.
  const suggestionRow = (suggestion: LivePicklistSuggestion, revealActions = false) => {
    const place = groupOf(suggestion.team_number).findIndex((entry) => entry.teamNumber === suggestion.team_number);
    return (
      <SuggestionRow
        key={suggestion.id}
        suggestion={suggestion}
        author={names.get(suggestion.author_id) ?? "Someone"}
        place={place >= 0 ? `Now #${place + 1}${dnpTeams.has(suggestion.team_number) ? " in DNP Teams" : ""}` : null}
        revealActions={revealActions}
        // Opening the clip closes the popover the row is in, so the player lives up here
        onWatchEvidence={(evidence) => {
          setWatchingEvidence(evidence);
          setEvidenceOpen(true);
        }}
        onResolve={(accept) => void handleResolve(suggestion, accept)}
      />
    );
  };

  // Opened from a team card's suggestion count: every suggestion waiting for that team.
  const teamSuggestions = (teamNumber: number) => (
    <>
      <p className="border-b px-3 py-2 text-sm font-semibold">Suggestions for {teamNumber}</p>
      <ul className="max-h-80 divide-y overflow-y-auto">
        {suggestions
          .filter((suggestion) => suggestion.team_number === teamNumber)
          .map((suggestion) => suggestionRow(suggestion, true))}
      </ul>
    </>
  );

  const handleEnd = async () => {
    setEnding(true);
    endedRef.current = true;
    await publishRef.current;
    onEnd();
  };

  return (
    <div>
      {/* On phones, two rows: Picklist and Suggestions on top, End and Picklists/Compile below. */}
      <div className="mb-2 grid grid-cols-[auto_1fr] items-center gap-2 sm:flex sm:flex-wrap">
        <div className="flex items-center gap-2">
          <Button variant="outline" className="gap-1.5" onClick={onExit} title="Back to your picklist. The live picklist keeps running.">
            <ArrowLeft className="h-4 w-4" />
            Picklist
          </Button>
          <LiveStatus />
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              className="relative col-start-2 row-start-1 gap-1.5 justify-self-end sm:ml-auto"
              disabled={isSandbox}
            >
              <MessageCircle className="h-4 w-4" />
              Suggestions
              {suggestions.length > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                  {suggestions.length}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <p className="border-b px-3 py-2 text-sm font-semibold">Suggestions</p>
            {suggestions.length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                No suggestions yet.
              </p>
            ) : (
              <ul className="max-h-80 divide-y overflow-y-auto">
                {suggestions.map((suggestion) => suggestionRow(suggestion))}
              </ul>
            )}
          </PopoverContent>
        </Popover>
        <div className="col-start-2 row-start-2 flex items-center justify-end gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="gap-1.5">
                <Users className="h-4 w-4" />
                Picklists{selectedIds.length > 0 && ` (${selectedIds.length})`}
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-60 overflow-y-auto">
              <DropdownMenuLabel>Picklists to average</DropdownMenuLabel>
              {choices.length === 0 ? (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">Nobody has made a picklist yet.</p>
              ) : (
                <>
                  <DropdownMenuItem
                    onSelect={(selectEvent) => {
                      selectEvent.preventDefault();
                      setSelectedIds(
                        selectedIds.length === choices.length ? [] : choices.map((choice) => choice.userId)
                      );
                    }}
                  >
                    {selectedIds.length === choices.length ? "Clear all" : "Select all"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {choices.map((choice) => (
                    <DropdownMenuCheckboxItem
                      key={choice.userId}
                      checked={selectedIds.includes(choice.userId)}
                      onCheckedChange={(checked) => toggleSelected(choice.userId, checked === true)}
                      onSelect={(selectEvent) => selectEvent.preventDefault()}
                    >
                      <span className="min-w-0 flex-1 truncate">{names.get(choice.userId) ?? "Unknown"}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{choice.picked.length} picked</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button className="relative" disabled={selectedIds.length === 0} onClick={handleCompile}>
            Compile
            {updatesWaiting && (
              <span
                className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-background bg-red-500"
                aria-label="Picklists have changed since you rearranged"
              />
            )}
          </Button>
        </div>
        <Button
          variant="destructive"
          className="col-start-1 row-start-2 gap-1.5 justify-self-start"
          disabled={ending}
          onClick={() => setConfirmEndOpen(true)}
        >
          {ending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-3.5 w-3.5 fill-current" />}
          End
        </Button>
      </div>

      {updatesWaiting && (
        <p className="mb-3 text-xs text-muted-foreground">
          Some picklists changed since you rearranged the list. Compile again to bring the changes in.
        </p>
      )}

      <div className="mb-3">
        <TagFilter tags={existingTags} selected={activeTagFilter} onChange={setTagFilter} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <DnpToggle checked={showDnp} onChange={setShowDnp} count={dnpTeams.size} />
        <StatFilterButton filter={statFilter} onChange={setStatFilter} loading={!teamStats} />
      </div>

      <LiveGrid
        entries={visibleEntries}
        teamsByNumber={teamsByNumber}
        editable
        suggestionCounts={suggestionCounts}
        suggestionPanel={teamSuggestions}
        onReorder={reorder}
        menuItems={teamMenu}
        tagFilter={activeTagFilter}
        statMatches={statMatches}
        teamStats={teamStats}
        onResolveProblems={resolveProblems}
        cardCorner={(teamNumber) => {
          const teamNoteList = teamNotes.get(teamNumber);
          return teamNoteList?.length ? (
            <PersonalNotesHover teamNumber={teamNumber} notes={teamNoteList} names={names} currentUserId={userId} />
          ) : null;
        }}
        onTeamClick={(team) => {
          setInfoTeam(team.team_number);
          setInfoOpen(true);
        }}
        emptyMessage={showDnp ? "No team is on anyone's Do Not Pick list." : "Every team is on someone's Do Not Pick list."}
      />

      <MatchVideoDialog
        open={evidenceOpen}
        onOpenChange={setEvidenceOpen}
        title={watchingEvidence ? `Evidence: ${evidenceLabel(watchingEvidence)}` : "Evidence"}
        videos={watchingEvidence ? [{ id: watchingEvidence.videoId, start: watchingEvidence.start, end: watchingEvidence.end, source: "link" }] : []}
      />

      <TeamInfoDialog
        open={infoOpen}
        onOpenChange={setInfoOpen}
        teamNumber={infoTeam}
        event={event}
        userId={userId}
        userName={userName}
        devMode={devMode}
        // The host's own notes are under Everyone's Notes, apart from the live picklist's
        showMyNotes={false}
        // Under the team's header card, so the team is named before its tags and notes
        extraPlacement="belowHeader"
        renderHeaderAction={(teamNumber) => (
          <DnpButton
            dnp={dnpTeams.has(teamNumber)}
            listedCount={picklists.filter((picklist) => picklist.doNotPick.includes(teamNumber)).length}
            moved={teamNumber in dnpOverrides}
            onChange={(dnp) => setDnp(teamNumber, dnp)}
          />
        )}
        renderExtra={(teamNumber) => (
          // Tags on the left, the live picklist notes on the right (stacked on phones), so the
          // robot's summary below starts sooner; the row is as tall as the taller of the two, and
          // both boxes fill it (the notes' text box takes up any extra height)
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <TeamTagEditor
                className="h-full"
                key={teamNumber}
                teamNumber={teamNumber}
                tags={tags[teamNumber] ?? []}
                existingTags={existingTags}
                onChange={(teamTags) =>
                  setTags((current) => {
                    const next = { ...current };
                    if (teamTags.length > 0) next[teamNumber] = teamTags;
                    else delete next[teamNumber];
                    return next;
                  })
                }
              />
            </div>
            <div className="min-w-0">
              <LiveTeamNoteEditor
                key={`live-note:${teamNumber}`}
                note={notes[teamNumber] ?? ""}
                onChange={(note) =>
                  setNotes((current) => {
                    const next = { ...current };
                    if (note) next[teamNumber] = note;
                    else delete next[teamNumber];
                    return next;
                  })
                }
                className="h-full"
              />
            </div>
          </div>
        )}
      />

      <Dialog open={confirmEndOpen} onOpenChange={setConfirmEndOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>End the live picklist?</DialogTitle>
            <DialogDescription>
              Everyone watching will stop seeing the list and won't be able to send suggestions. Your
              arrangement stays on this device, so you can start the picklist again later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmEndOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={ending}
              onClick={() => {
                setConfirmEndOpen(false);
                void handleEnd();
              }}
            >
              End picklist
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface LivePicklistViewerProps {
  event: Event;
  /** Every team at the event. */
  teams: TBATeamSimple[];
  /** The host's shared list. */
  live: LivePicklistRow;
  userId?: string;
  onExit: () => void;
  onTeamClick: (team: TBATeamSimple) => void;
}

/** How many suggestions are waiting for the host, kept up to date; null until first counted. */
function usePendingSuggestionCount(eventId: string): number | null {
  const [counted, setCounted] = useState<{ eventId: string; count: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const count = await countPendingSuggestions(eventId);
      if (!cancelled) setCounted({ eventId, count });
    };
    void load();
    const channel = supabase
      .channel(`live-picklist-suggestion-count-${eventId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_picklist_suggestions", filter: `event_id=eq.${eventId}` },
        () => void load()
      )
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [eventId]);

  return counted?.eventId === eventId ? counted.count : null;
}

/** The event's qualification matches with their videos, for picking evidence; null while they load. */
function useQualMatches(event: Event): QualScheduleMatch[] | null {
  const [loaded, setLoaded] = useState<{ eventId: string; matches: QualScheduleMatch[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadEventData(event, null)
      .then((data) => data.schedule.matches)
      .catch((cause) => {
        console.error("Could not load match videos for evidence:", cause);
        return [];
      })
      .then((matches) => { if (!cancelled) setLoaded({ eventId: event.id, matches }); });
    return () => { cancelled = true; };
  }, [event]);

  return loaded?.eventId === event.id ? loaded.matches : null;
}

/**
 * Everyone else's view of the live picklist: read only, until they press Suggest. Then the
 * page changes color, the list can be dragged, and the first team dropped somewhere new is
 * the suggestion, sent with part of a match video as evidence and an optional reason.
 */
export function LivePicklistViewer({ event, teams, live, userId, onExit, onTeamClick }: LivePicklistViewerProps) {
  const { toast } = useToast();
  const [showDnp, setShowDnp] = useState(false);
  const [suggestMode, setSuggestMode] = useState(false);
  // The team dropped in suggest mode and the team it was dropped on, until it's sent or cancelled
  const [proposal, setProposal] = useState<{ teamNumber: number; overTeamNumber: number } | null>(null);
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState<SuggestionEvidence | null>(null);
  const [sending, setSending] = useState(false);
  const pendingCount = usePendingSuggestionCount(event.id);
  const qualMatches = useQualMatches(event);
  const full = pendingCount != null && pendingCount >= SUGGESTION_LIMIT;
  // Suggest mode switches off by itself once the host has as many suggestions as it takes
  const suggesting = suggestMode && !full;

  const teamsByNumber = useMemo(() => new Map(teams.map((team) => [team.team_number, team])), [teams]);
  const dnpCount = useMemo(() => live.entries.filter((entry) => entry.dnp).length, [live.entries]);
  const liveTags = useMemo(() => distinctTags(live.entries.map(entryTags)), [live.entries]);
  // The tag filter's choices, each dropped once the host takes that tag off every team
  const [tagFilter, setTagFilter] = useState<LivePicklistTag[]>([]);
  const activeTagFilter = tagFilter.filter((chosen) => liveTags.some((tag) => sameTag(tag, chosen)));
  const teamStats = useTeamStats(event, null);
  const [statFilter, setStatFilter] = useState<StatFilterValue | null>(null);
  const statMatches =
    statFilter && teamStats ? (teamNumber: number) => matchesStatFilter(teamStats.get(teamNumber), statFilter) : undefined;
  const visibleEntries = useMemo(
    () => live.entries.filter((entry) => !!entry.dnp === showDnp),
    [live.entries, showDnp]
  );

  // Places within the list shown (main or DNP), the way the host applies them; worked out
  // from the live list, so they stay right if the host moves things while this is open.
  const from = proposal ? visibleEntries.findIndex((entry) => entry.teamNumber === proposal.teamNumber) : -1;
  const to = proposal ? visibleEntries.findIndex((entry) => entry.teamNumber === proposal.overTeamNumber) : -1;
  const proposalValid = from >= 0 && to >= 0 && from !== to;
  // While a move waits to be sent, the list shows it made
  const shownEntries = useMemo(
    () => (proposal && movedEntries(visibleEntries, proposal.teamNumber, proposal.overTeamNumber)) || visibleEntries,
    [visibleEntries, proposal]
  );

  const handleDrop = (teamNumber: number, overTeamNumber: number) => {
    setReason("");
    setEvidence(null);
    setProposal({ teamNumber, overTeamNumber });
  };

  const handleSend = async () => {
    if (!proposal || !proposalValid || !evidence) return;
    setSending(true);
    const direction: SuggestionDirection = to < from ? "up" : "down";
    const spots = Math.abs(to - from);
    const sent = await suggestMove(event.id, { teamNumber: proposal.teamNumber, direction, spots, reason, evidence });
    setSending(false);
    if (sent) {
      void unlockAchievement(userId, "picklist_suggestion");
      toast({
        title: "Suggestion sent",
        description: `You suggested to ${describeMove({ team_number: proposal.teamNumber, direction, spots })}.`,
      });
      setProposal(null);
      setSuggestMode(false);
    } else {
      toast({
        title: "Could not send your suggestion",
        description: full ? `The host already has ${SUGGESTION_LIMIT} suggestions waiting.` : undefined,
        variant: "destructive",
      });
    }
  };

  return (
    <div>
      {/* Suggest mode tints the whole page; clicks pass through to the list */}
      {suggesting && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-40 bg-amber-400/10 ring-4 ring-inset ring-amber-400/70"
        />
      )}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Button variant="outline" className="gap-1.5" onClick={onExit}>
          <ArrowLeft className="h-4 w-4" />
          Picklist
        </Button>
        <LiveStatus />
      </div>
      <div className="mb-3">
        <TagFilter tags={liveTags} selected={activeTagFilter} onChange={setTagFilter} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <DnpToggle checked={showDnp} onChange={setShowDnp} count={dnpCount} />
        <div className="flex flex-wrap items-center gap-2">
          {/* Disabled buttons don't show their own tooltip, so it sits on a wrapper */}
          <span
            title={
              full
                ? `The host has ${SUGGESTION_LIMIT} suggestions waiting. You can suggest again once they've handled one.`
                : suggesting
                  ? "Stop suggesting"
                  : "Drag a team to where you think it should go"
            }
          >
            <Button
              variant={suggesting ? "default" : "outline"}
              className={`gap-1.5 ${suggesting ? "bg-amber-500 text-white hover:bg-amber-500/90" : ""}`}
              disabled={full}
              aria-pressed={suggesting}
              onClick={() => setSuggestMode(!suggesting)}
            >
              {suggesting ? <X className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              {suggesting ? "Stop suggesting" : "Suggest"}
            </Button>
          </span>
          <StatFilterButton filter={statFilter} onChange={setStatFilter} loading={!teamStats} />
        </div>
      </div>
      {suggesting && (
        <p className="mb-3 text-sm font-medium text-amber-700 dark:text-amber-400">
          Drag a team to where you think it should go.
        </p>
      )}

      <LiveGrid
        entries={shownEntries}
        teamsByNumber={teamsByNumber}
        editable={suggesting && !proposal}
        onReorder={handleDrop}
        tagFilter={activeTagFilter}
        statMatches={statMatches}
        teamStats={teamStats}
        onTeamClick={onTeamClick}
        emptyMessage={showDnp ? "No team is on anyone's Do Not Pick list." : "Every team is on someone's Do Not Pick list."}
      />

      {/* Cancelling puts the team back and stays in suggest mode, to try another move */}
      <Dialog open={proposal != null} onOpenChange={(open) => !open && setProposal(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Suggest this move?</DialogTitle>
            <DialogDescription>The picklist host decides whether to make it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {proposal && <EvidencePicker teamNumber={proposal.teamNumber} matches={qualMatches} onChange={setEvidence} />}
            <ReasonField id="suggest-reason" value={reason} onChange={setReason} />
            {proposal && (
              <p className="font-mono text-sm font-semibold tabular-nums">
                {proposalValid
                  ? `${proposal.teamNumber}: #${from + 1} → #${to + 1}${showDnp ? " in DNP Teams" : ""}`
                  : `${proposal.teamNumber}: the host moved this team, so cancel and try again.`}
              </p>
            )}
            {full && (
              <p className="text-sm text-destructive">
                The host has {SUGGESTION_LIMIT} suggestions waiting. You can send this once they've handled one.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProposal(null)}>
              Cancel
            </Button>
            <Button
              disabled={sending || !proposalValid || full || !evidence}
              title={evidence ? undefined : "Attach part of a match video as evidence first"}
              onClick={() => void handleSend()}
            >
              {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
