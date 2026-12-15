import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import CosmeticAvatar from "@/components/CosmeticAvatar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PlusCircle, Edit, Trash2, Play } from "lucide-react";
import { RosterDialog } from "./RosterDialog";
import { ApplyRosterDialog } from "./ApplyRosterDialog";
import { deleteRoster, applyRosterToMatches } from "@/lib/rosters";
import { applyDevRosterToMatches, deleteDevRoster, isDevEventId } from "@/lib/devMode";
import type { Roster, Profile, Event, MatchAssignment } from "@/types";

interface RosterManagementTabProps {
  selectedEvent: string;
  events: Event[];
  availableScouts: Profile[];
  rosters: Roster[];
  matches: MatchAssignment[];
  selectedMatches: Set<string>;
  devUserId?: string;
  onRosterChange: () => void;
}

export function RosterManagementTab({
  selectedEvent,
  events,
  availableScouts,
  rosters,
  matches,
  selectedMatches,
  devUserId,
  onRosterChange,
}: RosterManagementTabProps) {
  const [rosterDialogOpen, setRosterDialogOpen] = useState(false);
  const [applyDialogOpen, setApplyDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [selectedRoster, setSelectedRoster] = useState<Roster | null>(null);

  const currentEvent = events.find((e) => e.id === selectedEvent);

  const handleCreateNew = () => {
    setSelectedRoster(null);
    setDialogMode("create");
    setRosterDialogOpen(true);
  };

  const handleEdit = (roster: Roster) => {
    setSelectedRoster(roster);
    setDialogMode("edit");
    setRosterDialogOpen(true);
  };

  const handleApply = (roster: Roster) => {
    setSelectedRoster(roster);
    setApplyDialogOpen(true);
  };

  const handleDeleteClick = (roster: Roster) => {
    setSelectedRoster(roster);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!selectedRoster) return;

    const success = devUserId && isDevEventId(selectedEvent)
      ? deleteDevRoster(devUserId, selectedRoster.id)
      : (await deleteRoster(selectedRoster.id)).success;
    if (success) {
      onRosterChange();
    } else {
      alert("Failed to delete roster");
    }
    setDeleteDialogOpen(false);
    setSelectedRoster(null);
  };

  const handleApplyRoster = async (matchIds: string[]) => {
    if (!selectedRoster) return;

    const result = devUserId && isDevEventId(selectedEvent)
      ? applyDevRosterToMatches(devUserId, selectedRoster.id, matchIds)
      : await applyRosterToMatches(selectedRoster.id, matchIds);
    if (result.success) {
      onRosterChange(); // Refresh to show updated assignments
    } else {
      throw new Error(result.error || "Failed to apply roster");
    }
  };

  // Get scout initials by ID
  const getScoutInitials = (scouterId: string | null): string => {
    if (!scouterId) return "?";
    const scout = availableScouts.find((s) => s.id === scouterId);
    if (!scout || !scout.name) return "?";

    return scout.name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  if (selectedEvent === "all") {
    return (
      <div className="rounded-lg border border-border bg-card p-8 text-center">
        <p className="text-muted-foreground">
          Please select a specific event to manage rosters.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-lg border border-border bg-card">
        <div className="p-4 md:p-6 border-b border-border flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold">Roster Management</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Create and manage scout assignment templates for{" "}
              {currentEvent?.name || "this event"}
            </p>
          </div>
          <Button onClick={handleCreateNew}>
            <PlusCircle className="h-4 w-4 mr-2" />
            Create Roster
          </Button>
        </div>

        {/* Roster Cards Grid */}
        <div className="p-4 md:p-6">
          {rosters.length === 0 ? (
            <div className="flex min-h-48 items-center justify-center py-12 text-center">
              <p className="max-w-md text-muted-foreground">
                No rosters created yet. Create your first roster to save scout
                assignment templates.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {rosters.map((roster) => (
                <Card key={roster.id} className="hover:border-primary/50 transition-colors">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg">{roster.name}</CardTitle>
                    {roster.description && (
                      <CardDescription className="text-xs">
                        {roster.description}
                      </CardDescription>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {/* Scout Avatars Preview — primary + co-scout per role */}
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-muted-foreground">
                        Assignments:
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        {(
                          [
                            { label: "R1", color: "red", primary: roster.red1_scouter_id, secondary: roster.red1_scouter_id_2 },
                            { label: "R2", color: "red", primary: roster.red2_scouter_id, secondary: roster.red2_scouter_id_2 },
                            { label: "R3", color: "red", primary: roster.red3_scouter_id, secondary: roster.red3_scouter_id_2 },
                            { label: "QR", color: "red", primary: roster.qual_red_scouter_id, secondary: roster.qual_red_scouter_id_2 },
                            { label: "B1", color: "blue", primary: roster.blue1_scouter_id, secondary: roster.blue1_scouter_id_2 },
                            { label: "B2", color: "blue", primary: roster.blue2_scouter_id, secondary: roster.blue2_scouter_id_2 },
                            { label: "B3", color: "blue", primary: roster.blue3_scouter_id, secondary: roster.blue3_scouter_id_2 },
                            { label: "QB", color: "blue", primary: roster.qual_blue_scouter_id, secondary: roster.qual_blue_scouter_id_2 },
                          ] as const
                        ).map(({ label, color, primary, secondary }) => (
                          <div key={label} className="space-y-1">
                            {/* Each scout's own profile picture (just the picture), ringed in the
                                alliance's colour; an empty slot is a "?" */}
                            <div className="flex -space-x-1.5">
                              {[primary, secondary].map((scouterId, slot) => {
                                if (slot === 1 && !scouterId) return null;
                                const scout = scouterId ? availableScouts.find((each) => each.id === scouterId) : undefined;
                                const ring = color === "red" ? "ring-red-500/60" : "ring-blue-500/60";
                                return scout ? (
                                  <CosmeticAvatar
                                    key={slot}
                                    avatarUrl={scout.avatar_url}
                                    initials={getScoutInitials(scouterId)}
                                    size="sm"
                                    lowPower
                                    className={`h-7 w-7 rounded-full ring-2 ${ring}`}
                                  />
                                ) : (
                                  <Avatar key={slot} className={`h-7 w-7 border border-background ${color === "red" ? "bg-red-900/30" : "bg-blue-900/30"}`}>
                                    <AvatarFallback className={`text-[9px] ${color === "red" ? "text-red-400" : "text-blue-400"}`}>?</AvatarFallback>
                                  </Avatar>
                                );
                              })}
                            </div>
                            <div className="text-[9px] text-muted-foreground">{label}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => handleApply(roster)}
                      >
                        <Play className="h-3 w-3 mr-1" />
                        Apply
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleEdit(roster)}
                      >
                        <Edit className="h-3 w-3" />
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeleteClick(roster)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Roster Dialog */}
      <RosterDialog
        open={rosterDialogOpen}
        onOpenChange={setRosterDialogOpen}
        mode={dialogMode}
        roster={selectedRoster}
        eventId={selectedEvent}
        devUserId={devUserId}
        availableScouts={availableScouts}
        matches={matches}
        onSave={onRosterChange}
      />

      {/* Apply Roster Dialog */}
      <ApplyRosterDialog
        open={applyDialogOpen}
        onOpenChange={setApplyDialogOpen}
        roster={selectedRoster}
        availableScouts={availableScouts}
        matches={matches}
        selectedMatches={selectedMatches}
        onApply={handleApplyRoster}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Roster</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete "{selectedRoster?.name}"? This
              action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteConfirm}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
