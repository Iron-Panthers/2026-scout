import { useState, useEffect, useRef } from "react";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, RefreshCw } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useDevMode } from "@/contexts/DevModeContext";
import { useToast } from "@/hooks/use-toast";
import { getActiveEvent } from "@/lib/matches";
import { getDevEvent, getDevPitAssignments, isDevEventId, removeDevPitAssignment } from "@/lib/devMode";
import {
  PIT_PHOTO_FIELD,
  isQuestionAsked,
  pitScoutingQuestions,
  questionLabel,
  withoutUnaskedAnswers,
} from "@/config/pitScoutingConfig";
import type { PitScoutingQuestion } from "@/config/pitScoutingConfig";
import type { Event } from "@/types";
import type { PitScoutingSubmission } from "@/types/pitScouting";
import { PhotoUpload } from "@/components/PhotoUpload";
import { PitMap } from "@/components/PitMap";
import { RecursiveJsonEditor } from "@/components/RecursiveJsonEditor";
import { uploadPitPhoto } from "@/lib/photoUpload";
import {
  submitPitScouting,
  hasExistingPitScouting,
  updatePitScouting,
  getPitScoutingForTeamAtEvent,
} from "@/lib/pitScouting";
import { getPitAssignment, removePitAssignment } from "@/lib/pitScoutingAssignments";
import { claimPitTeam, PIT_CLAIM_RENEW_MS, releasePitTeam } from "@/lib/pitClaims";

