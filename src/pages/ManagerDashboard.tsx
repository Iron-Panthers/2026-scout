import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Users,
  Calendar,
  PlusCircle,
  ListChecks,
  Wrench,
  ClipboardList,
  Coins,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useDevMode } from "@/contexts/DevModeContext";
import {
  getDevEvent,
  getDevEvents,
  getAllDevMatches,
  createDevEvent,
  setDevMatchAssignment,
  getDevScoutingSubmissions,
  getDevFakeScouts,
  getDevRosters,
  applyDevRosterToMatches,
  isDevEventId,
  isDevMatchId,
} from "@/lib/devMode";
import {
  getMatchesWithProfiles,
  getEvents,
  createEventWithMatches,
} from "@/lib/matches";
import { updateMatchAssignment, updateMatchAssignments } from "@/lib/matches";
import { getRostersForEvent, applyRosterToMatches } from "@/lib/rosters";
import { supabase } from "@/lib/supabase";
import DashboardHeader from "@/components/DashboardHeader";
import UserProfileMenu from "@/components/UserProfileMenu";
import { MatchRow } from "@/components/manager/MatchRow";
import { EventInformationTab } from "@/components/manager/EventInformationTab";
import { CreateEventTab } from "@/components/manager/CreateEventTab";
import { ScoutAssignmentDialog } from "@/components/manager/ScoutAssignmentDialog";
import { ScoutingErrorDialog, type ScoutingErrorTarget } from "@/components/manager/ScoutingErrorDialog";
import { assignMatchRescout, getValidatedScoutingErrors, setScoutingErrorValidated } from "@/lib/matchRescouts";
import { getDevEventQuantRows, getEventQuantRows } from "@/lib/strategyData";
import { findSuspiciousSubmissions, suspiciousReason, type SuspiciousSubmission } from "@/lib/suspiciousSubmissions";
import { RosterManagementTab } from "@/components/manager/RosterManagementTab";
import { PitScoutingAssignmentsTab } from "@/components/manager/PitScoutingAssignmentsTab";
import { useUrlState } from "@/hooks/useUrlState";

const MANAGER_TABS = ["assignments", "rosters", "events", "create", "pit", "data", "points"] as const;
import { ScoutingDataTab } from "@/components/manager/ScoutingDataTab";
import CosmeticAvatar from "@/components/CosmeticAvatar";
import { useToast } from "@/hooks/use-toast";
import { awardPoints } from "@/lib/gameProfiles";
import { getEquippedCosmeticsMap, getPointsMap } from "@/lib/shopService";
import type {
  Profile,
  Role,
  MatchAssignment,
  SelectedCell,
  Scout,
  Event,
  Match,
  Roster,
} from "@/types";

const MANAGER_SUBTITLES = [
  "Isha and Cooper sitting in a tree",
  "Assign 3000 matches to Aaron Cole",
  "How's it going",
  "Have you talked to anyone lately?",
  "Treat yourself to some candy",
  "Go manage or something, idk",
  "I love scouting.",
  "Make sure people aren't missing their matches...",
  "6 7",
  "Noot Noot",
  "Hi guys",
  "Make sure to turn off auto pulling when we're done.",
];

const NO_SUSPICIOUS = new Map<string, SuspiciousSubmission>();

