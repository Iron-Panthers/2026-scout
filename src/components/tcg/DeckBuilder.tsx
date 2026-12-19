import { useEffect, useMemo, useRef, useState } from "react";
import { BackButton } from "@/components/BackButton";
import { Loader2, Minus, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useDevMode } from "@/contexts/DevModeContext";
import { useToast } from "@/hooks/use-toast";
import { getAllTcgCards, getBinder, setCodeFor, TCG_RARITIES, type TcgCard as Card_ } from "@/lib/tcg";
import {
  deckProblems,
  deleteTcgDeck,
  getTcgDecks,
  isRobotCard,
  pruneDeck,
  saveTcgDeck,
  SCOUTCG_DECK_SIZE,
  SCOUTCG_MAX_COPIES,
  SCOUTCG_MAX_ROBOTS,
  SCOUTCG_MIN_NON_ROBOTS,
  type TcgDeck,
} from "@/lib/scoutcg";
import { TcgCard } from "./TcgCard";
import { CardEffectsScreen } from "./UpgradeScreen";

/** The deck being edited: a saved one (with its id) or a new one. */
interface Draft {
  id?: string;
  name: string;
  card_ids: string[];
}

/** How long a press has to last to pull a card up for a closer look (ms). */
const HOLD_MS = 450;

/** The deck's other cards are laid out this many to a row (3 rows of 7 hold a full deck's 21). */
const OTHER_COLUMNS = 7;

const byRarityThenNumber = (a: Card_, b: Card_) =>
  TCG_RARITIES.indexOf(b.rarity) - TCG_RARITIES.indexOf(a.rarity) || a.pack_id.localeCompare(b.pack_id) || a.number - b.number;

