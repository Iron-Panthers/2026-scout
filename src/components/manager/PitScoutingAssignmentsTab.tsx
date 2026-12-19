import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, X, Pencil, Trash2, AlertTriangle, RotateCcw, UserPlus } from "lucide-react";
import { PitMap } from "@/components/PitMap";
import { getEventTeams, type TBATeamSimple } from "@/lib/blueAlliance";
import {
  getPitAssignmentsForEvent,
  upsertPitAssignment,
  removePitAssignment,
} from "@/lib/pitScoutingAssignments";
import { getPitScoutingByEvent } from "@/lib/pitScouting";
import { RescoutConfig } from "@/components/manager/RescoutConfig";
import { ScoutAssignmentDialog } from "@/components/manager/ScoutAssignmentDialog";
import { RecursiveJsonEditor } from "@/components/RecursiveJsonEditor";
import { useToast } from "@/hooks/use-toast";
import type { Event, Profile, PitScoutingAssignment } from "@/types";
import type { PitScoutingSubmission } from "@/types/pitScouting";
import { PhotoUpload } from "../PhotoUpload";
import { useAuth } from "@/contexts/AuthContext";
import {
  getDevPitAssignments,
  getDevTeams,
  deleteDevPitSubmission,
  isDevEventId,
  isDevPitSubmissionId,
  updateDevPitSubmission,
  removeDevPitAssignment,
  setDevPitAssignment,
} from "@/lib/devMode";
import { uploadPitPhoto } from "@/lib/photoUpload";
import { eventBBots, withBBotNames } from "@/lib/bbots";

interface PitScoutingAssignmentsTabProps {
  selectedEvent: string;
  events: Event[];
  availableScouts: Profile[];
}

