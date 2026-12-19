import { memo, useMemo, useState } from "react";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPortal,
} from "@/components/ui/dialog";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import CosmeticAvatar from "@/components/CosmeticAvatar";
import type { Profile } from "@/types";

// Instant dialog content without animations
function InstantDialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPortal>
      <DialogPrimitive.Overlay
        className="fixed inset-0 z-50 bg-black/50"
      />
      <DialogPrimitive.Content
        className={cn(
          "bg-background fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg outline-none sm:max-w-lg",
          className
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
        >
          <XIcon />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

interface ScoutAssignmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableScouts: Profile[];
  onAssignScout: (profile: Profile, range?: { from: number; to: number }) => void;
  cosmeticsMap?: Record<string, Record<string, string>>;
  /**
   * Assigning a match's role: the match picked, and the match numbers there are. Lets the scouter
   * be put in that role for a run of matches (from match x to match y; just x by default).
   */
  matchRange?: { from: number; numbers: number[] };
}

// Memoized scout item to prevent re-renders
const ScoutItem = memo(({ profile, onSelect, equippedCosmetics, selected = false }: { profile: Profile; onSelect: () => void; equippedCosmetics?: Record<string, string>; selected?: boolean }) => {
  const initials = useMemo(() =>
    (profile.name || "U")
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2),
    [profile.name]
  );

  return (
    <CommandItem
      key={profile.id}
      onSelect={onSelect}
      className={`flex items-center gap-3 px-4 py-3 cursor-pointer ${selected ? "bg-accent" : ""}`}
    >
      <div className="relative">
        <CosmeticAvatar
          avatarUrl={profile.avatar_url || ""}
          initials={initials}
          equippedCosmetics={equippedCosmetics ?? {}}
          size="md"
        />
      </div>
      <div className="flex-1">
        <div className="flex items-center gap-2">
          <p className="font-medium">{profile.name || "Unknown"}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          {profile.role}
        </p>
      </div>
    </CommandItem>
  );
});

ScoutItem.displayName = "ScoutItem";

export function ScoutPickerList({
  availableScouts,
  onSelect,
  cosmeticsMap = {},
  selectedId,
  listClassName,
  autoFocus,
}: {
  listClassName?: string;
  /** Start with the search box focused (rather than whatever comes first in the dialog). */
  autoFocus?: boolean;
  availableScouts: Profile[];
  onSelect: (profile: Profile) => void;
  cosmeticsMap?: Record<string, Record<string, string>>;
  selectedId?: string | null;
}) {

  return (
    <Command className="h-auto rounded-lg border shadow-md">
      <CommandInput placeholder="Search scouts..." autoFocus={autoFocus} />
      <CommandList className={listClassName}>
        <CommandEmpty>No scouts found.</CommandEmpty>
        <CommandGroup>
          {availableScouts.map((profile) => (
            <ScoutItem
              key={profile.id}
              profile={profile}
              onSelect={() => onSelect(profile)}
              equippedCosmetics={cosmeticsMap[profile.id]}
              selected={profile.id === selectedId}
            />
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

export function ScoutAssignmentDialog({
  open,
  onOpenChange,
  availableScouts,
  onAssignScout,
  cosmeticsMap = {},
  matchRange,
}: ScoutAssignmentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <InstantDialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Assign Scout
          </DialogTitle>
        </DialogHeader>
        {matchRange ? (
          // Its own component so the range starts over each time the dialog opens
          <RangedScoutPicker
            matchRange={matchRange}
            availableScouts={availableScouts}
            onAssignScout={onAssignScout}
            cosmeticsMap={cosmeticsMap}
          />
        ) : (
          <ScoutPickerList availableScouts={availableScouts} onSelect={(profile) => onAssignScout(profile)} cosmeticsMap={cosmeticsMap} autoFocus />
        )}
      </InstantDialogContent>
    </Dialog>
  );
}

function RangedScoutPicker({
  matchRange,
  availableScouts,
  onAssignScout,
  cosmeticsMap,
}: {
  matchRange: { from: number; numbers: number[] };
  availableScouts: Profile[];
  onAssignScout: (profile: Profile, range?: { from: number; to: number }) => void;
  cosmeticsMap: Record<string, Record<string, string>>;
}) {
  const [from, setFrom] = useState(String(matchRange.from));
  const [to, setTo] = useState(String(matchRange.from));
  const first = Math.min(...matchRange.numbers, matchRange.from);
  const last = Math.max(...matchRange.numbers, matchRange.from);

  // A blank or out-of-range box falls back to the picked match / the ends of the schedule
  const clamp = (value: string) => {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? Math.min(last, Math.max(first, n)) : matchRange.from;
  };
  const start = clamp(from);
  const end = clamp(to);
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  const count = matchRange.numbers.filter((n) => n >= low && n <= high).length;

  const box =
    "h-7 w-14 rounded-md border border-input bg-transparent px-2 text-center text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>Matches</span>
        <input
          type="number"
          inputMode="numeric"
          min={first}
          max={last}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          onBlur={() => setFrom(String(start))}
          className={box}
          aria-label="From match"
        />
        <span>to</span>
        <input
          type="number"
          inputMode="numeric"
          min={first}
          max={last}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          onBlur={() => setTo(String(end))}
          className={box}
          aria-label="To match"
        />
        {count > 1 && <span className="text-xs">({count} matches)</span>}
      </div>
      <ScoutPickerList
        availableScouts={availableScouts}
        onSelect={(profile) => onAssignScout(profile, { from: low, to: high })}
        cosmeticsMap={cosmeticsMap}
        autoFocus
      />
    </>
  );
}