/** The ScouTCG page's Decks tab: build decks from the cards you own. */
export function DeckBuilder({ userId }: { userId: string }) {
  const { toast } = useToast();
  // Dev mode builds from (and saves to) the sandbox, like its binder
  const { devMode } = useDevMode();
  const [loaded, setLoaded] = useState<{ for: string; cards: Card_[]; owned: Map<string, number>; decks: TcgDeck[] } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  // Asking before the deck being edited is deleted
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The card pulled up by pressing and holding it, and the hold in progress
  const [viewing, setViewing] = useState<Card_ | null>(null);
  // A card in the deck held to give it an effect (the full-screen effects page)
  const [upgrading, setUpgrading] = useState<Card_ | null>(null);
  const hold = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const loadKey = `${userId}:${devMode}`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([getAllTcgCards(), getBinder(userId, devMode), getTcgDecks(userId)]).then(([cards, owned, saved]) => {
      if (cancelled) return;
      // Cards no longer owned just come out of the decks (and those decks are saved that way)
      const byId = new Map(cards.map((card) => [card.id, card]));
      const decks = saved.map((deck) => {
        const card_ids = pruneDeck(deck.card_ids, byId, owned);
        if (card_ids.length === deck.card_ids.length) return deck;
        saveTcgDeck(userId, { id: deck.id, name: deck.name, card_ids }).catch((error) => console.error("Error trimming deck:", error));
        return { ...deck, card_ids };
      });
      setLoaded({ for: `${userId}:${devMode}`, cards, owned, decks });
      setDraft(null);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, devMode]);

  const cardsById = useMemo(() => new Map((loaded?.cards ?? []).map((card) => [card.id, card])), [loaded]);
  const setSizes = useMemo(() => {
    const sizes = new Map<string, number>();
    for (const card of loaded?.cards ?? []) sizes.set(card.pack_id, (sizes.get(card.pack_id) ?? 0) + 1);
    return sizes;
  }, [loaded]);

  if (!loaded || loaded.for !== loadKey) return <p className="py-10 text-center text-muted-foreground">Loading decks...</p>;

  const ownedCards = loaded.cards.filter((card) => (loaded.owned.get(card.id) ?? 0) > 0).sort(byRarityThenNumber);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const saved = await saveTcgDeck(userId, { ...draft, name: draft.name.trim() || "Untitled deck" });
      setLoaded((prev) =>
        prev ? { ...prev, decks: draft.id ? prev.decks.map((deck) => (deck.id === saved.id ? saved : deck)) : [...prev.decks, saved] } : prev
      );
      setDraft({ id: saved.id, name: saved.name, card_ids: saved.card_ids });
      toast({ title: "Deck saved" });
    } catch (error) {
      toast({ title: "Couldn't save the deck", description: error instanceof Error ? error.message : String(error), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setConfirmingDelete(false);
    if (!draft?.id) return;
    try {
      await deleteTcgDeck(userId, draft.id);
      setLoaded((prev) => (prev ? { ...prev, decks: prev.decks.filter((deck) => deck.id !== draft.id) } : prev));
      setDraft(null);
    } catch (error) {
      toast({ title: "Couldn't delete the deck", description: error instanceof Error ? error.message : String(error), variant: "destructive" });
    }
  }

  // The deck list
  if (!draft) {
    return (
      <div className="space-y-4">
        {devMode && <p className="text-xs text-muted-foreground">Dev mode: decks are built from the sandbox's cards and saved in the sandbox.</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {loaded.decks.map((deck) => {
            const problems = deckProblems(deck.card_ids, cardsById, loaded.owned);
            const robots = deck.card_ids.filter((id) => {
              const card = cardsById.get(id);
              return card && isRobotCard(card);
            }).length;
            return (
              <button
                key={deck.id}
                type="button"
                className="rounded-lg border bg-card p-4 text-left transition-colors hover:bg-accent/40"
                onClick={() => setDraft({ id: deck.id, name: deck.name, card_ids: deck.card_ids })}
              >
                <p className="truncate font-semibold">{deck.name}</p>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {deck.card_ids.length}/{SCOUTCG_DECK_SIZE} cards · {robots}/{SCOUTCG_MAX_ROBOTS} robots
                </p>
                <p className={`mt-1 text-xs font-medium ${problems.length ? "text-amber-500" : "text-green-500"}`}>
                  {problems.length ? `${problems.length} ${problems.length === 1 ? "problem" : "problems"}` : "Ready to play"}
                </p>
              </button>
            );
          })}
          <button
            type="button"
            className="flex min-h-24 items-center justify-center gap-2 rounded-lg border-2 border-dashed text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
            onClick={() => setDraft({ name: `Deck ${loaded.decks.length + 1}`, card_ids: [] })}
          >
            <Plus className="h-4 w-4" />
            New deck
          </button>
        </div>
        {ownedCards.length === 0 && (
          <p className="text-center text-sm text-muted-foreground">You don't have any cards yet. Open packs in the Packs tab to get some.</p>
        )}
      </div>
    );
  }

  // Editing a deck
  const deckCards = draft.card_ids.map((id) => cardsById.get(id)).filter((card): card is Card_ => !!card);
  const robots = deckCards.filter(isRobotCard);
  const others = deckCards.filter((card) => !isRobotCard(card));
  const problems = deckProblems(draft.card_ids, cardsById, loaded.owned);
  const inDeck = (id: string) => draft.card_ids.filter((cardId) => cardId === id).length;

  function add(card: Card_) {
    setDraft((prev) => (prev ? { ...prev, card_ids: [...prev.card_ids, card.id] } : prev));
  }
  function removeAll(cardId: string) {
    setDraft((prev) => (prev ? { ...prev, card_ids: prev.card_ids.filter((id) => id !== cardId) } : prev));
  }
  function removeOne(cardId: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const index = prev.card_ids.lastIndexOf(cardId);
      return index === -1 ? prev : { ...prev, card_ids: prev.card_ids.filter((_, i) => i !== index) };
    });
  }

  // Why a card can't be added right now (null when it can)
  function cantAdd(card: Card_): string | null {
    if (inDeck(card.id) >= (loaded!.owned.get(card.id) ?? 0)) return "All your copies are in the deck";
    if (draft!.card_ids.length >= SCOUTCG_DECK_SIZE) return "The deck is full";
    if (isRobotCard(card)) {
      if (inDeck(card.id) > 0) return "Robots can't be duplicated";
      if (robots.length >= SCOUTCG_MAX_ROBOTS) return `A deck has at most ${SCOUTCG_MAX_ROBOTS} robots`;
    } else if (inDeck(card.id) >= SCOUTCG_MAX_COPIES) {
      return `A deck has at most ${SCOUTCG_MAX_COPIES} copies of a card`;
    }
    return null;
  }

  // Press and hold a card to pull it up (a card in the deck: to give it an effect); moving
  // (scrolling) cancels the hold
  function startHold(card: Card_, e: React.PointerEvent, inDeck = false) {
    cancelHold();
    const timer = window.setTimeout(() => {
      if (hold.current) hold.current.fired = true;
      if (inDeck) setUpgrading(card);
      else setViewing(card);
    }, HOLD_MS);
    hold.current = { timer, x: e.clientX, y: e.clientY, fired: false };
  }
  function moveHold(e: React.PointerEvent) {
    const h = hold.current;
    if (h && !h.fired && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) cancelHold();
  }
  function cancelHold() {
    if (hold.current && !hold.current.fired) window.clearTimeout(hold.current.timer);
    if (hold.current && !hold.current.fired) hold.current = null;
  }
  // A tap adds the card (or, in the deck, takes one out); the release that ends a hold doesn't
  function tap(card: Card_, reason: string | null) {
    const held = hold.current?.fired;
    hold.current = null;
    if (!held && !reason) add(card);
  }
  function tapOut(card: Card_) {
    const held = hold.current?.fired;
    hold.current = null;
    if (!held) removeOne(card.id);
  }

  // One grid of your cards to add, with a − to take every copy back out
  function cardGrid(title: string, cards: Card_[]) {
    return (
      <section className="space-y-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        {cards.length === 0 ? (
          <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">You don't have any yet.</p>
        ) : (
          <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
            {cards.map((card) => {
              const reason = cantAdd(card);
              const count = inDeck(card.id);
              const left = (loaded!.owned.get(card.id) ?? 0) - count;
              return (
                <div key={card.id} className={`relative transition-transform ${reason ? "" : "hover:-translate-y-1"}`}>
                  <button
                    type="button"
                    className={`block touch-manipulation ${reason ? "cursor-not-allowed opacity-40" : ""}`}
                    style={{ WebkitTouchCallout: "none" }}
                    onClick={() => tap(card, reason)}
                    onPointerDown={(e) => startHold(card, e)}
                    onPointerMove={moveHold}
                    onPointerUp={cancelHold}
                    onPointerLeave={cancelHold}
                    onPointerCancel={cancelHold}
                    onContextMenu={(e) => e.preventDefault()}
                    title={reason ?? `Add ${card.team_name}`}
                    aria-disabled={!!reason}
                  >
                    <TcgCard card={card} setSize={setSizes.get(card.pack_id) ?? 0} setCode={setCodeFor(card.pack_id)} width={120} />
                  </button>
                  {count > 0 && (
                    <button
                      type="button"
                      className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-md ring-2 ring-background hover:scale-110"
                      onClick={() => removeAll(card.id)}
                      title={`Take every ${card.team_name} out of the deck`}
                      aria-label={`Remove all copies of ${card.team_name} from the deck`}
                    >
                      <Minus className="h-4 w-4" strokeWidth={3} />
                    </button>
                  )}
                  <span className="pointer-events-none absolute -bottom-1.5 -right-1.5 rounded-full bg-primary px-2 py-0.5 text-xs font-bold tabular-nums text-primary-foreground shadow-md ring-2 ring-background">
                    x{left}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  // The cards in a deck section as a grid of slots, one per copy (tap one to take it out, hold
  // it to give it an effect), then empty slots for what's left
  function deckGrid(title: string, cards: Card_[], limit: string, columns: number, slots: number) {
    return (
      <section className="space-y-2">
        <h4 className="flex items-baseline justify-between text-sm font-semibold">
          {title}
          <span className="font-normal tabular-nums text-muted-foreground">{limit}</span>
        </h4>
        <DeckSlots
          cards={[...cards].sort(byRarityThenNumber)}
          columns={columns}
          slots={slots}
          renderCard={(card, width) => (
            <button
              type="button"
              className="block touch-manipulation transition-transform hover:-translate-y-0.5"
              style={{ WebkitTouchCallout: "none" }}
              onClick={() => tapOut(card)}
              onPointerDown={(e) => startHold(card, e, true)}
              onPointerMove={moveHold}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onPointerCancel={cancelHold}
              onContextMenu={(e) => e.preventDefault()}
              title={`Take ${card.team_name} out`}
              aria-label={`Take ${card.team_name} out of the deck`}
            >
              <TcgCard card={card} setSize={setSizes.get(card.pack_id) ?? 0} setCode={setCodeFor(card.pack_id)} width={width} />
            </button>
          )}
        />
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Back to the list of decks */}
      <BackButton onClick={() => setDraft(null)} aria-label="Back to decks" />
    <div className="flex flex-col gap-4 lg:flex-row">
      {/* The deck */}
      <Card className="lg:w-96 lg:shrink-0 lg:self-start">
        <CardContent className="space-y-4 p-4">
          <Input value={draft.name} maxLength={40} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Deck name" />
          <p className="text-sm tabular-nums text-muted-foreground">
            {draft.card_ids.length}/{SCOUTCG_DECK_SIZE} cards
          </p>
          {deckGrid("Robots", robots, `${robots.length}/${SCOUTCG_MAX_ROBOTS}`, SCOUTCG_MAX_ROBOTS, SCOUTCG_MAX_ROBOTS)}
          {deckGrid("Other cards", others, `${others.length}`, OTHER_COLUMNS, SCOUTCG_MIN_NON_ROBOTS)}
          {problems.length > 0 && (
            <ul className="space-y-1 rounded-md bg-amber-500/10 p-2 text-xs text-amber-600 dark:text-amber-400">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Button className="flex-1 gap-1.5" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save
            </Button>
            {draft.id && (
              <Button variant="outline" size="icon" onClick={() => setConfirmingDelete(true)} aria-label="Delete deck">
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
          <Dialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
            <DialogContent className="max-w-sm">
              <DialogHeader>
                <DialogTitle>Delete deck?</DialogTitle>
                <DialogDescription>
                  "{draft.name.trim() || "Untitled deck"}" will be deleted. Your cards stay in your binder.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </Button>
                <Button variant="destructive" onClick={() => void remove()}>
                  Delete
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>

      {/* Your cards, to add */}
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm text-muted-foreground">Tap a card to add it to the deck, or press and hold it for a closer look. Tap a card in the deck to take it out, or hold it to give it an effect.</p>
        {ownedCards.length === 0 ? (
          <p className="py-10 text-center text-muted-foreground">You don't have any cards yet.</p>
        ) : (
          <div className="space-y-5">
            {cardGrid("Robots", ownedCards.filter(isRobotCard))}
            {cardGrid("Other cards", ownedCards.filter((card) => !isRobotCard(card)))}
          </div>
        )}
      </div>

      {upgrading && (
        <CardEffectsScreen
          card={upgrading}
          setSize={setSizes.get(upgrading.pack_id) ?? 0}
          userId={userId}
          onClose={() => setUpgrading(null)}
          // Upgrading spends copies, so fewer may be left to put in decks: any over that come
          // straight out (the server trims the saved decks the same way)
          onCountChange={(count) => {
            const owned = new Map(loaded.owned).set(upgrading.id, count);
            setLoaded((prev) =>
              prev ? { ...prev, owned, decks: prev.decks.map((deck) => ({ ...deck, card_ids: pruneDeck(deck.card_ids, cardsById, owned) })) } : prev
            );
            setDraft((prev) => (prev ? { ...prev, card_ids: pruneDeck(prev.card_ids, cardsById, owned) } : prev));
          }}
        />
      )}

      {/* A card pulled up by holding it; tap anywhere around it to put it back */}
      {viewing && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4" onClick={() => setViewing(null)} role="dialog" aria-label={viewing.team_name}>
          <div className="tcg-pop" onClick={(e) => e.stopPropagation()}>
            <TcgCard
              card={viewing}
              setSize={setSizes.get(viewing.pack_id) ?? 0}
              setCode={setCodeFor(viewing.pack_id)}
              width={Math.min(340, window.innerWidth - 48, ((window.innerHeight - 48) * 63) / 88)}
            />
          </div>
        </div>
      )}
    </div>
    </div>
  );
}

/**
 * A fixed grid of deck slots: the cards (one slot per copy), then empty slots up to `slots`
 * (more rows if there are more cards). Cards are sized to fit the grid's width.
 */
function DeckSlots({
  cards,
  columns,
  slots,
  renderCard,
}: {
  cards: Card_[];
  columns: number;
  slots: number;
  renderCard: (card: Card_, width: number) => React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [gridWidth, setGridWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setGridWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const gap = columns > 4 ? 4 : 8;
  const cardWidth = Math.floor((gridWidth - gap * (columns - 1)) / columns);
  const total = Math.max(slots, Math.ceil(cards.length / columns) * columns);
  return (
    <div ref={ref} className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap }}>
      {Array.from({ length: total }, (_, i) =>
        cards[i] ? (
          <div key={i} style={{ aspectRatio: "63 / 88" }}>
            {cardWidth > 0 && renderCard(cards[i], cardWidth)}
          </div>
        ) : (
          <div key={i} className="rounded-md border border-dashed border-muted-foreground/30 bg-muted/30" style={{ aspectRatio: "63 / 88" }} aria-hidden />
        )
      )}
    </div>
  );
}
