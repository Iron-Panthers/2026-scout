import { useState, useEffect } from "react";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";
import { Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useSettings } from "@/contexts/SettingsContext";
import { useDevMode } from "@/contexts/DevModeContext";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { useToast } from "@/hooks/use-toast";
import { updateProfile } from "@/lib/profiles";
import settingsConfig from "@/config/settings.json";
import { KICKOFF_COUNTDOWN, KICKOFF_DAY_COUNT, KICKOFF_PREVIEW_EVENT } from "@/config/kickoffCountdown";

const NOTIFICATION_FIELD_IDS = ["match-notifications", "reminder-notifications", "message-notifications"];
// Saved on the profile rather than just this browser, since the server checks it before
// sending a message push
const MESSAGE_NOTIFICATIONS_FIELD = "message-notifications";

export default function Settings() {
  const navigate = useNavigate();
  const { user, profile, refreshProfile, signOut } = useAuth();
  const { settings, updateSetting } = useSettings();
  const { canUseDevMode, devMode, toggleDevMode, resetSandbox } = useDevMode();
  const { toast } = useToast();
  const { supported, subscribed, loading, permission, error, toggleNotifications } =
    usePushNotifications();
  const [recording, setRecording] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Developer: the Kickoff Countdown day to preview (and collect in the sandbox)
  const [kickoffDay, setKickoffDay] = useState(1);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setDeleteError(null);
    // delete_my_account: removes the sign-in and everything personal; scouting data is kept
    const { error } = await supabase.rpc("delete_my_account");
    if (error) {
      setDeleteError(error.message || "Couldn't delete your account.");
      setDeleting(false);
      return;
    }
    // The session's user no longer exists; clear it locally and leave
    await signOut().catch(() => {});
    navigate("/login", { replace: true });
  };

  useEffect(() => {
    if (!recording) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === "Escape") { setRecording(null); return; }
      if (e.key.length === 1) {
        updateSetting(recording, e.key.toLowerCase());
        setRecording(null);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [recording, updateSetting]);

  const userName = user?.user_metadata?.name || "";
  const email = user?.email || "";

  const handleNotificationToggle = async (fieldId: string, checked: boolean) => {
    console.log("handleNotificationToggle called:", { fieldId, checked, subscribed });

    if (checked && !subscribed) {
      console.log("Attempting to subscribe to push notifications...");
      // First notification toggle turned on — subscribe to push
      const success = await toggleNotifications(true);
      console.log("toggleNotifications result:", success);
      if (!success) {
        console.error("Failed to toggle notifications");
        return; // Permission denied or error
      }
    }

    if (fieldId === MESSAGE_NOTIFICATIONS_FIELD) {
      if (!user?.id || !(await updateProfile(user.id, { message_notifications: checked }))) {
        toast({ title: "Couldn't save", description: "Try changing the Messages setting again.", variant: "destructive" });
        return;
      }
      await refreshProfile();
    }

    updateSetting(fieldId, checked);

    // If every notification setting is off, unsubscribe
    if (!checked) {
      const otherNotifFields = NOTIFICATION_FIELD_IDS.filter((id) => id !== fieldId);
      const allOff = otherNotifFields.every((id) =>
        id === MESSAGE_NOTIFICATIONS_FIELD ? !profile?.message_notifications : !settings[id]
      );
      if (allOff) {
        console.log("All notifications off, unsubscribing...");
        await toggleNotifications(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-background my-5">
      <main className="container mx-auto p-6 max-w-4xl">
        {/* Back Button */}
        <BackButton className="mb-6" onClick={() => navigate(-1)} />

        <h1 className="text-3xl font-bold mb-8">Settings</h1>

        {Object.entries(settingsConfig).map(([key, section]: [string, any]) => (
          <Card key={key} className="mb-6">
            <CardHeader>
              <CardTitle>{section.title}</CardTitle>
              <CardDescription>{section.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {key === "notifications" && (
                <div className="space-y-3">
                  {/* Push Notification Status */}
                  <div className="rounded-lg border p-3 bg-muted/50">
                    <p className="text-sm font-medium mb-1">
                      Push Notification Status
                    </p>
                    {!supported ? (
                      <p className="text-sm text-muted-foreground">
                        ❌ Not supported in this browser. Try Chrome, Firefox, or Edge.
                      </p>
                    ) : loading ? (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Setting up push notifications...</span>
                      </div>
                    ) : permission === "denied" ? (
                      <p className="text-sm text-destructive">
                        ❌ Permission denied
                      </p>
                    ) : subscribed ? (
                      <p className="text-sm text-green-600 dark:text-green-400">
                        🟢 Active - You'll receive push notifications
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        🔴 Not subscribed - Toggle a notification below to enable
                      </p>
                    )}
                  </div>

                  {/* Error Message */}
                  {error && (
                    <Alert variant="destructive">
                      <AlertDescription>{error}</AlertDescription>
                    </Alert>
                  )}

                  {/* Permission Denied Instructions */}
                  {permission === "denied" && (
                    <Alert>
                      <AlertDescription>
                        <strong>To enable notifications:</strong>
                        <br />• <strong>Chrome:</strong> Settings → Privacy and security → Site Settings → Notifications
                        <br />• <strong>Firefox:</strong> Page Info → Permissions → Receive Notifications
                        <br />• <strong>Edge:</strong> Settings → Cookies and site permissions → Notifications
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              )}
              {section.fields.map((field: any) => {
                const isNotificationField = NOTIFICATION_FIELD_IDS.includes(field.id);

                if (field.type === "text" || field.type === "email") {
                  const value =
                    field.id === "name"
                      ? userName
                      : field.id === "email"
                      ? email
                      : settings[field.id] || field.defaultValue;
                  return (
                    <div key={field.id} className="space-y-2">
                      <Label htmlFor={field.id}>{field.label}</Label>
                      <Input
                        id={field.id}
                        type={field.type}
                        defaultValue={value}
                        disabled={field.editable === false}
                        onChange={(e) =>
                          updateSetting(field.id, e.target.value)
                        }
                      />
                    </div>
                  );
                }

                if (field.type === "switch") {
                  return (
                    <div
                      key={field.id}
                      className="flex items-center justify-between"
                    >
                      <div className="space-y-0.5">
                        <Label htmlFor={field.id}>{field.label}</Label>
                        {field.description && (
                          <p className="text-sm text-muted-foreground">
                            {field.description}
                          </p>
                        )}
                      </div>
                      <Switch
                        id={field.id}
                        checked={
                          field.id === MESSAGE_NOTIFICATIONS_FIELD
                            ? profile?.message_notifications ?? field.defaultValue
                            : settings[field.id] ?? field.defaultValue
                        }
                        onCheckedChange={(checked) =>
                          isNotificationField
                            ? handleNotificationToggle(field.id, checked)
                            : updateSetting(field.id, checked)
                        }
                        disabled={
                          field.editable === false ||
                          (isNotificationField && (!supported || loading))
                        }
                      />
                    </div>
                  );
                }

                if (field.type === "select") {
                  const current = (settings[field.id] ?? field.defaultValue) as string;
                  return (
                    <div key={field.id} className="space-y-2">
                      <Label>{field.label}</Label>
                      {field.description && (
                        <p className="text-sm text-muted-foreground">{field.description}</p>
                      )}
                      <div className="flex gap-2 flex-wrap">
                        {field.options.map((opt: { value: string; label: string }) => (
                          <button
                            key={opt.value}
                            onClick={() => updateSetting(field.id, opt.value)}
                            className={`px-4 py-2 rounded-md border text-sm font-medium transition-colors
                              ${current === opt.value
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border bg-muted text-foreground hover:bg-muted/70"
                              }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                }

                if (field.type === "keybind") {
                  const isRecording = recording === field.id;
                  const currentKey = (settings[field.id] ?? field.defaultValue) as string;
                  return (
                    <div key={field.id} className="flex items-center justify-between">
                      <Label>{field.label}</Label>
                      <button
                        className={`w-10 h-8 text-sm font-mono font-bold rounded border transition-colors
                          ${isRecording
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-muted hover:bg-muted/80 text-foreground"
                          }`}
                        onClick={() => setRecording(isRecording ? null : field.id)}
                      >
                        {isRecording ? "…" : currentKey.toUpperCase()}
                      </button>
                    </div>
                  );
                }

                return null;
              })}
              {key === "account" && <Button>Save Changes</Button>}
            </CardContent>
          </Card>
        ))}

        {/* Developer (only visible to accounts flagged is_developer) */}
        {canUseDevMode && (
          <Card className="mb-6 border-amber-500/40">
            <CardHeader>
              <CardTitle>Developer</CardTitle>
              <CardDescription>
                Sandbox mode: a fake event with a full match schedule and unlimited points,
                for testing without touching real data.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label htmlFor="dev-mode-switch">Sandbox Mode</Label>
                  <p className="text-sm text-muted-foreground">
                    Scout Dashboard shows a fake assigned schedule; nothing you do saves to your account.
                  </p>
                </div>
                <Switch
                  id="dev-mode-switch"
                  checked={devMode}
                  onCheckedChange={toggleDevMode}
                />
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  resetSandbox();
                  toast({ title: "Sandbox reset", description: "Your data has been reset." });
                }}
              >
                Reset Sandbox Data
              </Button>
              <div className="space-y-2 border-t border-border pt-4">
                <div className="space-y-0.5">
                  <Label htmlFor="kickoff-day">{KICKOFF_COUNTDOWN.name}</Label>
                  <p className="text-sm text-muted-foreground">
                    {devMode
                      ? "Show any day's popup and collect its rewards in the sandbox, as often as you like."
                      : "Turn on Sandbox Mode to preview a day's popup and collect its rewards."}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    id="kickoff-day"
                    value={kickoffDay}
                    onChange={(e) => setKickoffDay(Number(e.target.value))}
                    disabled={!devMode}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
                  >
                    {Array.from({ length: KICKOFF_DAY_COUNT }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        Day {i + 1}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!devMode}
                    onClick={() => window.dispatchEvent(new CustomEvent(KICKOFF_PREVIEW_EVENT, { detail: { day: kickoffDay } }))}
                  >
                    Show &amp; collect day {kickoffDay}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Danger Zone */}
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">Danger Zone</CardTitle>
            <CardDescription>
              Irreversible actions that affect your account
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="destructive"
              onClick={() => { setDeleteConfirm(""); setDeleteError(null); setDeleteOpen(true); }}
            >
              Delete Account
            </Button>
          </CardContent>
        </Card>

        <Dialog open={deleteOpen} onOpenChange={(open) => !deleting && setDeleteOpen(open)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete your account?</DialogTitle>
              <DialogDescription>
                This permanently deletes your profile, coins, bets, messages, achievements and
                personal picklists. Your scouting submissions stay with the team, without your
                name. This can't be undone.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="delete-confirm">Type DELETE to confirm</Label>
              <Input
                id="delete-confirm"
                value={deleteConfirm}
                autoComplete="off"
                onChange={(e) => setDeleteConfirm(e.target.value)}
              />
              {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
            </div>
            <DialogFooter>
              <Button variant="outline" disabled={deleting} onClick={() => setDeleteOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={deleteConfirm !== "DELETE" || deleting}
                onClick={handleDeleteAccount}
              >
                {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Delete account"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}
