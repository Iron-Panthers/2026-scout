import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Coins, Loader2, Minus, Plus, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useDevMode } from "@/contexts/DevModeContext";
import { CardEffects } from "@/components/tcg/CardEffects";
import { UpgradeScreen } from "@/components/tcg/UpgradeScreen";
import { TcgCard } from "@/components/tcg/TcgCard";
import { getGameProfile } from "@/lib/gameProfiles";
import {
  equipTcgCardEffect,
  exchangeTcgCards,
  getAllTcgCards,
  getOwnedCard,
  setCodeFor,
  TCG_CARD_EFFECTS,
  TCG_EXCHANGE_POINTS,
  TCG_RARITY_LABEL,
  upgradeTcgCard,
  type TcgCard as Card,
  type TcgCardEffect,
} from "@/lib/tcg";

/** How far the card tilts at most, each way (about as far as Pokémon TCG Pocket's card viewer). */
const MAX_TILT = 22;

/** A drag of `px` as a tilt: it follows the finger, easing off toward MAX_TILT and never past it. */
const tilt = (px: number) => MAX_TILT * Math.tanh(px / 160);

/** A card you can press and drag to tilt; let go and it springs back flat. */
function CardViewer({ card, setSize, width, effects, playKey }: { card: Card; setSize: number; width: number; effects: readonly TcgCardEffect[]; playKey: number }) {
  const [angle, setAngle] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    setDragging(true);
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    // Dragging right turns the right edge away; dragging up tips the top away
    setAngle({ x: tilt(start.y - event.clientY), y: tilt(event.clientX - start.x) });
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    setAngle({ x: 0, y: 0 });
  };

  // The light on the card moves with the tilt
  const glareX = 50 + (angle.y / MAX_TILT) * 45;
  const glareY = 50 - (angle.x / MAX_TILT) * 45;

  return (
    <div
      className={`touch-none select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <CardEffects effects={effects} playKey={playKey} width={width}>
        <div
          className="relative"
          style={{
            // Its own perspective (the effects' wrappers sit between it and the drag area)
            transform: `perspective(1000px) rotateX(${angle.x}deg) rotateY(${angle.y}deg)`,
            // Following the finger closely; springing back (with a little overshoot) once let go
            transition: dragging ? "transform 0.08s linear" : "transform 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)",
          }}
        >
          <TcgCard card={card} setSize={setSize} setCode={setCodeFor(card.pack_id)} width={width} />
          <div
            className="pointer-events-none absolute inset-0 rounded-[0.9em] mix-blend-soft-light transition-opacity duration-300"
            style={{
              fontSize: width / 20,
              opacity: dragging ? 1 : 0,
              background: `radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255,255,255,0.6), transparent 55%)`,
            }}
            aria-hidden
          />
        </div>
      </CardEffects>
    </div>
  );
}

/**
 * One card, full screen (from the binder): tilt it around in 3D, and for your own cards,
 * exchange copies for points (bottom left) or spend duplicates on effects (bottom right).
 * ?user= shows someone else's card, to look at only.
 */
export default function TcgCardPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { cardId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { devMode } = useDevMode();
  const ownerId = searchParams.get("user") ?? user?.id ?? null;
  const isOwn = !!user?.id && ownerId === user.id;
  // Dev mode: your own cards are the sandbox's
  const sandbox = devMode && isOwn;

  const [loaded, setLoaded] = useState<{ card: Card | null; setSize: number; count: number; effectLevel: number; equipped: TcgCardEffect | null } | null>(null);
  const [points, setPoints] = useState<number | null>(null);
  // The effect playing on the card (one at a time), restarted each time `key` goes up
  const [playing, setPlaying] = useState<{ effect: TcgCardEffect; key: number } | null>(null);
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [amount, setAmount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 300 : Math.min(320, window.innerWidth - 64)));

  useEffect(() => {
    const resize = () => setWidth(Math.min(320, window.innerWidth - 64));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    Promise.all([getAllTcgCards(), getOwnedCard(ownerId, cardId, sandbox)]).then(([cards, owned]) => {
      if (cancelled) return;
      const card = cards.find((c) => c.id === cardId) ?? null;
      setLoaded({ card, setSize: card ? cards.filter((c) => c.pack_id === card.pack_id).length : 0, ...owned });
    });
    if (isOwn) {
      getGameProfile(ownerId).then((profile) => {
        if (!cancelled) setPoints(profile?.points ?? 0);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [ownerId, cardId, sandbox, isOwn]);

  const back = () => {
    // Back where they came from (the binder), or to the binder when opened straight from a link
    if ((window.history.state as { idx?: number } | null)?.idx) navigate(-1);
    else navigate("/scoutcg?tab=binder");
  };

  const header = (
    <div className="flex items-center justify-between gap-3">
      <Button variant="ghost" size="sm" className="gap-2 px-2" onClick={back}>
        <ArrowLeft className="h-4 w-4" />
        Binder
      </Button>
      {isOwn && (
        <Badge variant="outline" className="gap-1.5 border-yellow-500/40 bg-yellow-500/10 text-sm font-semibold text-yellow-400">
          <Coins className="h-3.5 w-3.5" />
          {points == null ? "—" : points.toLocaleString()} pts
        </Badge>
      )}
    </div>
  );

  if (!loaded) {
    return (
      <div className="mx-auto min-h-screen max-w-3xl space-y-5 bg-background px-4 py-5">
        {header}
        <p className="py-10 text-center text-muted-foreground">Loading card...</p>
      </div>
    );
  }
  const { card, setSize, count, effectLevel, equipped } = loaded;
  if (!card || count === 0) {
    return (
      <div className="mx-auto min-h-screen max-w-3xl space-y-5 bg-background px-4 py-5">
        {header}
        <p className="py-10 text-center text-muted-foreground">{card ? `${isOwn ? "You don't" : "They don't"} have this card.` : "That card doesn't exist."}</p>
      </div>
    );
  }

  const play = (effect: TcgCardEffect) => setPlaying((current) => ({ effect, key: (current?.key ?? 0) + 1 }));
  const valueEach = TCG_EXCHANGE_POINTS[card.rarity];
  const duplicates = count - 1;
  const next = TCG_CARD_EFFECTS[effectLevel];

  const openExchange = () => {
    // Duplicates first, so the card stays in the binder unless they choose otherwise
    setAmount(Math.max(1, duplicates));
    setExchangeOpen(true);
  };

  const exchange = async () => {
    if (!user?.id) return;
    setBusy(true);
    try {
      const result = await exchangeTcgCards(card, amount, user.id);
      setPoints(result.points);
      setLoaded({ ...loaded, count: result.count, ...(result.count === 0 ? { effectLevel: 0, equipped: null } : {}) });
      setExchangeOpen(false);
      toast({ title: `Exchanged ${amount} for ${(valueEach * amount).toLocaleString()} pts` });
      if (result.count === 0) back();
    } catch (error) {
      toast({ title: "Couldn't exchange", description: (error as { message?: string })?.message || "Try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const upgrade = async () => {
    if (!user?.id || !next) return;
    setBusy(true);
    try {
      const result = await upgradeTcgCard(card.id, user.id);
      // The new effect is equipped
      setLoaded({ ...loaded, count: result.count, effectLevel: result.effectLevel, equipped: next.id });
      setUpgradeOpen(false);
      toast({ title: `${next.name} unlocked!`, description: `${card.team_name} now plays with ${next.name}.` });
      // Show it off on the big card
      play(next.id);
    } catch (error) {
      toast({ title: "Couldn't upgrade", description: (error as { message?: string })?.message || "Try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  // Equips an unlocked effect (only one plays at a time), or the one picked from the upgrade screen
  const equip = async (effect: TcgCardEffect) => {
    if (!user?.id || !isOwn || effect === equipped) return;
    const before = equipped;
    setLoaded({ ...loaded, equipped: effect });
    try {
      await equipTcgCardEffect(card.id, effect, user.id);
    } catch (error) {
      setLoaded((current) => (current ? { ...current, equipped: before } : current));
      toast({ title: "Couldn't equip that effect", description: (error as { message?: string })?.message || "Try again.", variant: "destructive" });
    }
  };

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background">
      <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-5 pb-28">
        {header}
        <div className="text-center">
          <h1 className="text-2xl font-bold">{card.team_name}</h1>
          <p className="text-sm text-muted-foreground">{TCG_RARITY_LABEL[card.rarity]}</p>
        </div>

        <div className="flex justify-center py-6">
          <div className="relative">
            <CardViewer card={card} setSize={setSize} width={width} effects={playing ? [playing.effect] : []} playKey={playing?.key ?? 0} />
            {/* How many they have, as in the binder */}
            {count > 1 && (
              <span className="pointer-events-none absolute -bottom-2 -right-2 rounded-full bg-primary px-2.5 py-0.5 text-sm font-bold tabular-nums text-primary-foreground shadow-md ring-2 ring-background">
                x{count}
              </span>
            )}
          </div>
        </div>

        {/* The unlocked effects: tap one to play it (and, on your own card, equip it: only one plays) */}
        {effectLevel > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {TCG_CARD_EFFECTS.slice(0, effectLevel).map((effect) => {
              const on = effect.id === equipped;
              return (
                <button
                  key={effect.id}
                  type="button"
                  onClick={() => {
                    play(effect.id);
                    void equip(effect.id);
                  }}
                  aria-pressed={on}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold transition-colors ${
                    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-secondary text-secondary-foreground hover:bg-accent"
                  }`}
                >
                  {on ? <Check className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {effect.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Exchange (bottom left) and Upgrade (bottom right), for your own cards */}
      {isOwn && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border/50 bg-background/90 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
            <Button variant="outline" className="gap-1.5" onClick={openExchange}>
              <Coins className="h-4 w-4" />
              Exchange
            </Button>
            <Button className="gap-1.5" onClick={() => setUpgradeOpen(true)}>
              <Sparkles className="h-4 w-4" />
              Upgrade
            </Button>
          </div>
        </div>
      )}

      <Dialog open={exchangeOpen} onOpenChange={(open) => !busy && setExchangeOpen(open)}>
        <DialogContent className="max-w-sm">
          <DialogTitle>Exchange {card.team_name}</DialogTitle>
          <DialogDescription>
            {TCG_RARITY_LABEL[card.rarity]} cards are worth {valueEach.toLocaleString()} pts each. You have {count}.
          </DialogDescription>
          <div className="flex items-center justify-center gap-3 py-2">
            <Button variant="outline" size="icon" onClick={() => setAmount((n) => Math.max(1, n - 1))} disabled={amount <= 1} aria-label="One fewer">
              <Minus className="h-4 w-4" />
            </Button>
            <input
              type="number"
              min={1}
              max={count}
              value={amount}
              onChange={(event) => setAmount(Math.max(1, Math.min(count, Math.floor(Number(event.target.value) || 1))))}
              className="h-10 w-20 rounded-md border bg-background text-center text-lg font-bold tabular-nums"
              aria-label="How many to exchange"
            />
            <Button variant="outline" size="icon" onClick={() => setAmount((n) => Math.min(count, n + 1))} disabled={amount >= count} aria-label="One more">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex justify-center gap-2">
            {duplicates > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setAmount(duplicates)}>
                All duplicates ({duplicates})
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setAmount(count)}>
              All ({count})
            </Button>
          </div>
          {amount === count && (
            <p className="rounded-md bg-destructive/10 p-2 text-center text-xs text-destructive">
              That's every copy: the card will leave your binder{effectLevel > 0 ? ", along with its effects" : ""}.
            </p>
          )}
          <Button className="gap-1.5" onClick={exchange} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
            Exchange {amount} for {(valueEach * amount).toLocaleString()} pts
          </Button>
        </DialogContent>
      </Dialog>

      {upgradeOpen && (
        <UpgradeScreen
          card={card}
          setSize={setSize}
          count={count}
          effectLevel={effectLevel}
          equipped={equipped}
          busy={busy}
          onUpgrade={upgrade}
          onEquip={(effect) => void equip(effect)}
          onClose={() => setUpgradeOpen(false)}
        />
      )}
    </div>
  );
}