export default function PitScouting() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, profile } = useAuth();
  const { devMode } = useDevMode();
  const { toast } = useToast();

  const rescoutMode = searchParams.get("rescout") === "true";
  // Only managers edit a team's pit scouting straight from here; anyone else only through a rescout
  // a manager assigned them
  const isManager = !!profile && (profile.is_manager || profile.role === "manager" || profile.role === "admin");
  // A team someone (not a manager) tried to scout that's already done: told so, with the number cleared
  const [alreadyScoutedTeam, setAlreadyScoutedTeam] = useState<string | null>(null);

  // Shared state
  const [scouterName, setScouterName] = useState("");
  const [teamNumber, setTeamNumber] = useState("");
  const [teamNumberLocked, setTeamNumberLocked] = useState(false);
  const [activeEvent, setActiveEvent] = useState<Event | null>(null);
  const [loadingEvent, setLoadingEvent] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Normal mode state
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);

  // Rescout mode state
  const [existingSubmission, setExistingSubmission] =
    useState<PitScoutingSubmission | null>(null);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [pitDataEdit, setPitDataEdit] = useState<Record<string, any>>({});
  const [newPhoto, setNewPhoto] = useState<File | null>(null);
  const [replacePhoto, setReplacePhoto] = useState(false);
  // Fields a manager's targeted rescout asks for (question ids / "photo"); null means edit the whole entry.
  const [rescoutFields, setRescoutFields] = useState<string[] | null>(null);

  // Debounce ref for duplicate check
  const duplicateCheckTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The assignment for a team, if it's this scout's own (a rescout they're to do)
  const ownAssignment = async (eventId: string, teamNum: number) => {
    const assignment = isDevEventId(eventId) && user?.id
      ? getDevPitAssignments(user.id, eventId).find((a) => a.team_number === teamNum) ?? null
      : await getPitAssignment(eventId, teamNum);
    return assignment && assignment.scouter_id === user?.id ? assignment : null;
  };

  // Not a manager, on a team that's already scouted (and not theirs to rescout): say so, and start
  // over on a blank team number (leaving the edit screen if that's where they were)
  const turnAwayScoutedTeam = (team: string) => {
    setAlreadyScoutedTeam(team);
    setTeamNumber("");
    setTeamNumberLocked(false);
    setExistingSubmission(null);
    if (searchParams.size) navigate("/pit-scouting", { replace: true });
  };

  useEffect(() => {
    let mounted = true;
    const loadActiveEvent = async () => {
      if (devMode && user?.id) {
        setActiveEvent(getDevEvent(user.id));
        setLoadingEvent(false);
        return;
      }

      const event = await getActiveEvent();
      if (!mounted) return;
      setActiveEvent(event);
      setLoadingEvent(false);
    };
    void loadActiveEvent();
    return () => {
      mounted = false;
    };
  }, [devMode, user?.id]);

  // Auto-fill from URL params
  useEffect(() => {
    const teamParam = searchParams.get("team");
    if (teamParam) {
      setTeamNumber(teamParam);
      setTeamNumberLocked(true);
    }
    const name = profile?.name || user?.user_metadata?.name;
    if (name) {
      setScouterName(name);
    }
  }, [searchParams, user, profile]);

  // Auto-redirect to rescout mode when team is locked and already has data (a manager, or a scout
  // with that team's rescout); anyone else is told it's done
  useEffect(() => {
    if (rescoutMode || !teamNumberLocked || !teamNumber || !activeEvent || !profile) return;
    const teamNum = Number(teamNumber);
    if (!teamNum || teamNum <= 0) return;

    getPitScoutingForTeamAtEvent(teamNum, activeEvent.id, user?.id).then(async (sub) => {
      if (!sub) return;
      if (isManager || (await ownAssignment(activeEvent.id, teamNum))) {
        navigate(`/pit-scouting?team=${teamNumber}&rescout=true`, { replace: true });
      } else {
        turnAwayScoutedTeam(teamNumber);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rescoutMode, teamNumberLocked, teamNumber, activeEvent, navigate, profile, isManager]);

  // Load existing submission in rescout mode
  useEffect(() => {
    if (!rescoutMode || !teamNumber || !activeEvent) return;
    const teamNum = Number(teamNumber);
    if (!teamNum || teamNum <= 0) return;

    setLoadingExisting(true);
    const assignmentPromise = isDevEventId(activeEvent.id) && user?.id
      ? Promise.resolve(getDevPitAssignments(user.id, activeEvent.id).find((a) => a.team_number === teamNum) ?? null)
      : getPitAssignment(activeEvent.id, teamNum);
    Promise.all([getPitScoutingForTeamAtEvent(teamNum, activeEvent.id, user?.id), assignmentPromise]).then(([sub, assignment]) => {
      // Editing is for managers, or the scout a rescout of this team is assigned to
      if (sub && profile && !isManager && assignment?.scouter_id !== user?.id) {
        setLoadingExisting(false);
        turnAwayScoutedTeam(teamNumber);
        return;
      }
      setExistingSubmission(sub);
      if (sub?.pit_data) {
        setPitDataEdit({ ...sub.pit_data });
        setFormData({ ...sub.pit_data });
      }
      setRescoutFields(assignment?.rescout_fields ?? null);
      setLoadingExisting(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rescoutMode, teamNumber, activeEvent, profile, isManager]);

  // Duplicate detection for normal mode (debounced)
  useEffect(() => {
    if (rescoutMode || !activeEvent || teamNumberLocked) return;
    const teamNum = Number(teamNumber);
    if (!teamNum || teamNum <= 0) return;

    if (duplicateCheckTimer.current) clearTimeout(duplicateCheckTimer.current);
    duplicateCheckTimer.current = setTimeout(async () => {
      const existing = await getPitScoutingForTeamAtEvent(teamNum, activeEvent.id, user?.id);
      if (!existing) return;
      if (isManager) setDuplicateDialogOpen(true);
      else if (await ownAssignment(activeEvent.id, teamNum)) navigate(`/pit-scouting?team=${teamNum}&rescout=true`);
      else turnAwayScoutedTeam(String(teamNum));
    }, 600);

    return () => {
      if (duplicateCheckTimer.current) clearTimeout(duplicateCheckTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamNumber, activeEvent, rescoutMode, teamNumberLocked, isManager]);

  // Whether the team number was just set by tapping the map (claimed at once) rather than typed
  const pickedOnMap = useRef(false);

  // The team picked (tapped on the map or typed in) is claimed for this scout, so it shows yellow on
  // everyone's map while they scout it; renewed while the page is open, let go when the number's
  // cleared or the page is left (and by the server once it's submitted)
  useEffect(() => {
    const eventId = activeEvent?.id;
    if (rescoutMode || !eventId || !user?.id || isDevEventId(eventId)) return;
    const team = Number(teamNumber);
    if (!team || team <= 0) {
      void releasePitTeam(eventId);
      return;
    }
    let cancelled = false;
    const claim = () =>
      claimPitTeam(eventId, team).then((holder) => {
        if (holder && !cancelled) {
          toast({ title: `Team ${team} is already being pit scouted`, description: `${holder} picked this team first.`, variant: "destructive" });
        }
      });
    // Picked on the map: claimed straight away. Typed: a moment's wait, so typing a number doesn't
    // claim each team along the way
    const start = window.setTimeout(() => void claim(), pickedOnMap.current ? 0 : 600);
    pickedOnMap.current = false;
    const renew = window.setInterval(() => void claimPitTeam(eventId, team), PIT_CLAIM_RENEW_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(start);
      window.clearInterval(renew);
    };
  }, [teamNumber, activeEvent?.id, rescoutMode, user?.id, toast]);

  // Leaving the page lets the team go
  useEffect(() => {
    const eventId = activeEvent?.id;
    if (rescoutMode || !eventId || !user?.id || isDevEventId(eventId)) return;
    return () => void releasePitTeam(eventId);
  }, [activeEvent?.id, rescoutMode, user?.id]);

  // ---- Normal mode submit ----
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!activeEvent) {
      toast({ title: "Error", description: "No active event found", variant: "destructive" });
      return;
    }
    if (!scouterName.trim()) {
      toast({ title: "Error", description: "Please enter your name", variant: "destructive" });
      return;
    }
    if (!teamNumber || Number(teamNumber) <= 0) {
      toast({ title: "Error", description: "Please enter a valid team number", variant: "destructive" });
      return;
    }

    for (const question of pitScoutingQuestions) {
      if (!question.required || !isQuestionAsked(question, formData)) continue;
      if (question.type === "checkbox") {
        const selected = formData[question.id];
        if (!selected || selected.length === 0) {
          toast({ title: "Required field", description: `Please select at least one option for: "${questionLabel(question, formData)}"`, variant: "destructive" });
          return;
        }
      } else if (question.type === "radio") {
        if (!formData[question.id]) {
          toast({ title: "Required field", description: `Please select an option for: "${questionLabel(question, formData)}"`, variant: "destructive" });
          return;
        }
      }
    }

    setIsSubmitting(true);
    try {
      if (user?.id) {
        const exists = await hasExistingPitScouting(Number(teamNumber), activeEvent.id, user.id);
        if (exists) {
          throw new Error(`You have already submitted pit scouting for team ${teamNumber} at this event`);
        }
      }

      let photoUrl: string | null = null;
      if (photo && user?.id) {
        const { publicUrl } = await uploadPitPhoto(photo, user.id, activeEvent.event_code || "", Number(teamNumber));
        photoUrl = publicUrl;
      }

      await submitPitScouting(Number(teamNumber), activeEvent.id, user?.id || "", scouterName, withoutUnaskedAnswers(formData), photoUrl);
      // Its assignment is done (the server clears it for real events; the sandbox's is local)
      if (isDevEventId(activeEvent.id) && user?.id) removeDevPitAssignment(user.id, activeEvent.id, Number(teamNumber));
      toast({ title: "Success", description: "Pit scouting submitted successfully" });
      navigate("/dashboard");
    } catch (error) {
      toast({ title: "Submission failed", description: error instanceof Error ? error.message : "Please try again", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  // ---- Rescout mode submit ----
  const handleRescoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!existingSubmission) {
      toast({ title: "Error", description: "No existing submission found to update", variant: "destructive" });
      return;
    }

    if (rescoutFields?.includes(PIT_PHOTO_FIELD) && !newPhoto) {
      toast({ title: "Photo required", description: "Please add a new robot photo.", variant: "destructive" });
      return;
    }

    setIsSubmitting(true);
    try {
      let photoUrl = existingSubmission.photo_url;

      if (newPhoto && user?.id) {
        const { publicUrl } = await uploadPitPhoto(newPhoto, user.id, activeEvent?.event_code || "", Number(teamNumber));
        photoUrl = publicUrl;
      }

      await updatePitScouting(existingSubmission.id, {
        pit_data: withoutUnaskedAnswers(
          rescoutFields
            ? {
                ...existingSubmission.pit_data,
                ...Object.fromEntries(rescoutedIds.filter((id) => id !== PIT_PHOTO_FIELD).map((id) => [id, formData[id]])),
              }
            : pitDataEdit
        ),
        photo_url: photoUrl,
        scouter_name: scouterName,
      }, user?.id);

      // Clear the assignment so it no longer shows on dashboard or manager view
      if (activeEvent) {
        if (isDevEventId(activeEvent.id) && user?.id) removeDevPitAssignment(user.id, activeEvent.id, Number(teamNumber));
        else await removePitAssignment(activeEvent.id, Number(teamNumber));
      }

      toast({ title: "Success", description: "Pit scouting updated successfully" });
      navigate("/dashboard");
    } catch (error) {
      toast({ title: "Update failed", description: error instanceof Error ? error.message : "Please try again", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInputChange = (id: string, value: any) => {
    setFormData((prev) => ({ ...prev, [id]: value }));
  };

  const handleCheckboxChange = (id: string, option: string, checked: boolean) => {
    const current = formData[id] || [];
    const updated = checked ? [...current, option] : current.filter((item: string) => item !== option);
    handleInputChange(id, updated);
  };

  // A rescout of a question also covers the ones it decides whether to ask (the height
  // question brings in the raised hopper space for modular robots).
  const rescoutedIds = rescoutFields
    ? [
        ...rescoutFields,
        ...pitScoutingQuestions
          .filter((q) => q.askIf && rescoutFields.includes(q.askIf.questionId) && !rescoutFields.includes(q.id))
          .map((q) => q.id),
      ]
    : [];

  const renderQuestion = (question: PitScoutingQuestion) => {
    switch (question.type) {
      case "text":
        return (
          <div key={question.id} className="space-y-2">
            <Label htmlFor={question.id}>
              {questionLabel(question, formData)}
              {question.required && <span className="text-destructive ml-1">*</span>}
            </Label>
            <Input
              id={question.id}
              placeholder={question.placeholder}
              value={formData[question.id] || ""}
              onChange={(e) => handleInputChange(question.id, e.target.value)}
              required={question.required}
              disabled={isSubmitting}
            />
          </div>
        );

      case "textarea":
        return (
          <div key={question.id} className="space-y-2">
            <Label htmlFor={question.id}>
              {questionLabel(question, formData)}
              {question.required && <span className="text-destructive ml-1">*</span>}
            </Label>
            <Textarea
              id={question.id}
              placeholder={question.placeholder}
              value={formData[question.id] || ""}
              onChange={(e) => handleInputChange(question.id, e.target.value)}
              required={question.required}
              rows={4}
              disabled={isSubmitting}
            />
          </div>
        );

      case "radio":
        return (
          <div key={question.id} className="space-y-3">
            <Label>
              {questionLabel(question, formData)}
              {question.required && <span className="text-destructive ml-1">*</span>}
            </Label>
            <RadioGroup
              value={formData[question.id] || ""}
              onValueChange={(value) => handleInputChange(question.id, value)}
              required={question.required}
              disabled={isSubmitting}
            >
              {question.options?.map((option) => (
                <div key={option} className="flex items-center space-x-2">
                  <RadioGroupItem value={option} id={`${question.id}-${option}`} disabled={isSubmitting} />
                  <Label htmlFor={`${question.id}-${option}`} className="font-normal cursor-pointer">
                    {option}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>
        );

      case "checkbox":
        return (
          <div key={question.id} className="space-y-3">
            <Label>
              {questionLabel(question, formData)}
              {question.required && <span className="text-destructive ml-1">*</span>}
            </Label>
            <div className="space-y-2">
              {question.options?.map((option) => (
                <div key={option} className="flex items-center space-x-2">
                  <Checkbox
                    id={`${question.id}-${option}`}
                    checked={question.pickOne ? formData[question.id] === option : (formData[question.id] || []).includes(option)}
                    onCheckedChange={(checked) =>
                      question.pickOne
                        ? handleInputChange(question.id, checked ? option : undefined)
                        : handleCheckboxChange(question.id, option, checked as boolean)
                    }
                    disabled={isSubmitting}
                  />
                  <Label htmlFor={`${question.id}-${option}`} className="font-normal cursor-pointer">
                    {option}
                  </Label>
                </div>
              ))}
            </div>
          </div>
        );

      case "select":
        return (
          <div key={question.id} className="space-y-2">
            <Label htmlFor={question.id}>
              {questionLabel(question, formData)}
              {question.required && <span className="text-destructive ml-1">*</span>}
            </Label>
            <Select
              value={formData[question.id] || ""}
              onValueChange={(value) => handleInputChange(question.id, value)}
              required={question.required}
              disabled={isSubmitting}
            >
              <SelectTrigger id={question.id}>
                <SelectValue placeholder="Select an option" />
              </SelectTrigger>
              <SelectContent>
                {question.options?.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );

      default:
        return null;
    }
  };

  const eventMapCard = (
    <Card>
      <CardHeader>
        <CardTitle>
          {devMode ? "Sandbox Event Pit Map" : `${activeEvent?.name || "Event"} Pit Map`}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loadingEvent ? (
          <div className="aspect-video bg-muted rounded-lg flex items-center justify-center border-2 border-border">
            <p className="text-muted-foreground">Loading map...</p>
          </div>
        ) : activeEvent ? (
          // Teams turn green as they're pit scouted; tapping one (with no team assigned) fills it in
          <PitMap
            event={activeEvent}
            userId={user?.id}
            devUserId={devMode ? user?.id : undefined}
            selectedTeam={Number(teamNumber) || null}
            onPickTeam={
              rescoutMode || teamNumberLocked
                ? undefined
                : (team) => {
                    pickedOnMap.current = true;
                    setTeamNumber(String(team));
                  }
            }
            // This scout's picked team shows as theirs right away, before the server says so
            claimsSelected={!rescoutMode}
          />
        ) : (
          <div className="aspect-video bg-muted rounded-lg flex items-center justify-center border-2 border-dashed border-border">
            <p className="text-muted-foreground">No map available</p>
          </div>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="min-h-screen bg-background my-5">
      <main className="container mx-auto p-6 max-w-4xl">
        <BackButton className="mb-6" onClick={() => navigate(rescoutMode ? "/dashboard" : -1 as any)} />

        <h1 className="text-4xl font-bold mb-8">
          {rescoutMode ? (
            <>
              <span className="text-primary">Pit</span> Scouting
            </>
          ) : (
            <>
              <span className="text-primary">Pit</span> Scouting
            </>
          )}
        </h1>

        {/* ---- RESCOUT MODE ---- */}
        {rescoutMode && rescoutFields && !loadingExisting ? (
          <form onSubmit={handleRescoutSubmit} className="space-y-6">
            {eventMapCard}

            <Card>
              <CardHeader>
                <CardTitle>Scouter Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="scouter-name">
                    Your Name <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="scouter-name"
                    value={scouterName}
                    onChange={(e) => setScouterName(e.target.value)}
                    required
                    disabled={isSubmitting}
                  />
                </div>
                <div className="space-y-2">
                  <Label>
                    Team Number
                    <span className="ml-2 text-xs text-muted-foreground">(pre-filled from assignment)</span>
                  </Label>
                  <Input value={teamNumber} readOnly disabled className="font-mono" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Fields to rescout</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {!existingSubmission ? (
                  <p className="text-muted-foreground text-sm">No existing submission found for team {teamNumber}.</p>
                ) : (
                  pitScoutingQuestions.filter((q) => rescoutedIds.includes(q.id) && isQuestionAsked(q, formData)).map(renderQuestion)
                )}
              </CardContent>
            </Card>

            {rescoutFields.includes(PIT_PHOTO_FIELD) && (
              <Card>
                <CardHeader>
                  <CardTitle>Robot Photo</CardTitle>
                </CardHeader>
                <CardContent>
                  <PhotoUpload
                    onPhotoSelected={setNewPhoto}
                    onPhotoCleared={() => setNewPhoto(null)}
                    disabled={isSubmitting}
                  />
                </CardContent>
              </Card>
            )}

            <div className="flex justify-end gap-4">
              <Button type="button" variant="outline" onClick={() => navigate("/dashboard")} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting || !existingSubmission}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Submit Rescout"
                )}
              </Button>
            </div>
          </form>
        ) : rescoutMode ? (
          <form onSubmit={handleRescoutSubmit} className="space-y-6">
            {eventMapCard}

            <Card>
              <CardHeader>
                <CardTitle>Scouter Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="scouter-name">
                    Your Name <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="scouter-name"
                    placeholder="Enter your name"
                    value={scouterName}
                    onChange={(e) => setScouterName(e.target.value)}
                    required
                    disabled={isSubmitting}
                  />
                </div>
                <div className="space-y-2">
                  <Label>
                    Team Number
                    <span className="ml-2 text-xs text-muted-foreground">(pre-filled from assignment)</span>
                  </Label>
                  <Input value={teamNumber} readOnly disabled className="font-mono" />
                </div>
              </CardContent>
            </Card>

            {/* Photo section */}
            <Card>
              <CardHeader>
                <CardTitle>Robot Photo</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {loadingExisting ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading existing data...
                  </div>
                ) : existingSubmission?.photo_url && !replacePhoto ? (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">Current photo:</p>
                    <div className="aspect-video bg-muted rounded-lg overflow-hidden border-2 border-border">
                      <img
                        src={existingSubmission.photo_url}
                        alt="Current robot photo"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setReplacePhoto(true)}
                      disabled={isSubmitting}
                    >
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Replace Photo
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {replacePhoto && (
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-sm text-muted-foreground">Select a new photo:</p>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => { setReplacePhoto(false); setNewPhoto(null); }}
                          disabled={isSubmitting}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}
                    <PhotoUpload
                      onPhotoSelected={setNewPhoto}
                      onPhotoCleared={() => setNewPhoto(null)}
                      disabled={isSubmitting}
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Data editor */}
            <Card>
              <CardHeader>
                <CardTitle>Robot & Team Information</CardTitle>
              </CardHeader>
              <CardContent>
                {loadingExisting ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading existing data...
                  </div>
                ) : !existingSubmission ? (
                  <p className="text-muted-foreground text-sm">
                    No existing submission found for team {teamNumber}. Make sure the team number and active event are correct.
                  </p>
                ) : (
                  <RecursiveJsonEditor
                    value={pitDataEdit}
                    onChange={(val) => setPitDataEdit(val as Record<string, any>)}
                  />
                )}
              </CardContent>
            </Card>

            <div className="flex justify-end gap-4">
              <Button type="button" variant="outline" onClick={() => navigate("/dashboard")} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting || !existingSubmission}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Updates"
                )}
              </Button>
            </div>
          </form>
        ) : (
          /* ---- NORMAL MODE ---- */
          <form onSubmit={handleSubmit} className="space-y-6">
            {eventMapCard}

            <Card>
              <CardHeader>
                <CardTitle>Scouter Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="scouter-name">
                    Your Name <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="scouter-name"
                    placeholder="Enter your name"
                    value={scouterName}
                    onChange={(e) => setScouterName(e.target.value)}
                    required
                    disabled={isSubmitting}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="team-number">
                    Team Number <span className="text-destructive">*</span>
                    {teamNumberLocked && (
                      <span className="ml-2 text-xs text-muted-foreground">(pre-filled from assignment)</span>
                    )}
                  </Label>
                  <Input
                    id="team-number"
                    type="number"
                    placeholder="e.g., 5026"
                    value={teamNumber}
                    onChange={(e) => setTeamNumber(e.target.value)}
                    required
                    disabled={isSubmitting || teamNumberLocked}
                    readOnly={teamNumberLocked}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Robot & Team Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {pitScoutingQuestions.filter((q) => isQuestionAsked(q, formData)).map(renderQuestion)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Robot Photo</CardTitle>
              </CardHeader>
              <CardContent>
                <PhotoUpload
                  onPhotoSelected={setPhoto}
                  onPhotoCleared={() => setPhoto(null)}
                  disabled={isSubmitting}
                />
              </CardContent>
            </Card>

            <div className="flex justify-end gap-4">
              <Button type="button" variant="outline" onClick={() => navigate(-1)} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  "Submit Pit Scouting Report"
                )}
              </Button>
            </div>
          </form>
        )}

        {/* Already scouted, for anyone but a manager: nothing to do but pick another team */}
        <Dialog open={alreadyScoutedTeam !== null} onOpenChange={(open) => { if (!open) setAlreadyScoutedTeam(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Team Already Scouted</DialogTitle>
              <DialogDescription>
                Team {alreadyScoutedTeam} already has pit scouting data for this event.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => setAlreadyScoutedTeam(null)}>OK</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Duplicate detection dialog (normal mode only; managers) */}
        <Dialog open={duplicateDialogOpen} onOpenChange={setDuplicateDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Team Already Scouted</DialogTitle>
              <DialogDescription>
                Team {teamNumber} already has pit scouting data for this event. You can edit the existing entry, or clear the team number to enter a different team.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setTeamNumber("");
                  setDuplicateDialogOpen(false);
                }}
              >
                Clear Team Number
              </Button>
              <Button
                onClick={() => {
                  setDuplicateDialogOpen(false);
                  navigate(`/pit-scouting?team=${teamNumber}&rescout=true`);
                }}
              >
                Edit Existing Entry
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}
