import { useEffect, useState } from "react";
import { Coins, Eye, Gift, Layers, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getGameProfile } from "@/lib/gameProfiles";
import { KICKOFF_REWARDED_EVENT } from "@/config/kickoffCountdown";
import { useToast } from "@/hooks/use-toast";
import { useDevMode } from "@/contexts/DevModeContext";
import { unlockAchievement } from "@/lib/achievements";
import { getBinder, getFreePackAvailable, getTcgPacks, openTcgPack, SECRET_PACK_ID, setCodeFor, TCG_RARITIES, TCG_RARITY_LABEL, type PulledCard, type TcgCard, type TcgPack } from "@/lib/tcg";
import { PACK_ART, packCover } from "./packCovers";
import { PackOpening, TcgPackArt } from "./PackOpening";
import { TcgCard as TcgCardView } from "./TcgCard";

type Pack = TcgPack & { cards: TcgCard[]; secretCards: TcgCard[] };

/** Packs opened at once by the bulk button. */
const BULK_PACKS = 10;

/** The achievement for collecting every card in a set. */
const SET_ACHIEVEMENTS: Record<string, string> = { mttd26: "mad_collector", ip26: "dedication" };

const coverOf = (pack: Pack) => packCover(pack.id, pack.cards);

/** ScouTCG's Packs tab: card packs to open, and how much of each set the user has. */
export function TcgPacksTab({
  userId,
  points,
  onPointsChange,
}: {
  userId: string;
  points: number;
  onPointsChange: (points: number) => void;
}) {
  const { toast } = useToast();
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  // The pack being opened, how many at once, and whether it's the free one
  const [opening, setOpening] = useState<{ id: string; times: number; free: boolean; bonus?: boolean } | null>(null);
  // Whether today's free pack (one a day, on any pack) is still there to open
  const [freeAvailable, setFreeAvailable] = useState(false);
  // Bonus packs they have, by pack id (e.g. the Kickoff Countdown's free Iron Panthers pack)
  const [bonusPacks, setBonusPacks] = useState<Record<string, number>>({});
  const [pulled, setPulled] = useState<{ pack: Pack; packs: PulledCard[][]; godPacks: boolean[] } | null>(null);
  // Dev mode only: every card in a pack's set, face up
  const [viewing, setViewing] = useState<Pack | null>(null);
  // Dev mode opens packs into the sandbox's binder, with its points
  const { devMode } = useDevMode();

  useEffect(() => {
    let cancelled = false;
    Promise.all([getTcgPacks(), getBinder(userId, devMode), getFreePackAvailable(userId)]).then(([list, binder, free]) => {
      if (cancelled) return;
      setPacks(list);
      setCounts(binder);
      setFreeAvailable(free);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, devMode]);

  // Bonus packs, kept up to date as the Kickoff Countdown gives them
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getGameProfile(userId).then((profile) => {
        if (!cancelled) setBonusPacks(profile?.bonus_tcg_packs ?? {});
      });
    void load();
    window.addEventListener(KICKOFF_REWARDED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(KICKOFF_REWARDED_EVENT, load);
    };
  }, [userId, devMode]);

  // Completing a set's achievement (once every card in it has been pulled), only once no pack
  // opening is on screen, so it doesn't pop up (and give away a pull) before the cards are shown
  const opened = pulled !== null;
  useEffect(() => {
    if (opened) return;
    for (const pack of packs ?? []) {
      const achievement = SET_ACHIEVEMENTS[pack.id];
      if (achievement && pack.cards.length > 0 && pack.cards.every((card) => counts.has(card.id))) {
        void unlockAchievement(userId, achievement);
      }
    }
  }, [packs, counts, userId, opened]);

  // Opens `times` packs one after another (each is paid for as it's opened); if one fails, the
  // ones already opened are still shown. `free` opens just the day's free pack instead
  const open = async (pack: Pack, times = 1, free = false, bonus = false) => {
    setOpening({ id: pack.id, times, free, bonus });
    const opened: PulledCard[][] = [];
    const godPacks: boolean[] = [];
    try {
      for (let i = 0; i < times; i++) {
        const result = await openTcgPack(pack, userId, free, bonus);
        if (free) setFreeAvailable(false);
        if (bonus) setBonusPacks((current) => ({ ...current, [pack.id]: Math.max(0, (current[pack.id] ?? 0) - 1) }));
        onPointsChange(result.points);
        opened.push(result.pulled);
        godPacks.push(result.godPack);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : (error as { message?: string })?.message;
      toast({
        title: opened.length ? `Opened ${opened.length} of ${times} packs` : "Couldn't open the pack",
        description: message || "Try again.",
        variant: "destructive",
      });
      // e.g. the free pack was already opened on another device
      if (free) void getFreePackAvailable(userId).then(setFreeAvailable);
    } finally {
      setOpening(null);
    }
    if (opened.length === 0) return;
    setPulled({ pack, packs: opened, godPacks });
    setCounts((current) => {
      const next = new Map(current);
      for (const pull of opened.flat()) next.set(pull.card.id, (next.get(pull.card.id) ?? 0) + 1);
      return next;
    });
  };

  if (!packs) {
    return <p className="py-10 text-center text-muted-foreground">Loading packs...</p>;
  }
  if (packs.length === 0) {
    return <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No card packs yet. Check back soon!</p>;
  }

  return (
    <div className="space-y-4">
      {packs.map((pack) => {
        const collected = pack.cards.filter((card) => counts.has(card.id)).length;
        const affordable = points >= pack.cost;
        const affordableBulk = points >= pack.cost * BULK_PACKS;
        return (
          <Card key={pack.id} className="border-border/50">
            <CardContent className="flex flex-col items-center gap-5 p-4 sm:flex-row sm:items-start">
              <TcgPackArt name={pack.name} cardsPerPack={pack.cards_per_pack} cover={coverOf(pack)} art={PACK_ART[pack.id]} width={140} />
              <div className="w-full min-w-0 flex-1 space-y-3">
                <p className="text-lg font-bold">{pack.name}</p>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Collected</span>
                    <span className="tabular-nums">
                      {collected}/{pack.cards.length}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(collected / Math.max(1, pack.cards.length)) * 100}%` }} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* A bonus pack of this one (e.g. from the Kickoff Countdown), opened for free */}
                  {(bonusPacks[pack.id] ?? 0) > 0 && (
                    <Button
                      className="gap-1.5 bg-sky-600 text-white hover:bg-sky-700"
                      onClick={() => open(pack, 1, false, true)}
                      disabled={!!opening}
                      title="A free pack you earned"
                    >
                      {opening?.id === pack.id && opening.bonus ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
                      Bonus pack ({bonusPacks[pack.id]})
                    </Button>
                  )}
                  {/* The day's free pack takes the single-pack button's place until it's opened */}
                  {freeAvailable ? (
                    <Button
                      className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                      onClick={() => open(pack, 1, true)}
                      disabled={!!opening}
                      title="One free pack a day, on any pack"
                    >
                      {opening?.id === pack.id && opening.free ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
                      Free pack (1)
                    </Button>
                  ) : (
                    <Button
                      className="gap-1.5"
                      onClick={() => open(pack)}
                      disabled={!!opening || !affordable}
                      title={affordable ? undefined : `You need ${pack.cost} pts`}
                    >
                      {opening?.id === pack.id && opening.times === 1 && !opening.free && !opening.bonus ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
                      Open for {pack.cost} pts
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    className="gap-1.5"
                    onClick={() => open(pack, BULK_PACKS)}
                    disabled={!!opening || !affordableBulk}
                    title={affordableBulk ? undefined : `You need ${pack.cost * BULK_PACKS} pts`}
                  >
                    {opening?.id === pack.id && opening.times > 1 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Layers className="h-4 w-4" />}
                    Open {BULK_PACKS} for {pack.cost * BULK_PACKS} pts
                  </Button>
                  {devMode && (
                    <Button variant="outline" className="gap-1.5" onClick={() => setViewing(pack)}>
                      <Eye className="h-4 w-4" />
                      All cards
                    </Button>
                  )}
                </div>
                {devMode && <p className="text-xs text-muted-foreground">Dev mode: cards go to the sandbox's binder, not your account.</p>}
              </div>
            </CardContent>
          </Card>
        );
      })}

      {devMode && (
        <Dialog open={!!viewing} onOpenChange={(isOpen) => !isOpen && setViewing(null)}>
          <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto sm:max-w-5xl">
            <DialogTitle>
              {viewing?.name} · all {viewing?.cards.length} cards
              {viewing?.secretCards.length ? ` + ${viewing.secretCards.length} secret rares` : ""}
            </DialogTitle>
            <p className="-mt-2 text-xs text-muted-foreground">Dev mode only. Counts are how many the sandbox has.</p>
            {viewing &&
              [...TCG_RARITIES].reverse().map((rarity) => {
                // Secret rares aren't in the set: they're their own (any pack can pull one, as an extra card)
                const secret = rarity === "secret_rare";
                const cards = (secret ? viewing.secretCards : viewing.cards.filter((card) => card.rarity === rarity)).sort((a, b) => a.number - b.number);
                if (cards.length === 0) return null;
                return (
                  <section key={rarity} className="space-y-2">
                    <h4 className="text-sm font-semibold">
                      {TCG_RARITY_LABEL[rarity]} <span className="font-normal text-muted-foreground">({cards.length})</span>
                    </h4>
                    <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
                      {cards.map((card) => (
                        <div key={card.id} className="relative">
                          <TcgCardView
                            card={card}
                            setSize={secret ? viewing.secretCards.length : viewing.cards.length}
                            setCode={setCodeFor(secret ? SECRET_PACK_ID : viewing.id)}
                            width={130}
                          />
                          <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-primary px-2 py-0.5 text-xs font-bold tabular-nums text-primary-foreground shadow-md ring-2 ring-background">
                            x{counts.get(card.id) ?? 0}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
          </DialogContent>
        </Dialog>
      )}

      {pulled && (
        <PackOpening
          packName={pulled.pack.name}
          cardsPerPack={pulled.pack.cards_per_pack}
          cover={coverOf(pulled.pack)}
          art={PACK_ART[pulled.pack.id]}
          setSize={pulled.pack.cards.length}
          setCode={setCodeFor(pulled.pack.id)}
          pulled={pulled.packs}
          godPacks={pulled.godPacks}
          onClose={() => setPulled(null)}
        />
      )}
    </div>
  );
}