export default function ManagerDashboard() {
  const { user, profile: myProfile, getAvatarUrl } = useAuth();
  const { devMode } = useDevMode();
  const { toast } = useToast();

  // loadData below is memoized with an empty deps array (pre-existing), so
  // reads of devMode/user/myProfile inside it would otherwise be frozen at
  // whatever they were on the very first render (often null, before auth
  // resolves) — keep a ref fresh instead of touching that deps array.
  const devModeStateRef = useRef({ devMode, user, myProfile });
  useEffect(() => {
    devModeStateRef.current = { devMode, user, myProfile };
  });
  const userName =
    myProfile?.name || user?.user_metadata?.name || user?.email?.split("@")[0] || "Manager";
  const userInitials = userName
    .split(" ")
    .map((n: string) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
  const avatarUrl = getAvatarUrl();

  const roles: Role[] = [
    "red1",
    "red2",
    "red3",
    "qualRed",
    "blue1",
    "blue2",
    "blue3",
    "qualBlue",
  ];

  // State for available scouts (converted from Profile to Scout format)
  const [availableScouts, setAvailableScouts] = useState<Profile[]>([]);
  const [allScouts, setAllScouts] = useState<Profile[]>([]);
  const [cosmeticsMap, setCosmeticsMap] = useState<Record<string, Record<string, string>>>({});
  const [pointsMap, setPointsMap] = useState<Record<string, number>>({});
  const [events, setEvents] = useState<Event[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<string>("all");
  const selectedEventRef = useRef(selectedEvent);
  useEffect(() => {
    selectedEventRef.current = selectedEvent;
  }, [selectedEvent]);
  const [allDbMatches, setAllDbMatches] = useState<Match[]>([]);
  const [completedSubmissions, setCompletedSubmissions] = useState<Set<string>>(
    new Set()
  );
  const [actualScouters, setActualScouters] = useState<Map<string, string>>(
    new Map()
  ); // Map of "matchId:role" -> scouter_id
  // "matchId:role:scouterId" -> the scouting error comment the scouter left on their submission
  const [scoutingErrors, setScoutingErrors] = useState<Map<string, string>>(new Map());
  // "matchId:role:scouterId" of scouting errors a manager checked and marked correct
  const [validatedErrors, setValidatedErrors] = useState<Set<string>>(new Set());
  // "matchId:role:scouterId" -> why the submission's numbers look off, for the selected event
  // (tagged with it, so another event's never show)
  const [suspiciousLoad, setSuspiciousLoad] = useState<{ eventId: string; byKey: Map<string, SuspiciousSubmission> } | null>(null);
  const [errorCell, setErrorCell] = useState<
    (ScoutingErrorTarget & { role: Role; slot: 1 | 2; scouterId: string }) | null
  >(null);

  // New event form state
  const [newEventName, setNewEventName] = useState("");
  const [newEventCode, setNewEventCode] = useState("");
  const [numQualMatches, setNumQualMatches] = useState("");
  const [isCreatingEvent, setIsCreatingEvent] = useState(false);

  // Generate 100 matches with empty assignments
  const [matches, setMatches] = useState<MatchAssignment[]>(
    Array.from({ length: 100 }, (_, i) => ({
      matchNumber: i + 1,
      assignments: {},
    }))
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedCell, setSelectedCell] = useState<SelectedCell | null>(null);
  // Match numbers that can be assigned (have a match row), for the dialog's "to match" range
  const matchNumbers = useMemo(
    () => matches.filter((m) => m.matchId).map((m) => m.matchNumber),
    [matches]
  );

  // Roster state
  const [rosters, setRosters] = useState<Roster[]>([]);
  const [selectedMatches, setSelectedMatches] = useState<Set<string>>(new Set());

  // Track whether we've set the initial selected event
  const initialEventSet = useRef(false);
  // Realtime "matches" changes include the echo of this tab's own writes —
  // without this, that echo can trigger a loadData() that races the optimistic
  // update and briefly reverts the UI to the pre-write assignment before
  // flipping back once the (redundant) refetch settles. Suppress reload for a
  // moment after our own writes; unrelated changes from other managers still
  // show up once the window passes.
  const suppressReloadUntilRef = useRef(0);

  // Active tab state for mobile dropdown
  // The open tab lives in the address (?tab=...), so reloading stays on it
  const [activeTab, setActiveTabValue] = useUrlState("tab", "assignments", MANAGER_TABS);
  const setActiveTab = (tab: string) => setActiveTabValue(tab as (typeof MANAGER_TABS)[number]);
  const mobileTabMenuRef = useRef<HTMLDivElement>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Award points state
  const [selectedPointScoutId, setSelectedPointScoutId] = useState<string>("");
  const [pointScoutSearch, setPointScoutSearch] = useState("");
  const [awardAmount, setAwardAmount] = useState<string>("");
  const [awardSetLoading, setAwardSetLoading] = useState(false);

  // Helper function to convert database match to assignment format. `slot` 2
  // reads the co-scout columns instead of the primary ones.
  const convertMatchToAssignment = useCallback(
    (match: Match, slot: 1 | 2 = 1): Partial<Record<Role, Scout>> => {
      const assignments: Partial<Record<Role, Scout>> = {};
      const roleMapping: Array<{ role: Role; scouterId: string | null }> =
        slot === 2
          ? [
              { role: "red1", scouterId: match.red1_scouter_id_2 },
              { role: "red2", scouterId: match.red2_scouter_id_2 },
              { role: "red3", scouterId: match.red3_scouter_id_2 },
              { role: "qualRed", scouterId: match.qual_red_scouter_id_2 },
              { role: "blue1", scouterId: match.blue1_scouter_id_2 },
              { role: "blue2", scouterId: match.blue2_scouter_id_2 },
              { role: "blue3", scouterId: match.blue3_scouter_id_2 },
              { role: "qualBlue", scouterId: match.qual_blue_scouter_id_2 },
            ]
          : [
              { role: "red1", scouterId: match.red1_scouter_id },
              { role: "red2", scouterId: match.red2_scouter_id },
              { role: "red3", scouterId: match.red3_scouter_id },
              { role: "qualRed", scouterId: match.qual_red_scouter_id },
              { role: "blue1", scouterId: match.blue1_scouter_id },
              { role: "blue2", scouterId: match.blue2_scouter_id },
              { role: "blue3", scouterId: match.blue3_scouter_id },
              { role: "qualBlue", scouterId: match.qual_blue_scouter_id },
            ];

      roleMapping.forEach(({ role, scouterId }) => {
        if (scouterId) {
          const profile = availableScouts.find((p) => p.id === scouterId);
          const backupProfile = allScouts.find((p) => p.id === scouterId);
          if (profile) {
            assignments[role] = {
              id: profile.id,
              name: profile.name || "Unknown",
              initials: (profile.name || "U")
                .split(" ")
                .map((n) => n[0])
                .join("")
                .toUpperCase()
                .slice(0, 2),
              avatar: profile.avatar_url || "",
              registered: true,
            };
          }
          else if (backupProfile) {
            assignments[role] = {
              id: backupProfile.id,
              name: backupProfile.name || "Unknown",
              initials: (backupProfile.name || "U")
                .split(" ")
                .map((n) => n[0])
                .join("")
                .toUpperCase()
                .slice(0, 2),
              registered: false,
              avatar: backupProfile.avatar_url || "",
            };
          }
        }
      });

      return assignments;
    },
    [availableScouts]
  );

  // Load available scouts and existing match assignments from database
  const loadData = useCallback(async () => {
    // Sandbox mode: entirely bypass Supabase — the grid shows only the fake
    // event/schedule. "Available scouts" is you plus a couple of placeholder
    // fake scouts (so co-scout/multi-scout assignment is still testable)
    // rather than any real other users' accounts, which wouldn't be isolated
    // from their real data.
    const devState = devModeStateRef.current;
    if (devState.devMode && devState.user?.id) {
      const devUserId = devState.user.id;
      const devEvent = getDevEvent(devUserId);
      const devEvents = getDevEvents(devUserId);
      const devMatches = getAllDevMatches(devUserId);
      const devScouts = [
        ...(devState.myProfile ? [devState.myProfile] : []),
        ...getDevFakeScouts(),
      ];
      setEvents(devEvents);
      setAllScouts(devScouts);
      setAllDbMatches(devMatches);
      setCosmeticsMap({});
      setPointsMap({ [devUserId]: 999999 });
      if (!initialEventSet.current || !devEvents.some((event) => event.id === selectedEventRef.current)) {
        initialEventSet.current = true;
        setSelectedEvent(devEvent.id);
      }
      setAvailableScouts(devScouts);
      return;
    }

    // console.log("trying to load data", selectedEvent)
    try {
      const requestUserId = devState.user?.id;
      const [{ matches: dbMatches, profiles }, eventsData] = await Promise.all([
        getMatchesWithProfiles(),
        getEvents(),
      ]);
      const latestDevState = devModeStateRef.current;
      if (latestDevState.devMode || latestDevState.user?.id !== requestUserId) return;

      const profilesArray = Array.from(profiles.values());
      setAllScouts(profilesArray);
      setEvents(eventsData);
      // Fetch cosmetics for all scouts in the background
      getEquippedCosmeticsMap(profilesArray.map((p) => p.id)).then(setCosmeticsMap);
      getPointsMap(profilesArray.map((p) => p.id)).then(setPointsMap);
      // const cosmap = await getEquippedCosmeticsMap(profilesArray.map((p) => p.id));
      setAllDbMatches(dbMatches);

      // Only set the selected event on the very first load so realtime updates
      // don't reset the user's event selection
      if (!initialEventSet.current && eventsData.length > 0) {
        initialEventSet.current = true;
        // Events are already sorted by start_date descending from getEvents()
        var temp = "";
        if (eventsData.filter((a) => a.is_active).length > 0) {
          // setSelectedEvent(eventsData.filter((a) => a.is_active)[0].id);
          temp = eventsData.filter((a) => a.is_active)[0].id;
        } else {
          // setSelectedEvent(eventsData[0].id);
          temp = eventsData[0].id;
        }

        setSelectedEvent(temp);
        const newScouts = (eventsData.find((event) => event.id === temp)?.users ?? [])
          .map((userId) => profilesArray.find((scout) => scout.id === userId))
          .filter((scout): scout is Profile => scout !== undefined);
        setAvailableScouts([...new Map(newScouts.map((scout) => [scout.id, scout])).values()]);
        // console.log("skdfhdfhsjkdf", eventsData, profilesArray)
      }
      else if (selectedEvent !== "all") {
        // console.log("reloaded");
        // if (eventsData.filter((a) => a.is_active).length > 0) {
        //   // setSelectedEvent(eventsData.filter((a) => a.is_active)[0].id);
        //   temp = eventsData.filter((a) => a.is_active)[0].id;
        // } else {
        //   // setSelectedEvent(eventsData[0].id);
        //   temp = eventsData[0].id;
        // }
        const newScouts = (eventsData.find((event) => event.id === selectedEvent)?.users ?? [])
          .map((userId) => profilesArray.find((scout) => scout.id === userId))
          .filter((scout): scout is Profile => scout !== undefined);
        setAvailableScouts([...new Map(newScouts.map((scout) => [scout.id, scout])).values()]);
        // setAvailableScouts(eventsData.find(e => e.id === temp)?.users.map(u => profilesArray.find(scout => scout.id === u)));
      }
    } catch (error) {
      console.error("Failed to load data:", error);
    }
  }, []);

  // Load data on mount
  useEffect(() => {
    loadData();
  }, [loadData]);

  // loadData's own deps array never changes (see devModeStateRef above), so
  // it wouldn't otherwise re-run when Settings flips dev mode while this
  // page is already open — force a reload here instead.
  const isFirstDevModeRender = useRef(true);
  useEffect(() => {
    if (isFirstDevModeRender.current) {
      isFirstDevModeRender.current = false;
      return;
    }
    if (!devMode && isDevEventId(selectedEventRef.current)) setSelectedEvent("all");
    setSelectedMatches(new Set());
    loadData();
  }, [devMode, loadData]);

  // Bumped when a submission's data changes, so its suspicious check reruns (an edit leaves
  // the set of submissions, which that check otherwise follows, as it was)
  const [submissionEdits, setSubmissionEdits] = useState(0);

  // Subscribe to real-time updates for match assignments and submissions
  useEffect(() => {
    console.log("Setting up realtime subscriptions for matches and submissions...");

    // Subscribe to changes in matches table and scouting_submissions table
    const channel = supabase
      .channel("manager-dashboard-updates")
      .on(
        "postgres_changes",
        {
          event: "*", // Listen to all events (INSERT, UPDATE, DELETE)
          schema: "public",
          table: "matches",
        },
        (payload) => {
          console.log("Match assignment changed (manager view):", payload);
          // Skip the echo of our own just-fired write — reloading now would
          // race the optimistic update with a redundant refetch and briefly
          // flicker the UI back to the pre-write assignment.
          if (Date.now() < suppressReloadUntilRef.current) return;
          // Reload matches when any match is updated
          loadData();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*", // Listen to all events (INSERT, UPDATE, DELETE)
          schema: "public",
          table: "scouting_submissions",
        },
        (payload) => {
          console.log("Scouting submission changed (manager view):", payload);
          // Reload matches to update submission status
          loadData();
          // An edited submission can stop (or start) looking suspicious
          if (payload.eventType === "UPDATE") setSubmissionEdits((count) => count + 1);
        }
      )
      .subscribe();

    return () => {
      console.log("Cleaning up realtime subscriptions...");
      supabase.removeChannel(channel);
    };
  }, [loadData]);

  // Re-fetch whenever the user navigates back to this tab
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        loadData();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [loadData]);

  // Load rosters for selected event
  const loadRosters = useCallback(async () => {
    if (selectedEvent === "all") {
      setRosters([]);
      return;
    }
    const devState = devModeStateRef.current;
    if (devState.devMode && devState.user?.id && isDevEventId(selectedEvent)) {
      setRosters(getDevRosters(devState.user.id, selectedEvent));
      return;
    }
    const rostersData = await getRostersForEvent(selectedEvent);
    setRosters(rostersData);
  }, [selectedEvent]);

  useEffect(() => {
    loadRosters();
  }, [loadRosters]);

  // Update matches and submission status when the data or event filter changes.
  // Does NOT reset pagination — see the separate effect below for that.
  useEffect(() => {
    const filteredDbMatches =
      selectedEvent === "all"
        ? allDbMatches
        : allDbMatches.filter((match) => match.event_id === selectedEvent);

    setMatches(
      filteredDbMatches.map((match) => ({
        matchNumber: match.match_number,
        matchId: match.id,
        assignments: convertMatchToAssignment(match, 1),
        assignments2: convertMatchToAssignment(match, 2),
      }))
    );

    // Load submission status for filtered matches
    loadSubmissionStatus(filteredDbMatches);
  }, [selectedEvent, allDbMatches, convertMatchToAssignment]);

  // Load submission status for all match/role combinations
  const loadSubmissionStatus = async (dbMatches: Match[]) => {
    if (dbMatches.length === 0) {
      setCompletedSubmissions(new Set());
      setActualScouters(new Map());
      setScoutingErrors(new Map());
      setValidatedErrors(new Set());
      return;
    }

    const devState = devModeStateRef.current;
    if (devState.devMode && devState.user?.id) {
      const subs = getDevScoutingSubmissions(devState.user.id);
      const completedSet = new Set(
        subs.map((s) => `${s.match_id}:${s.role}:${s.scouter_id}`)
      );
      const scoutersMap = new Map(subs.map((s) => [`${s.match_id}:${s.role}`, s.scouter_id]));
      const errorMap = new Map<string, string>();
      subs.forEach((s) => {
        const comment = s.scouting_data?.errors;
        if (typeof comment === "string") errorMap.set(`${s.match_id}:${s.role}:${s.scouter_id}`, comment);
      });
      setCompletedSubmissions(completedSet);
      setActualScouters(scoutersMap);
      setScoutingErrors(errorMap);
      setValidatedErrors(await getValidatedScoutingErrors([], devState.user.id));
      return;
    }

    try {
      const matchIds = dbMatches.map((m) => m.id);
      const { data: submissions, error } = await supabase
        .from("scouting_submissions")
        .select("match_id, role, scouter_id, errors:scouting_data->>errors")
        .in("match_id", matchIds);

      const { data: qualSubmissions, error: qualError } = await supabase
        .from("qual_scouting_submissions")
        .select("match_id, role, scouter_id")
        .in("match_id", matchIds);

      if (error) throw error;
      if (qualError) throw qualError;
      const validated = await getValidatedScoutingErrors(matchIds);

      // Keyed by "matchId:role:scouterId" (not just "matchId:role") so that
      // when a role has two scouts (primary + co-scout), each one's
      // completion checkmark reflects only their own submission — one
      // scout submitting doesn't mark the other's checkmark done too.
      const completedSet = new Set(
        (submissions || []).map((s) => `${s.match_id}:${s.role}:${s.scouter_id}`)
      );

      qualSubmissions?.forEach(sub => {
        completedSet.add(`${sub.match_id}:${sub.role}:${sub.scouter_id}`);
      });

      // Create Map of "matchId:role" -> scouter_id
      const scoutersMap = new Map(
        (submissions || []).map((s) => [`${s.match_id}:${s.role}`, s.scouter_id])
      );

      // qualSubmissions?.forEach(s => {
      //   scoutersMap.(`${s.match_id}:${s.role}`, s.scouter_id);
      // });

      // errors is only non-null when the scouter ticked "Scouting Errors?" on the review page.
      const errorMap = new Map<string, string>();
      (submissions || []).forEach((s) => {
        if (typeof s.errors === "string") errorMap.set(`${s.match_id}:${s.role}:${s.scouter_id}`, s.errors);
      });

      setCompletedSubmissions(completedSet);
      setActualScouters(scoutersMap);
      setScoutingErrors(errorMap);
      setValidatedErrors(validated);
    } catch (error) {
      console.error("Error loading submission status:", error);
    }
  };

  // Suspicious numbers are judged against each team's other submissions at the event, so they
  // load every submission there: only for a single event, and again only when submissions change.
  const submissionSignature = useMemo(() => [...completedSubmissions].sort().join("|"), [completedSubmissions]);
  useEffect(() => {
    if (selectedEvent === "all") return;
    let cancelled = false;
    // The sandbox stands in for every event's submissions, as in loadSubmissionStatus
    const rows = devMode && user?.id
      ? Promise.resolve(getDevEventQuantRows(user.id, selectedEvent, null))
      : getEventQuantRows(selectedEvent);
    rows
      .then((quant) => {
        if (!cancelled) setSuspiciousLoad({ eventId: selectedEvent, byKey: findSuspiciousSubmissions(quant) });
      })
      .catch((error) => console.error("Error loading suspicious submissions:", error));
    return () => {
      cancelled = true;
    };
  }, [selectedEvent, submissionSignature, submissionEdits, devMode, user?.id]);
  const suspiciousSubmissions = suspiciousLoad?.eventId === selectedEvent ? suspiciousLoad.byKey : NO_SUSPICIOUS;

  const handleAssignScout = useCallback(
    (profile: Profile, range?: { from: number; to: number }) => {
      if (!selectedCell) return;
      const slot = selectedCell.slot ?? 1;
      const role = selectedCell.role;
      const assignmentsKey = slot === 2 ? "assignments2" : "assignments";

      // Every match from `from` to `to` (just the picked one by default) gets this scouter in the role
      const low = Math.min(range?.from ?? selectedCell.matchNumber, range?.to ?? selectedCell.matchNumber);
      const high = Math.max(range?.from ?? selectedCell.matchNumber, range?.to ?? selectedCell.matchNumber);
      const targets = matches.filter((m) => m.matchId && m.matchNumber >= low && m.matchNumber <= high);
      if (targets.length === 0) {
        toast({
          title: "Error",
          description: "Match not found",
          variant: "destructive",
        });
        return;
      }

      // Capture previous state for rollback
      const previous = new Map(targets.map((m) => [m.matchNumber, m[assignmentsKey]?.[role]]));
      const rollback = (description: string) => {
        setMatches((prevMatches) =>
          prevMatches.map((match) =>
            previous.has(match.matchNumber)
              ? {
                  ...match,
                  [assignmentsKey]: {
                    ...match[assignmentsKey],
                    [role]: previous.get(match.matchNumber),
                  },
                }
              : match
          )
        );
        toast({ title: "Assignment Failed", description, variant: "destructive" });
      };

      suppressReloadUntilRef.current = Date.now() + 3000;

      // 3. Apply the write — sandbox matches update the local fake dataset
      // only; everything else goes to Supabase in the background as before.
      const devUserId = devModeStateRef.current.user?.id;
      const devTargets = targets.filter((m) => isDevMatchId(m.matchId!));
      if (devUserId) {
        for (const m of devTargets) setDevMatchAssignment(devUserId, m.matchId!, role, slot, profile.id);
      }
      const realIds = targets.filter((m) => !isDevMatchId(m.matchId!)).map((m) => m.matchId!);
      if (realIds.length > 0) {
        (realIds.length === 1
          ? updateMatchAssignment(realIds[0], role, profile.id, slot)
          : updateMatchAssignments(realIds, role, profile.id, slot)
        )
          .then((success) => {
            if (!success) rollback(targets.length === 1 ? "Could not assign scout to match" : "Could not assign scout to those matches");
          })
          .catch(() => rollback("Network error occurred"));
      }

      // 2. Close dialog immediately (instant feedback)
      setDialogOpen(false);
      setSelectedCell(null);

      // 1. Update UI immediately (optimistic)
      const scout = {
        id: profile.id,
        name: profile.name || "Unknown",
        initials: (profile.name || "U")
          .split(" ")
          .map((n) => n[0])
          .join("")
          .toUpperCase()
          .slice(0, 2),
        avatar: profile.avatar_url || "",
      };
      setMatches((prevMatches) =>
        prevMatches.map((match) =>
          previous.has(match.matchNumber)
            ? {
                ...match,
                [assignmentsKey]: {
                  ...match[assignmentsKey],
                  [role]: scout,
                },
              }
            : match
        )
      );
    },
    [selectedCell, matches, toast]
  );

  const openScoutingError = useCallback(
    (matchNumber: number, role: Role, slot: 1 | 2, scouterId: string) => {
      const matchId = matches.find((m) => m.matchNumber === matchNumber)?.matchId;
      if (!matchId) return;
      const key = `${matchId}:${role}:${scouterId}`;
      setErrorCell({
        matchId,
        devUserId: devModeStateRef.current.user?.id,
        matchNumber,
        role,
        slot,
        scouterId,
        comment: scoutingErrors.get(key) || null,
        suspicious: suspiciousSubmissions.get(key) ?? null,
        scouterName: allScouts.find((s) => s.id === scouterId)?.name || "Unknown",
      });
    },
    [allScouts, matches, scoutingErrors, suspiciousSubmissions]
  );

  const handleAssignRescout = useCallback(
    async (profile: Profile, rescoutFields: string[]) => {
      if (!errorCell) return;

      suppressReloadUntilRef.current = Date.now() + 3000;
      const success = await assignMatchRescout({
        matchId: errorCell.matchId,
        role: errorCell.role,
        slot: errorCell.slot,
        oldScouterId: errorCell.scouterId,
        newScouterId: profile.id,
        rescoutFields,
        // A reported error's comment, else what looked off about the numbers
        reason: errorCell.comment ?? (errorCell.suspicious ? suspiciousReason(errorCell.suspicious) : ""),
        devUserId: devModeStateRef.current.user?.id,
      });
      if (!success) {
        toast({ title: "Rescout Failed", description: "Could not assign the rescout", variant: "destructive" });
        return;
      }

      const key = `${errorCell.matchId}:${errorCell.role}:${errorCell.scouterId}`;
      setScoutingErrors((prev) => { const next = new Map(prev); next.delete(key); return next; });
      setCompletedSubmissions((prev) => { const next = new Set(prev); next.delete(key); return next; });
      const assignmentsKey = errorCell.slot === 2 ? "assignments2" : "assignments";
      setMatches((prev) =>
        prev.map((match) =>
          match.matchNumber === errorCell.matchNumber
            ? {
                ...match,
                [assignmentsKey]: {
                  ...match[assignmentsKey],
                  [errorCell.role]: {
                    id: profile.id,
                    name: profile.name || "Unknown",
                    initials: (profile.name || "U").split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2),
                    avatar: profile.avatar_url || "",
                    registered: true,
                  },
                },
              }
            : match
        )
      );
      setErrorCell(null);
      toast({ title: "Rescout Assigned", description: `${profile.name || "Scout"} will rescout this match.` });
    },
    [errorCell, toast]
  );

  // The open scouting error's data is right after all (or undo that): no rescout needed
  const handleSetErrorValidated = useCallback(
    async (validated: boolean) => {
      if (!errorCell) return;
      const success = await setScoutingErrorValidated({
        matchId: errorCell.matchId,
        role: errorCell.role,
        scouterId: errorCell.scouterId,
        validated,
        devUserId: devModeStateRef.current.user?.id,
      });
      if (!success) {
        toast({ title: `Couldn't update the ${errorCell.comment != null ? "scouting error" : "suspicious entry"}`, variant: "destructive" });
        return;
      }
      const key = `${errorCell.matchId}:${errorCell.role}:${errorCell.scouterId}`;
      setValidatedErrors((prev) => {
        const next = new Set(prev);
        if (validated) next.add(key);
        else next.delete(key);
        return next;
      });
      if (validated) {
        setErrorCell(null);
        toast({ title: "Marked as correct", description: `Q${errorCell.matchNumber} ${errorCell.role.toUpperCase()} keeps its data.` });
      }
    },
    [errorCell, toast]
  );

  const openAssignmentDialog = useCallback(
    (matchNumber: number, role: Role, slot: 1 | 2 = 1) => {
      setSelectedCell({ matchNumber, role, slot });
      setDialogOpen(true);
    },
    []
  );

  const handleClearAssignment = useCallback(
    (matchNumber: number, role: Role, slot: 1 | 2 = 1) => {
      const assignmentsKey = slot === 2 ? "assignments2" : "assignments";

      // Find current match for rollback
      const currentMatch = matches.find((m) => m.matchNumber === matchNumber);
      if (!currentMatch?.matchId) {
        toast({
          title: "Error",
          description: "Match not found",
          variant: "destructive",
        });
        return;
      }

      // Capture previous state for rollback
      const previousAssignment = currentMatch[assignmentsKey]?.[role];

      suppressReloadUntilRef.current = Date.now() + 3000;

      // 1. Update UI immediately (optimistic)
      setMatches((prevMatches) =>
        prevMatches.map((match) =>
          match.matchNumber === matchNumber
            ? {
                ...match,
                [assignmentsKey]: {
                  ...match[assignmentsKey],
                  [role]: null,
                },
              }
            : match
        )
      );

      // 2. Apply the write — sandbox matches update the local fake dataset
      // only; everything else goes to Supabase in the background as before.
      if (isDevMatchId(currentMatch.matchId)) {
        const devUserId = devModeStateRef.current.user?.id;
        if (devUserId) {
          setDevMatchAssignment(devUserId, currentMatch.matchId, role, slot, null);
        }
      } else {
        updateMatchAssignment(
          currentMatch.matchId,
          role,
          null,
          slot
        )
          .then((success) => {
            if (!success) {
              // Rollback UI on failure
              setMatches((prevMatches) =>
                prevMatches.map((match) =>
                  match.matchNumber === matchNumber
                    ? {
                        ...match,
                        [assignmentsKey]: {
                          ...match[assignmentsKey],
                          [role]: previousAssignment,
                        },
                      }
                    : match
                )
              );
              toast({
                title: "Clear Failed",
                description: "Could not remove scout assignment",
                variant: "destructive",
              });
            }
          })
          .catch(() => {
            // Rollback UI on error
            setMatches((prevMatches) =>
              prevMatches.map((match) =>
                match.matchNumber === matchNumber
                  ? {
                      ...match,
                      [assignmentsKey]: {
                        ...match[assignmentsKey],
                        [role]: previousAssignment,
                      },
                    }
                  : match
              )
            );
            toast({
              title: "Clear Failed",
              description: "Network error occurred",
              variant: "destructive",
            });
          });
      }
    },
    [matches, toast]
  );

  // Match selection handlers
  const handleToggleMatch = useCallback((matchId: string) => {
    setSelectedMatches((prev) => {
      const next = new Set(prev);
      if (next.has(matchId)) {
        next.delete(matchId);
      } else {
        next.add(matchId);
      }
      return next;
    });
  }, []);

  const handleToggleAllMatches = useCallback(() => {
    setSelectedMatches((prev) => {
      const allMatchIds = matches
        .filter((match) => !devMode || isDevMatchId(match.matchId))
        .filter((m) => m.matchId)
        .map((m) => m.matchId!);

      if (prev.size === allMatchIds.length && allMatchIds.length > 0) {
        return new Set();
      } else {
        return new Set(allMatchIds);
      }
    });
  }, [devMode, matches]);

  const handleSendNotifications = useCallback(async () => {
    if (selectedMatches.size === 0) return;

    const matchIds = Array.from(selectedMatches);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const { error } = await supabase.functions.invoke("send-forced-notifications", {
        body: { matchIds },
        headers: session ? { Authorization: `Bearer ${session.access_token}` } : undefined,
      });
      if (error) throw error;
      toast({ title: "Notifications sent", description: `Sent to scouts in ${matchIds.length} match${matchIds.length !== 1 ? "es" : ""}.` });
    } catch (err: any) {
      toast({ title: "Failed to send notifications", description: err.message || "Unknown error", variant: "destructive" });
    }
  }, [selectedMatches, toast]);

  const handleQuickApplyToSelected = useCallback(
    async (rosterId: string) => {
      if (selectedMatches.size === 0) return;

      const matchIds = Array.from(selectedMatches);
      const devState = devModeStateRef.current;
      const result = devState.devMode && devState.user?.id && isDevEventId(selectedEvent)
        ? applyDevRosterToMatches(devState.user.id, rosterId, matchIds)
        : await applyRosterToMatches(rosterId, matchIds);

      if (result.success) {
        // Reload data to show updated assignments
        await loadData();
        setSelectedMatches(new Set());
      } else {
        alert(result.error || "Failed to apply roster");
      }
    },
    [selectedEvent, selectedMatches, loadData]
  );

  const handleCreateEvent = async () => {
    if (!newEventName.trim() || !newEventCode.trim() || !numQualMatches) {
      alert("Please fill in all fields");
      return;
    }

    const numMatches = parseInt(numQualMatches);
    if (isNaN(numMatches) || numMatches <= 0) {
      alert("Please enter a valid number of matches");
      return;
    }

    setIsCreatingEvent(true);
    try {
      if (devMode && user?.id) {
        const sandboxEvent = createDevEvent(
          user.id,
          newEventName.trim(),
          newEventCode.trim(),
          numMatches
        );
        setNewEventName("");
        setNewEventCode("");
        setNumQualMatches("");
        setSelectedEvent(sandboxEvent.id);
        await loadData();
        alert(`Sandbox event "${sandboxEvent.name}" created with ${numMatches} matches.`);
        return;
      }

      const result = await createEventWithMatches(
        newEventName.trim(),
        newEventCode.trim(),
        numMatches
      );

      if (result.success) {
        // Reload events and matches
        const [eventsData, { matches: dbMatches, profiles }] =
          await Promise.all([getEvents(), getMatchesWithProfiles()]);
        setEvents(eventsData);

        // Update matches state
        const matchAssignmentsMap = new Map<
          number,
          Partial<Record<Role, Scout>>
        >();
        const matchAssignments2Map = new Map<
          number,
          Partial<Record<Role, Scout>>
        >();
        dbMatches.forEach((match) => {
          const buildAssignments = (slot: 1 | 2) => {
            const assignments: Partial<Record<Role, Scout>> = {};
            const roleMapping: Array<{ role: Role; scouterId: string | null }> =
              slot === 2
                ? [
                    { role: "red1", scouterId: match.red1_scouter_id_2 },
                    { role: "red2", scouterId: match.red2_scouter_id_2 },
                    { role: "red3", scouterId: match.red3_scouter_id_2 },
                    { role: "qualRed", scouterId: match.qual_red_scouter_id_2 },
                    { role: "blue1", scouterId: match.blue1_scouter_id_2 },
                    { role: "blue2", scouterId: match.blue2_scouter_id_2 },
                    { role: "blue3", scouterId: match.blue3_scouter_id_2 },
                    { role: "qualBlue", scouterId: match.qual_blue_scouter_id_2 },
                  ]
                : [
                    { role: "red1", scouterId: match.red1_scouter_id },
                    { role: "red2", scouterId: match.red2_scouter_id },
                    { role: "red3", scouterId: match.red3_scouter_id },
                    { role: "qualRed", scouterId: match.qual_red_scouter_id },
                    { role: "blue1", scouterId: match.blue1_scouter_id },
                    { role: "blue2", scouterId: match.blue2_scouter_id },
                    { role: "blue3", scouterId: match.blue3_scouter_id },
                    { role: "qualBlue", scouterId: match.qual_blue_scouter_id },
                  ];

            roleMapping.forEach(({ role, scouterId }) => {
              if (scouterId && profiles.has(scouterId)) {
                const profile = profiles.get(scouterId)!;
                assignments[role] = {
                  id: profile.id,
                  name: profile.name || "Unknown",
                  initials: (profile.name || "U")
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2),
                  avatar: profile.avatar_url || "",
                };
              }
            });
            return assignments;
          };

          matchAssignmentsMap.set(match.match_number, buildAssignments(1));
          matchAssignments2Map.set(match.match_number, buildAssignments(2));
        });

        setMatches((prevMatches) =>
          prevMatches.map((match) => ({
            ...match,
            assignments: matchAssignmentsMap.get(match.matchNumber) || {},
            assignments2: matchAssignments2Map.get(match.matchNumber) || {},
          }))
        );

        // Reset form
        setNewEventName("");
        setNewEventCode("");
        setNumQualMatches("");
        alert(`Event "${newEventName}" created with ${numMatches} matches!`);
      } else {
        alert(`Failed to create event: ${result.error}`);
      }
    } catch (error) {
      console.error("Error creating event:", error);
      alert("An error occurred while creating the event");
    } finally {
      setIsCreatingEvent(false);
    }
  };

  // One or two scouter slots per role cell; "All events" keeps the full two-slot grid.
  const scoutersPerRobot: 1 | 2 =
    selectedEvent === "all"
      ? 2
      : events.find((event) => event.id === selectedEvent)?.scouters_per_robot ?? 2;
  // Role columns are half as wide when each cell holds a single scouter.
  const roleColumnWidth = scoutersPerRobot === 2 ? "w-52 md:w-64" : "w-28 md:w-32";

  const getRoleHeaderColor = (role: Role) => {
    if (role.startsWith("red") || role === "qualRed") {
      return "bg-red-900/30 text-red-400";
    }
    return "bg-blue-900/30 text-blue-400";
  };

  const handleEventUpdate = useCallback(() => {
    void loadData();
  }, [loadData]);

  const handleSandboxEventDeleted = useCallback(() => {
    if (user?.id) setSelectedEvent(getDevEvent(user.id).id);
    void loadData();
  }, [user, loadData]);

  const assignmentEvents = devMode
    ? events.filter((event) => isDevEventId(event.id))
    : events;
  const assignmentMatches = devMode
    ? matches.filter((match) => isDevMatchId(match.matchId))
    : matches;

  return (
    <div className="min-h-screen bg-background my-5">
      <main className="container mx-auto p-4 md:p-6 max-w-[1600px]">
        {/* Header Section */}
        <div className="flex items-start justify-between mb-8">
          <div className="flex items-center gap-3">
            <DashboardHeader userName={userName} subtitles={MANAGER_SUBTITLES} />
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 mt-1"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                await loadData();
                setRefreshing(false);
              }}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            </Button>
          </div>
          <UserProfileMenu
            userName={userName}
            userInitials={userInitials}
            avatarUrl={avatarUrl}
          />
        </div>

        {/* Tabs for Navigation */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full overflow-x-scroll">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
            {/* Mobile: Dropdown Menu */}
            <div className="lg:hidden w-full">
              <Select
                value={activeTab}
                onValueChange={setActiveTab}
                onOpenChange={(open) => {
                  if (open) {
                    setTimeout(() => mobileTabMenuRef.current?.scrollTo(0, 0), 0);
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {activeTab === "assignments" && (
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4" />
                        Matches
                      </div>
                    )}
                    {activeTab === "rosters" && (
                      <div className="flex items-center gap-2">
                        <ListChecks className="h-4 w-4" />
                        Rosters
                      </div>
                    )}
                    {activeTab === "events" && (
                      <div className="flex items-center gap-2">
                        <Calendar className="h-4 w-4" />
                        Info
                      </div>
                    )}
                    {activeTab === "create" && (
                      <div className="flex items-center gap-2 overflow-x-hidden">
                        <PlusCircle className="h-4 w-4" />
                        New
                      </div>
                    )}
                    {activeTab === "pit" && (
                      <div className="flex items-center gap-2">
                        <Wrench className="h-4 w-4" />
                        Pits
                      </div>
                    )}
                    {activeTab === "data" && (
                      <div className="flex items-center gap-2">
                        <ClipboardList className="h-4 w-4" />
                        Data
                      </div>
                    )}
                    {activeTab === "points" && (
                      <div className="flex items-center gap-2">
                        <Coins className="h-4 w-4" />
                        Points
                      </div>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent ref={mobileTabMenuRef} position="popper" align="start">
                  <SelectItem value="assignments">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4" />
                      Matches
                    </div>
                  </SelectItem>
                  <SelectItem value="rosters">
                    <div className="flex items-center gap-2">
                      <ListChecks className="h-4 w-4" />
                      Rosters
                    </div>
                  </SelectItem>
                  <SelectItem value="events">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4" />
                      Info
                    </div>
                  </SelectItem>
                  <SelectItem value="create">
                    <div className="flex items-center gap-2">
                      <PlusCircle className="h-4 w-4" />
                      New
                    </div>
                  </SelectItem>
                  <SelectItem value="pit">
                    <div className="flex items-center gap-2">
                      <Wrench className="h-4 w-4" />
                      Pits
                    </div>
                  </SelectItem>
                  <SelectItem value="data">
                    <div className="flex items-center gap-2">
                      <ClipboardList className="h-4 w-4" />
                      Data
                    </div>
                  </SelectItem>
                  <SelectItem value="points">
                    <div className="flex items-center gap-2">
                      <Coins className="h-4 w-4" />
                      Points
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Desktop: Tab Buttons */}
            <TabsList className="hidden lg:grid w-full max-w-5xl grid-cols-7 gap-1">
              <TabsTrigger
                value="assignments"
                className="flex items-center justify-center gap-2"
              >
                <Users className="h-4 w-4" />
                Matches
              </TabsTrigger>
              <TabsTrigger value="rosters" className="flex items-center justify-center gap-2">
                <ListChecks className="h-4 w-4" />
                Rosters
              </TabsTrigger>
              <TabsTrigger value="events" className="flex items-center justify-center gap-2">
                <Calendar className="h-4 w-4" />
                Info
              </TabsTrigger>
              <TabsTrigger value="create" className="flex items-center justify-center gap-2">
                <PlusCircle className="h-4 w-4" />
                New
              </TabsTrigger>
              <TabsTrigger value="pit" className="flex items-center justify-center gap-2">
                <Wrench className="h-4 w-4" />
                Pits
              </TabsTrigger>
              <TabsTrigger value="data" className="flex items-center justify-center gap-2">
                <ClipboardList className="h-4 w-4" />
                Data
              </TabsTrigger>
              <TabsTrigger value="points" className="flex items-center justify-center gap-2">
                <Coins className="h-4 w-4" />
                Points
              </TabsTrigger>
            </TabsList>

            {/* Points are account-wide, so that tab lists every scout and has no event filter.
                Below lg the header stacks, so the selector is removed outright (no empty row
                above the tab content); on lg it only goes invisible so the tab bar doesn't shift. */}
            <div className={`items-center gap-2 ${activeTab === "points" ? "hidden lg:invisible lg:flex" : "flex"}`}>
              <span className="text-sm text-muted-foreground">Event:</span>
              <Select value={selectedEvent} onValueChange={(v) => {
                  setSelectedEvent(v);
                  const eventUsers = v === "all"
                    ? allScouts
                    : (assignmentEvents.find((event) => event.id === v)?.users ?? [])
                        .map((userId) => allScouts.find((scout) => scout.id === userId))
                        .filter((scout): scout is Profile => scout !== undefined);
                  setAvailableScouts([...new Map(eventUsers.map((scout) => [scout.id, scout])).values()]);
                }}>
                <SelectTrigger className="w-[200px]">
                  <SelectValue placeholder="Select event" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Events</SelectItem>
                  {assignmentEvents.map((event) => (
                    <SelectItem key={event.id} value={event.id}>
                      {event.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Match Assignments Tab */}
          <TabsContent value="assignments" className="mt-0">
            {/* Assignment Table */}
            <div className="rounded-lg border border-border bg-card">
              <div className="p-4 border-b border-border">
                <h2 className="text-2xl font-bold">Match Assignments</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Click the checkmark to assign a scout to a role
                </p>
              </div>

              {/* Bulk Apply Action Bar */}
              {selectedMatches.size > 0 && (
                <div className="p-3 bg-accent/50 border-b flex items-center justify-between">
                  <span className="text-sm">
                    {selectedMatches.size} match{selectedMatches.size !== 1 ? "es" : ""} selected
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={handleSendNotifications}
                    >
                      Send Notification
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedMatches(new Set())}
                    >
                      Clear Selection
                    </Button>
                    <Select onValueChange={handleQuickApplyToSelected}>
                      <SelectTrigger className="w-[200px]">
                        <SelectValue placeholder="Apply roster..." />
                      </SelectTrigger>
                      <SelectContent>
                        {rosters.map((roster) => (
                          <SelectItem key={roster.id} value={roster.id}>
                            {roster.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
              <div className="overflow-auto max-h-[70vh]">
                {/* Fixed layout so every role column gets the same width, rather
                    than ones with co-scouts (like Red 2) growing wider than the rest. */}
                <Table noWrapper className="table-fixed">
                  <TableHeader className="sticky top-0 bg-card z-20 shadow-sm">
                    <TableRow>
                      <TableHead className="w-12 border-r border-border [&:has([role=checkbox])]:pr-2">
                        <div className="flex items-center justify-center">
                          <Checkbox
                            checked={
                              selectedMatches.size === assignmentMatches.filter((m) => m.matchId).length &&
                              assignmentMatches.filter((m) => m.matchId).length > 0
                            }
                            onCheckedChange={handleToggleAllMatches}
                          />
                        </div>
                      </TableHead>
                      <TableHead className="w-14 md:w-16 text-center text-xs md:text-sm font-semibold border-r border-border">
                        Match
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "red1"
                        )}`}
                      >
                        Red 1
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "red2"
                        )}`}
                      >
                        Red 2
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "red3"
                        )}`}
                      >
                        Red 3
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "qualRed"
                        )}`}
                      >
                        Qual Red
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "blue1"
                        )}`}
                      >
                        Blue 1
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "blue2"
                        )}`}
                      >
                        Blue 2
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "blue3"
                        )}`}
                      >
                        Blue 3
                      </TableHead>
                      <TableHead
                        className={`${roleColumnWidth} text-xs md:text-sm font-semibold text-center ${getRoleHeaderColor(
                          "qualBlue"
                        )}`}
                      >
                        Qual Blue
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assignmentMatches.map((match) => (
                      <MatchRow
                        key={`${selectedEvent}-${match.matchNumber}`}
                        match={match}
                        roles={roles}
                        onOpenDialog={openAssignmentDialog}
                        onClearAssignment={handleClearAssignment}
                        completedSubmissions={completedSubmissions}
                        scoutingErrors={scoutingErrors}
                        validatedErrors={validatedErrors}
                        suspiciousSubmissions={suspiciousSubmissions}
                        onOpenScoutingError={openScoutingError}
                        actualScouters={actualScouters}
                        availableScouts={availableScouts}
                        cosmeticsMap={cosmeticsMap}
                        scoutersPerRobot={scoutersPerRobot}
                        isSelected={selectedMatches.has(match.matchId || "")}
                        onToggleSelect={handleToggleMatch}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          </TabsContent>

          {/* Rosters Tab */}
          <TabsContent value="rosters" className="mt-0">
            <RosterManagementTab
              selectedEvent={selectedEvent}
              events={events}
              availableScouts={availableScouts}
              rosters={rosters}
              matches={matches}
              selectedMatches={selectedMatches}
              devUserId={devMode ? user?.id : undefined}
              onRosterChange={() => {
                loadRosters();
                loadData(); // Reload match data to show updated assignments
              }}
            />
          </TabsContent>

          {/* Event Information Tab */}
          <TabsContent value="events" className="mt-0">
            <EventInformationTab
              selectedEvent={selectedEvent}
              events={events}
              matches={matches}
              availableScouts={availableScouts}
              allScouts={allScouts}
              cosmeticsMap={cosmeticsMap}
              devUserId={devMode ? user?.id : undefined}
              onEventUpdate={handleEventUpdate}
              onSandboxEventDeleted={handleSandboxEventDeleted}
            />
          </TabsContent>

          {/* Create Event Tab */}
          <TabsContent value="create" className="mt-0">
            <CreateEventTab
              newEventName={newEventName}
              setNewEventName={setNewEventName}
              newEventCode={newEventCode}
              setNewEventCode={setNewEventCode}
              numQualMatches={numQualMatches}
              setNumQualMatches={setNumQualMatches}
              isCreatingEvent={isCreatingEvent}
              onCreateEvent={handleCreateEvent}
            />
          </TabsContent>

          {/* Pit Scouting Tab */}
          <TabsContent value="pit" className="mt-0">
            <PitScoutingAssignmentsTab
              selectedEvent={selectedEvent}
              events={events}
              availableScouts={availableScouts}
            />
          </TabsContent>

          {/* Scouting Data Tab */}
          <TabsContent value="data" className="mt-0">
            <ScoutingDataTab selectedEvent={selectedEvent} events={events} onSubmissionsChanged={() => setSubmissionEdits((count) => count + 1)} />
          </TabsContent>

          {/* Points Economy Tab */}
          <TabsContent value="points" className="mt-0">
            <div className="max-w-2xl space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Set Points</h2>
                <p className="text-sm text-muted-foreground">
                  Select a scouter and set their point balance.
                </p>
              </div>

              <div className="space-y-3">
                <label className="text-sm font-medium">Scouts</label>
                <Input
                  value={pointScoutSearch}
                  onChange={(event) => setPointScoutSearch(event.target.value)}
                  placeholder="Search scouts..."
                  aria-label="Search scouts"
                />
                <div className="grid max-h-[45vh] grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2">
                  {[...allScouts]
                    .filter((scout) => `${scout.name || ""} ${scout.role}`.toLowerCase().includes(pointScoutSearch.trim().toLowerCase()))
                    .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
                    .map((scout) => {
                      const initials = (scout.name || "U")
                        .split(" ")
                        .map((part) => part[0])
                        .join("")
                        .toUpperCase()
                        .slice(0, 2);
                      const selected = selectedPointScoutId === scout.id;

                      return (
                        <label
                          key={scout.id}
                          className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors ${
                            selected ? "border-primary bg-primary/10" : "border-border hover:bg-accent/50"
                          }`}
                        >
                          <Checkbox
                            checked={selected}
                            className="rounded-full"
                            onCheckedChange={() => setSelectedPointScoutId(selected ? "" : scout.id)}
                            disabled={awardSetLoading}
                            aria-label={`Select ${scout.name || "scout"}`}
                          />
                          <CosmeticAvatar
                            initials={initials}
                            avatarUrl={scout.avatar_url}
                            equippedCosmetics={cosmeticsMap[scout.id]}
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium">{scout.name || "Unknown"}</p>
                            <p className="text-sm capitalize text-muted-foreground">
                              {scout.role} · {pointsMap[scout.id] ?? 0} pts
                            </p>
                          </div>
                        </label>
                      );
                    })}
                </div>

                {/* Amount input */}
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Point balance</label>
                  <div className="flex items-center gap-2">
                    <Coins className="w-4 h-4 text-yellow-500 shrink-0" />
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="e.g. 50"
                      value={awardAmount}
                      onChange={(e) => setAwardAmount(e.target.value)}
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  </div>
                </div>

                <Button
                  disabled={!selectedPointScoutId || !awardAmount || awardSetLoading}
                  onClick={async () => {
                    if (!selectedPointScoutId || !awardAmount) return;
                    setAwardSetLoading(true);
                    const targetPoints = Number(awardAmount);
                    const result = await awardPoints(
                      selectedPointScoutId,
                      targetPoints - (pointsMap[selectedPointScoutId] ?? 0)
                    );
                    if (!result.success) {
                      toast({
                        title: "Failed to set points",
                        description: result.error ?? "Unknown error.",
                        variant: "destructive",
                      });
                    } else {
                      setPointsMap((current) => {
                        const next = { ...current };
                        next[selectedPointScoutId] = targetPoints;
                        return next;
                      });
                      const scout = allScouts.find((item) => item.id === selectedPointScoutId);
                      toast({
                        title: "Points set",
                        description: `Set ${scout?.name ?? "scout"}'s points to ${targetPoints}.`,
                      });
                      setAwardAmount("");
                      setSelectedPointScoutId("");
                    }
                    setAwardSetLoading(false);
                  }}
                >
                  {awardSetLoading ? "Setting..." : "Set Points"}
                </Button>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <ScoutingErrorDialog
          target={errorCell}
          onOpenChange={(open) => { if (!open) setErrorCell(null); }}
          availableScouts={availableScouts}
          cosmeticsMap={cosmeticsMap}
          onAssignRescout={handleAssignRescout}
          validated={!!errorCell && validatedErrors.has(`${errorCell.matchId}:${errorCell.role}:${errorCell.scouterId}`)}
          onSetValidated={handleSetErrorValidated}
        />

        {/* Assignment Dialog */}
        <ScoutAssignmentDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          availableScouts={availableScouts}
          onAssignScout={handleAssignScout}
          cosmeticsMap={cosmeticsMap}
          matchRange={selectedCell ? { from: selectedCell.matchNumber, numbers: matchNumbers } : undefined}
        />
      </main>
    </div>
  );
}
