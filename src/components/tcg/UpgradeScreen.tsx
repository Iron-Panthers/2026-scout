import { useEffect, useState } from "react";
import { Check, Gem, Loader2, Lock, Sparkles, X, Zap, type LucideIcon } from "lucide-react";
import { useDevMode } from "@/contexts/DevModeContext";
import { useToast } from "@/hooks/use-toast";
import {
  equipTcgCardEffect,
  getOwnedCard,
  setCodeFor,
  TCG_CARD_EFFECTS,
  TCG_UPGRADE_COST,
  upgradeTcgCard,
  type TcgCard as Card,
  type TcgCardEffect,
} from "@/lib/tcg";
import { CardEffects } from "./CardEffects";
import { TcgCard } from "./TcgCard";

const EFFECT_ICON: Record<TcgCardEffect, LucideIcon> = { sparkle: Sparkles, glimmer: Gem, slam: Zap };

/**
 * The card effect upgrade screen: full screen, the card big in the middle playing whichever effect
 * is picked (on a loop, so it can be seen before it's bought), the three effects to pick from with
 * how far along the card is, and what the next one costs, with one big button: Unlock for the next
 * effect, Equip for one already unlocked (only one plays at a time).
 */
export function UpgradeScreen({
  card,
  setSize,
  count,
  effectLevel,
  equipped,
  busy,
  onUpgrade,
  onEquip,
  onClose,
}: {
  card: Card;
  setSize: number;
  count: number;
  effectLevel: number;
  /** The effect equipped (the one that plays), of those unlocked. */
  equipped: TcgCardEffect | null;
  busy: boolean;
  onUpgrade: () => void;
  onEquip: (effect: TcgCardEffect) => void;
  onClose: () => void;
}) {
  const duplicates = count - 1;
  // The effect shown: the next one to unlock to start with (or the last, once they all are)
  const [picked, setPicked] = useState(Math.min(effectLevel, TCG_CARD_EFFECTS.length - 1));
  const effect = TCG_CARD_EFFECTS[picked];
  const [playKey, setPlayKey] = useState(1);
  const [width, setWidth] = useState(() => Math.min(230, window.innerWidth - 140, (window.innerHeight - 420) * (63 / 88)));

  // The preview replays every couple of seconds, from the start whenever another effect is picked
  useEffect(() => {
    const timer = window.setInterval(() => setPlayKey((key) => key + 1), 2400);
    return () => window.clearInterval(timer);
  }, [picked]);

  useEffect(() => {
    const resize = () => setWidth(Math.min(230, window.innerWidth - 140, (window.innerHeight - 420) * (63 / 88)));
    const escape = (event: KeyboardEvent) => event.key === "Escape" && !busy && onClose();
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", escape);
    // Nothing behind it scrolls while it's open
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", escape);
      document.body.style.overflow = overflow;
    };
  }, [busy, onClose]);

  const pick = (i: number) => {
    setPicked(i);
    setPlayKey((key) => key + 1);
  };

  const unlocked = picked < effectLevel;
  const isNext = picked === effectLevel;
  const affordable = duplicates >= TCG_UPGRADE_COST;
  const isEquipped = unlocked && effect.id === equipped;
  const buttonLabel = unlocked
    ? isEquipped
      ? "Equipped"
      : "Equip"
    : !isNext
      ? `Unlock ${TCG_CARD_EFFECTS[effectLevel]?.name ?? ""} first`
      : affordable
        ? "Unlock"
        : "Not enough cards";
  const canUnlock = isNext && affordable && !busy;
  const canEquip = unlocked && !isEquipped && !busy;
  const enabled = canUnlock || canEquip;
  const cardWidth = Math.max(120, width);

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground" role="dialog" aria-modal aria-label={`Card effects for ${card.team_name}`}>
      {/* Top bar */}
      <div className="relative flex items-center justify-center px-4 pt-4 pb-2">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="absolute left-4 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-md transition-transform hover:text-foreground active:scale-95"
          aria-label="Close"
        >
          <X className="h-5 w-5" />
        </button>
        <p className="text-lg font-bold tracking-wide">Card Effects</p>
      </div>

      {/* The card, playing the picked effect */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center">
        <div className="pointer-events-none absolute h-[70%] w-[80%] max-w-md rounded-full bg-primary/15 blur-3xl" aria-hidden />
        <div className="relative">
          <CardEffects effects={[effect.id]} playKey={playKey} width={cardWidth}>
            <TcgCard card={card} setSize={setSize} setCode={setCodeFor(card.pack_id)} width={cardWidth} />
          </CardEffects>
          {/* Its shadow on the floor */}
          <div className="mx-auto mt-3 h-3 w-[80%] rounded-[50%] bg-black/30 blur-sm" aria-hidden />
        </div>
        <p className="mt-3 text-xl font-extrabold">{effect.name}</p>
      </div>

      {/* The effects, in unlock order, joined by how far along the card is */}
      <div className="mx-auto w-full max-w-md px-5 pt-3">
        <div className="relative grid grid-cols-3 gap-3">
          <div className="absolute left-[16.7%] right-[16.7%] top-7 h-1 rounded-full bg-muted" aria-hidden />
          <div
            className="absolute left-[16.7%] top-7 h-1 rounded-full bg-primary transition-all duration-500"
            style={{ width: `${(Math.max(0, Math.min(effectLevel, TCG_CARD_EFFECTS.length) - 1) / (TCG_CARD_EFFECTS.length - 1)) * 66.6}%` }}
            aria-hidden
          />
          {TCG_CARD_EFFECTS.map((each, i) => {
            const Icon = EFFECT_ICON[each.id];
            const done = i < effectLevel;
            const locked = i > effectLevel;
            const selected = i === picked;
            return (
              <button key={each.id} type="button" onClick={() => pick(i)} className="relative flex flex-col items-center gap-1.5" aria-pressed={selected}>
                <span
                  className={`flex h-14 w-14 items-center justify-center rounded-full border-4 transition-all ${
                    done
                      ? "border-background bg-primary text-primary-foreground shadow-lg"
                      : locked
                        ? "border-background bg-muted text-muted-foreground shadow"
                        : "border-background bg-card text-primary shadow-lg ring-2 ring-primary/40"
                  } ${selected ? "scale-110 ring-4 ring-primary/50" : ""}`}
                >
                  <Icon className="h-6 w-6" />
                  {done && each.id === equipped ? (
                    <span className="absolute right-[calc(50%-2rem)] top-0 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-background">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                  ) : null}
                  {locked && (
                    <span className="absolute right-[calc(50%-2rem)] top-0 flex h-5 w-5 items-center justify-center rounded-full bg-muted-foreground text-background ring-2 ring-background">
                      <Lock className="h-3 w-3" />
                    </span>
                  )}
                </span>
                <span className={`text-sm font-bold ${selected ? "text-primary" : "text-muted-foreground"}`}>{each.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* What it costs, and the button */}
      <div className="mx-auto mt-4 w-full max-w-md rounded-t-3xl border border-b-0 border-border/60 bg-card px-5 pt-4 shadow-[0_-8px_30px_rgba(0,0,0,0.15)]" style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}>
        {/* What the next effect costs (not shown on one already unlocked) */}
        {!unlocked && (
          <div className="mb-4 flex items-center justify-between rounded-2xl bg-muted/50 px-4 py-3">
            <div className="flex items-center gap-3">
              {/* The cards it takes, fanned */}
              <div className="relative h-12 w-14">
                {Array.from({ length: Math.min(TCG_UPGRADE_COST, 3) }, (_, i) => (
                  <div key={i} className="absolute top-0 origin-bottom" style={{ left: i * 9, transform: `rotate(${(i - 1) * 8}deg)` }}>
                    <TcgCard card={card} setSize={setSize} setCode={setCodeFor(card.pack_id)} width={32} />
                  </div>
                ))}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cost</p>
                <p className="text-lg font-extrabold">× {TCG_UPGRADE_COST}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Duplicates</p>
              <p className={`text-lg font-extrabold tabular-nums ${affordable ? "text-foreground" : "text-destructive"}`}>{duplicates}</p>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => (canEquip ? onEquip(effect.id) : onUpgrade())}
          disabled={!enabled}
          className={`flex h-14 w-full items-center justify-center gap-2 rounded-full text-lg font-extrabold tracking-wide shadow-lg transition-transform active:scale-[0.98] ${
            enabled ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-muted text-muted-foreground shadow-none"
          }`}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : isEquipped ? <Check className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
          {buttonLabel}
        </button>
      </div>
    </div>
  );
}

/**
 * The upgrade screen for one of the user's cards, loading and saving on its own (for places
 * without the card page's own state, like a deck). `onCountChange` hears how many copies are
 * left after an upgrade spends some.
 */
export function CardEffectsScreen({
  card,
  setSize,
  userId,
  onClose,
  onCountChange,
}: {
  card: Card;
  setSize: number;
  userId: string;
  onClose: () => void;
  onCountChange?: (count: number) => void;
}) {
  const { toast } = useToast();
  // Dev mode: the sandbox's copies and effects
  const { devMode } = useDevMode();
  const [owned, setOwned] = useState<{ count: number; effectLevel: number; equipped: TcgCardEffect | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getOwnedCard(userId, card.id, devMode).then((result) => {
      if (!cancelled) setOwned(result);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, card.id, devMode]);

  if (!owned) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  const upgrade = async () => {
    const next = TCG_CARD_EFFECTS[owned.effectLevel];
    if (!next) return;
    setBusy(true);
    try {
      const result = await upgradeTcgCard(card.id, userId);
      // The new effect is equipped
      setOwned({ count: result.count, effectLevel: result.effectLevel, equipped: next.id });
      onCountChange?.(result.count);
      toast({ title: `${next.name} unlocked!`, description: `${card.team_name} now plays with ${next.name}.` });
    } catch (error) {
      toast({ title: "Couldn't upgrade", description: (error as { message?: string })?.message || "Try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const equip = async (effect: TcgCardEffect) => {
    const before = owned.equipped;
    setOwned({ ...owned, equipped: effect });
    try {
      await equipTcgCardEffect(card.id, effect, userId);
    } catch (error) {
      setOwned((current) => (current ? { ...current, equipped: before } : current));
      toast({ title: "Couldn't equip that effect", description: (error as { message?: string })?.message || "Try again.", variant: "destructive" });
    }
  };

  return (
    <UpgradeScreen
      card={card}
      setSize={setSize}
      count={owned.count}
      effectLevel={owned.effectLevel}
      equipped={owned.equipped}
      busy={busy}
      onUpgrade={upgrade}
      onEquip={(effect) => void equip(effect)}
      onClose={onClose}
    />
  );
}