export function PitScoutingAssignmentsTab({
  selectedEvent,
  events,
  availableScouts,
}: PitScoutingAssignmentsTabProps) {
  const { toast } = useToast();
  const { user, profile, loading } = useAuth();
  const [teams, setTeams] = useState<TBATeamSimple[]>([]);
  const [assignments, setAssignments] = useState<PitScoutingAssignment[]>([]);
  const [submissions, setSubmissions] = useState<PitScoutingSubmission[]>([]);
  const [submittedTeams, setSubmittedTeams] = useState<Map<number, string>>(new Map());
  const [loadingTeams, setLoadingTeams] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [assigningTeam, setAssigningTeam] = useState<number | null>(null);
  // Rescout flow: the team being configured, then the chosen fields until a scouter is picked.
  const [rescoutTeam, setRescoutTeam] = useState<number | null>(null);
  const [rescoutFields, setRescoutFields] = useState<string[] | null>(null);
  const [editPhoto, setEditPhoto] = useState<File | null>(null);
  
  // Edit state
  const [editTarget, setEditTarget] = useState<PitScoutingSubmission | null>(null);
  const [editData, setEditData] = useState<Record<string, unknown>>({});
  const [editConfirming, setEditConfirming] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Delete state
  const [deleteTarget, setDeleteTarget] = useState<PitScoutingSubmission | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const currentEvent = events.find((e) => e.id === selectedEvent);
  const isAllEvents = selectedEvent === "all";

  const loadData = useCallback(async () => {
    if (!currentEvent?.id) return;

    // Sandbox events live in localStorage: the fake team pool, with its own assignments.
    if (user?.id && isDevEventId(currentEvent.id)) {
      setTeams(
        getDevTeams(user.id)
          .map((team) => ({ ...team, city: null, state_prov: null }))
          .sort((a, b) => a.team_number - b.team_number)
      );
      setAssignments(getDevPitAssignments(user.id, currentEvent.id));
      const devSubmissions = await getPitScoutingByEvent(currentEvent.id, user.id);
      setSubmissions(devSubmissions);
      setSubmittedTeams(new Map(devSubmissions.map((s) => [s.team_num, s.scouter_name])));
      return;
    }

    setLoadingTeams(true);
    try {
      const [teamsData, assignmentsData, submissionsData] = await Promise.all([
        currentEvent.event_code
          ? getEventTeams(currentEvent.event_code)
          : Promise.resolve([]),
        getPitAssignmentsForEvent(currentEvent.id),
        getPitScoutingByEvent(currentEvent.id),
      ]);

      // Sort teams by team number; converted demo numbers go by their main team's name
      const sorted = withBBotNames(teamsData, eventBBots(currentEvent)).sort(
        (a, b) => a.team_number - b.team_number
      );
      setTeams(sorted);
      setAssignments(assignmentsData);
      setSubmissions(submissionsData);
      setSubmittedTeams(new Map(submissionsData.map((s) => [s.team_num, s.scouter_name])));
    } finally {
      setLoadingTeams(false);
    }
  }, [currentEvent?.id, currentEvent?.event_code, user?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Realtime: reload when submissions or assignments change
  useEffect(() => {
    if (!currentEvent?.id) return;

    const channel = supabase
      .channel(`pit-manager-${currentEvent.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "pit_scouting_submissions" }, loadData)
      .on("postgres_changes", { event: "*", schema: "public", table: "pit_scouting_assignments" }, loadData)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [currentEvent?.id, loadData]);

  const openAssignDialog = (teamNumber: number) => {
    setAssigningTeam(teamNumber);
    setDialogOpen(true);
  };

  const handleAssignScout = async (profile: Profile) => {
    if (assigningTeam === null || !currentEvent?.id) return;

    setDialogOpen(false);
    const teamNumber = assigningTeam;
    const fields = rescoutFields;
    setAssigningTeam(null);
    setRescoutFields(null);
    setRescoutTeam(null);

    // Optimistic update
    setAssignments((prev) => {
      const existing = prev.find((a) => a.team_number === teamNumber);
      if (existing) {
        return prev.map((a) =>
          a.team_number === teamNumber
            ? { ...a, scouter_id: profile.id, rescout_fields: fields }
            : a
        );
      }
      return [
        ...prev,
        {
          id: "optimistic",
          event_id: currentEvent.id,
          team_number: teamNumber,
          scouter_id: profile.id,
          rescout_fields: fields,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];
    });

    let success: boolean;
    if (user?.id && isDevEventId(currentEvent.id)) {
      setDevPitAssignment(user.id, currentEvent.id, teamNumber, profile.id, fields);
      success = true;
    } else {
      success = await upsertPitAssignment(currentEvent.id, teamNumber, profile.id, fields);
    }

    if (!success) {
      toast({
        title: "Assignment Failed",
        description: "Could not assign scout",
        variant: "destructive",
      });
      // Reload to revert to accurate state after failure
      loadData();
    }
    // On success, the realtime subscription fires loadData() to confirm
    // with real IDs — no explicit reload needed here
  };

  const handleClearAssignment = async (teamNumber: number) => {
    if (!currentEvent?.id) return;

    // Optimistic update
    setAssignments((prev) =>
      prev.filter((a) => a.team_number !== teamNumber)
    );

    let success: boolean;
    if (user?.id && isDevEventId(currentEvent.id)) {
      removeDevPitAssignment(user.id, currentEvent.id, teamNumber);
      success = true;
    } else {
      success = await removePitAssignment(currentEvent.id, teamNumber);
    }

    if (!success) {
      toast({
        title: "Clear Failed",
        description: "Could not remove assignment",
        variant: "destructive",
      });
      loadData();
    }
  };

  // Edit handlers
  const handleEditClick = (teamNumber: number) => {
    const submission = submissions.find((s) => s.team_num === teamNumber);
    if (!submission) return;
    setEditTarget(submission);
    setEditData(submission.pit_data);
    setEditConfirming(false);
  };

  const handleEditConfirm = async () => {
    if (!editTarget) return;
    setIsSaving(true);
    try {
      let photoUrl: string | null = null;
      if (editPhoto !== null) {
        console.log(user, profile, loading, editPhoto)
        if (!user) throw new Error("Not signed in");

        const { publicUrl } = await uploadPitPhoto(editPhoto, user.id, events.find(e => e.id === selectedEvent)?.event_code || "", editTarget.team_num);
        photoUrl = publicUrl;
      }

      const updates = photoUrl !== null ? { pit_data: editData, photo_url: photoUrl } : { pit_data: editData };
      if (user?.id && isDevPitSubmissionId(editTarget.id)) {
        updateDevPitSubmission(user.id, editTarget.id, updates);
      } else {
        const { error } = await supabase
          .from("pit_scouting_submissions")
          .update(updates)
          .eq("id", editTarget.id);

        if (error) throw error;
      }

      toast({
        title: "Saved",
        description: `Pit scouting data updated for team ${editTarget.team_num}.`,
      });
      setEditTarget(null);
      setEditConfirming(false);
      loadData();
    } catch (error) {
      console.error("Error updating pit scouting:", error);
      toast({
        title: "Save Failed",
        description: "Could not update this submission",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Delete handlers
  const handleDeleteClick = (teamNumber: number) => {
    const submission = submissions.find((s) => s.team_num === teamNumber);
    if (!submission) return;
    setDeleteTarget(submission);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (user?.id && isDevPitSubmissionId(deleteTarget.id)) {
        deleteDevPitSubmission(user.id, deleteTarget.id);
      } else {
        const { error } = await supabase
          .from("pit_scouting_submissions")
          .delete()
          .eq("id", deleteTarget.id);

        if (error) throw error;
      }

      toast({
        title: "Deleted",
        description: `Pit scouting submission for team ${deleteTarget.team_num} has been permanently deleted.`,
      });
      setDeleteTarget(null);
      loadData();
    } catch (error) {
      console.error("Error deleting pit scouting:", error);
      toast({
        title: "Delete Failed",
        description: "Could not delete this submission",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const getAssignedScout = (teamNumber: number): Profile | undefined => {
    const assignment = assignments.find((a) => a.team_number === teamNumber);
    if (!assignment?.scouter_id) return undefined;
    return availableScouts.find((s) => s.id === assignment.scouter_id);
  };

  // Same rule as the scouter's dashboard: an assignment on an already-scouted team is a
  // pending rescout only if it was made after the latest submission.
  const hasPendingRescout = (teamNumber: number): boolean => {
    const assignment = assignments.find((a) => a.team_number === teamNumber);
    const submission = submissions.find((s) => s.team_num === teamNumber);
    return !!assignment?.scouter_id && !!submission && assignment.updated_at > submission.updated_at;
  };

  // Scouts' names by id, for who a team's assigned to
  const scoutNames = new Map(availableScouts.map((scout) => [scout.id, scout.name || "Unknown"]));

  // A team's buttons in its popup: assign (or reassign, or take off) a scout until it's scouted;
  // after that, assign a rescout, edit or delete the submission (or call off a pending rescout)
  const teamActions = (teamNumber: number) => {
    const isSubmitted = submittedTeams.has(teamNumber);
    const scout = getAssignedScout(teamNumber);
    const small = "h-7 px-2 text-xs";
    if (!isSubmitted) {
      return (
        <>
          <Button size="sm" className={small} onClick={() => openAssignDialog(teamNumber)}>
            <UserPlus className="mr-1 h-3.5 w-3.5" />
            {scout ? "Reassign" : "Assign"}
          </Button>
          {scout && (
            <Button size="sm" variant="outline" className={small} onClick={() => handleClearAssignment(teamNumber)}>
              <X className="mr-1 h-3.5 w-3.5" />
              Unassign
            </Button>
          )}
        </>
      );
    }
    return (
      <>
        <Button
          size="sm"
          variant="outline"
          className={`${small} border-yellow-600/50 text-yellow-600 hover:bg-yellow-500/10 dark:text-yellow-400`}
          onClick={() => setRescoutTeam(teamNumber)}
        >
          <RotateCcw className="mr-1 h-3.5 w-3.5" />
          Assign rescout
        </Button>
        {scout && hasPendingRescout(teamNumber) && (
          <Button size="sm" variant="outline" className={small} onClick={() => handleClearAssignment(teamNumber)}>
            <X className="mr-1 h-3.5 w-3.5" />
            Cancel rescout
          </Button>
        )}
        <Button size="sm" variant="outline" className={small} onClick={() => handleEditClick(teamNumber)}>
          <Pencil className="mr-1 h-3.5 w-3.5" />
          Edit
        </Button>
        <Button size="sm" variant="outline" className={`${small} text-destructive hover:text-destructive`} onClick={() => handleDeleteClick(teamNumber)}>
          <Trash2 className="mr-1 h-3.5 w-3.5" />
          Delete
        </Button>
      </>
    );
  };

  if (isAllEvents) {
    return (
      <div className="rounded-lg border border-border bg-card p-8 text-center">
        <p className="text-muted-foreground">
          Select a specific event to manage pit scouting assignments.
        </p>
      </div>
    );
  }

  if (!currentEvent?.event_code) {
    return (
      <div className="rounded-lg border border-border bg-card p-8 text-center">
        <p className="text-muted-foreground">
          This event does not have a TBA event code. Add one in Event
          Information to load teams.
        </p>
      </div>
    );
  }

  if (rescoutTeam !== null && rescoutFields === null) {
    return (
      <RescoutConfig
        teamNumber={rescoutTeam}
        submission={submissions.find((s) => s.team_num === rescoutTeam)}
        onCancel={() => setRescoutTeam(null)}
        onContinue={(fields) => {
          setRescoutFields(fields);
          openAssignDialog(rescoutTeam);
        }}
      />
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="p-4 border-b border-border flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Pit Scouting Assignments</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Hover a team on the map (or tap it) to assign, rescout, edit or delete at {currentEvent.name}
            {teams.length > 0 && (
              <span className="ml-2 text-green-400 font-medium">
                — {submittedTeams.size}/{teams.length} submitted
              </span>
            )}
          </p>
        </div>
        {loadingTeams && (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        )}
      </div>

      {/* The pit map: hover (or tap) a team for who's on it and what can be done */}
      <div className="p-4">
        {currentEvent.scouting_map_url ? (
          <PitMap
            event={currentEvent}
            userId={user?.id}
            devUserId={user?.id && isDevEventId(currentEvent.id) ? user.id : undefined}
            scoutNames={scoutNames}
            renderActions={teamActions}
            highlightTeam={assigningTeam ?? editTarget?.team_num ?? deleteTarget?.team_num ?? null}
          />
        ) : (
          <div className="flex aspect-video items-center justify-center rounded-lg border-2 border-dashed border-border bg-muted p-6 text-center">
            <p className="text-muted-foreground">
              No pit map yet. Upload one in Event Information to manage pit scouting here.
            </p>
          </div>
        )}
      </div>

      <ScoutAssignmentDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setAssigningTeam(null);
            // Dismissed without picking a scouter: back to the rescout config page.
            setRescoutFields(null);
          }
        }}
        availableScouts={availableScouts}
        onAssignScout={handleAssignScout}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Delete Pit Scouting Submission?
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                <p>
                  You are about to permanently delete the pit scouting submission for{" "}
                  <strong className="text-foreground">
                    Team {deleteTarget?.team_num}
                  </strong>{" "}
                  submitted by{" "}
                  <strong className="text-foreground">
                    {deleteTarget?.scouter_name ?? "Unknown"}
                  </strong>
                  .
                </p>
                <p className="text-destructive font-medium">
                  This action cannot be undone and will remove the data from the database
                  immediately.
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteConfirm} disabled={isDeleting}>
              {isDeleting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Deleting…
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4 mr-2" />
                  Delete Permanently
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog
        open={!!editTarget}
        onOpenChange={(open) => {
          if (!open) {
            setEditTarget(null);
            setEditConfirming(false);
          }
        }}
      >
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              {editConfirming ? "Confirm Save" : "Edit Pit Scouting Data"}
            </DialogTitle>
            <DialogDescription>
              {editConfirming ? (
                <>
                  Confirm changes to pit scouting for{" "}
                  <strong>Team {editTarget?.team_num}</strong>. This will
                  overwrite the existing data immediately.
                </>
              ) : (
                <>
                  Team {editTarget?.team_num}
                  {editTarget?.scouter_name && (
                    <> · Submitted by {editTarget.scouter_name}</>
                  )}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {!editConfirming && (
            <div className="overflow-y-auto overflow-x-hidden max-h-[60vh] border border-border rounded-md px-5 pt-8 pb-5">
              <RecursiveJsonEditor
                value={editData}
                onChange={(newVal) => setEditData(newVal as Record<string, unknown>)}
              />
              <PhotoUpload
                onPhotoSelected={setEditPhoto}
                onPhotoCleared={() => setEditPhoto(null)}
                disabled={false}
              />
            </div>
          )}

          {editConfirming && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4">
              <p className="text-sm text-destructive font-medium flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                This will overwrite the existing pit scouting data. This action cannot be undone.
              </p>
            </div>
          )}

          <DialogFooter>
            {editConfirming ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => setEditConfirming(false)}
                  disabled={isSaving}
                >
                  Back to Edit
                </Button>
                <Button onClick={handleEditConfirm} disabled={isSaving}>
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    "Confirm Save"
                  )}
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setEditTarget(null)}>
                  Cancel
                </Button>
                <Button onClick={() => setEditConfirming(true)}>Save Changes</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
