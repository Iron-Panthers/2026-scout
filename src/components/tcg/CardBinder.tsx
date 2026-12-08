import { useEffect, useMemo, useState } from "react";
import { Layers, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useDevMode } from "@/contexts/DevModeContext";
import { getAllTcgCards, getBinder, getTcgPackInfo, SECRET_PACK_ID, setCodeFor, TCG_RARITIES, type TcgCard as Card, type TcgPackInfo } from "@/lib/tcg";
import { TcgPackArt } from "./PackOpening";
import { PACK_ART, packCover } from "./packCovers";
import { TcgCard } from "./TcgCard";

/** Every TCG card a user has pulled, set by set, with a count pill on duplicates. */
export function CardBinder({ userId, isOwn }: { userId: string; isOwn: boolean }) {
  const [loaded, setLoaded] = useState<{ for: string; cards: Card[]; counts: Map<string, number>; packs: Record<string, TcgPackInfo> } | null>(null);
  const [zoomed, setZoomed] = useState<Card | null>(null);
  // The one set shown (null: every set), picked from the pack select
  const [packFilter, setPackFilter] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // In dev mode your own binder is the sandbox's (other people's are still their real ones)
  const { devMode } = useDevMode();
  const sandbox = devMode && isOwn;
  const loadKey = `${userId}:${sandbox}`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([getAllTcgCards(), getBinder(userId, sandbox), getTcgPackInfo()]).then(([cards, counts, packs]) => {
      if (!cancelled) setLoaded({ for: `${userId}:${sandbox}`, cards, counts, packs });
    });
    return () => {
      cancelled = true;
    };
  }, [userId, sandbox]);

  // Each set's cards, and how many are in it (for "12/34"). Secret rares are their own set, last:
  // only the ones collected (the section doesn't exist until one is), and never a count, so the
  // binder gives nothing away about how many there are
  const sets = useMemo(() => {
    if (!loaded) return [];
    const byPack = new Map<string, Card[]>();
    for (const card of loaded.cards) {
      if (card.pack_id === SECRET_PACK_ID && !loaded.counts.has(card.id)) continue;
      byPack.set(card.pack_id, [...(byPack.get(card.pack_id) ?? []), card]);
    }
    return [...byPack.entries()]
      .map(([packId, cards]) => ({
        packId,
        secret: packId === SECRET_PACK_ID,
        size: cards.length,
        // Every card in the set, Common through Legendary, then by number within a rarity
        cards: [...cards].sort((a, b) => TCG_RARITIES.indexOf(a.rarity) - TCG_RARITIES.indexOf(b.rarity) || a.number - b.number),
        collected: cards.filter((card) => loaded.counts.has(card.id)).length,
      }))
      .sort(
        (a, b) =>
          Number(a.secret) - Number(b.secret) ||
          (loaded.packs[a.packId]?.sortOrder ?? 0) - (loaded.packs[b.packId]?.sortOrder ?? 0)
      );
  }, [loaded]);

  if (!loaded || loaded.for !== loadKey) {
    return <p className="py-10 text-center text-muted-foreground">Loading cards...</p>;
  }
  if (sets.length === 0) {
    return <p className="py-10 text-center text-muted-foreground">No card sets yet.</p>;
  }

  const setSizeOf = (card: Card) => sets.find((set) => set.packId === card.pack_id)?.size ?? 0;
  const nameOf = (packId: string) => loaded.packs[packId]?.name ?? setCodeFor(packId);
  // A set picked before isn't one this binder has (e.g. another person's): every set again
  const shownSet = packFilter && sets.some((set) => set.packId === packFilter) ? packFilter : null;
  const shown = shownSet ? sets.filter((set) => set.packId === shownSet) : sets;
  const pick = (packId: string | null) => {
    setPackFilter(packId);
    setPickerOpen(false);
  };

  return (
    <div className="space-y-6">
      {sandbox && <p className="text-xs text-muted-foreground">Dev mode: these are the sandbox's cards, not your account's.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" className="gap-1.5" onClick={() => setPickerOpen(true)}>
          <Package className="h-4 w-4" />
          Pack select
        </Button>
        <span className="text-sm text-muted-foreground">{shownSet ? nameOf(shownSet) : "All packs"}</span>
      </div>
      {shown.map((set) => (
          <section key={set.packId} className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">{nameOf(set.packId)}</h3>
              {!set.secret && (
                <span className="text-sm tabular-nums text-muted-foreground">
                  {set.collected}/{set.size} collected
                </span>
              )}
            </div>
            <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
              {set.cards.map((card) => {
                const count = loaded.counts.get(card.id) ?? 0;
                // Not pulled yet: a hollow frame in its place, with just its number
                if (count === 0) {
                  return (
                    <div
                      key={card.id}
                      className="flex items-center justify-center rounded-[0.9em] border-2 border-dashed border-muted-foreground/30 bg-muted/20"
                      style={{ width: 150, aspectRatio: "63 / 88", fontSize: 150 / 20 }}
                      aria-label={`Card ${card.number} of ${set.size}, not collected`}
                    >
                      <span className="text-[1.1em] font-bold tabular-nums text-muted-foreground/50">
                        {String(card.number).padStart(3, "0")}
                      </span>
                    </div>
                  );
                }
                return (
                  <button key={card.id} type="button" className="relative transition-transform hover:-translate-y-1" onClick={() => setZoomed(card)}>
                    <TcgCard card={card} setSize={set.size} setCode={setCodeFor(set.packId)} width={150} />
                    {count > 1 && (
                      <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-primary px-2 py-0.5 text-xs font-bold tabular-nums text-primary-foreground shadow-md ring-2 ring-background">
                        x{count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ))}

      {/* Pack select: each set's pack, to show only its cards (or every set) */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogTitle>Pack select</DialogTitle>
          <DialogDescription>Pick a pack to see only its cards.</DialogDescription>
          <div className="flex flex-wrap justify-center gap-4 pt-2">
            <button
              type="button"
              onClick={() => pick(null)}
              className={`flex flex-col items-center gap-2 rounded-xl p-2 transition-colors hover:bg-accent ${shownSet === null ? "ring-2 ring-primary" : ""}`}
            >
              <div
                className="flex items-center justify-center rounded-[0.6em] border-2 border-dashed border-muted-foreground/40 bg-muted/30"
                style={{ width: 120, aspectRatio: "5 / 8" }}
              >
                <Layers className="h-8 w-8 text-muted-foreground" />
              </div>
              <span className="text-sm font-medium">All packs</span>
            </button>
            {sets.map((set) => (
              <button
                key={set.packId}
                type="button"
                onClick={() => pick(set.packId)}
                className={`flex flex-col items-center gap-2 rounded-xl p-2 transition-colors hover:bg-accent ${shownSet === set.packId ? "ring-2 ring-primary" : ""}`}
              >
                <TcgPackArt
                  name={nameOf(set.packId)}
                  // The secret set isn't a pack anyone opens, so it has no card count
                  cardsPerPack={set.secret ? undefined : loaded.packs[set.packId]?.cardsPerPack}
                  cover={packCover(set.packId, set.cards)}
                  art={PACK_ART[set.packId]}
                  width={120}
                />
                <span className="max-w-[120px] text-center text-sm font-medium">{nameOf(set.packId)}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!zoomed} onOpenChange={(open) => !open && setZoomed(null)}>
        {/* No close button: tapping outside the card (or Escape) closes it */}
        <DialogContent showCloseButton={false} className="w-auto max-w-none border-none bg-transparent p-0 shadow-none">
          <DialogTitle className="sr-only">{zoomed?.team_name}</DialogTitle>
          {zoomed && (
            <TcgCard
              card={zoomed}
              setSize={setSizeOf(zoomed)}
              setCode={setCodeFor(zoomed.pack_id)}
              width={Math.min(320, typeof window === "undefined" ? 320 : window.innerWidth - 48)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
