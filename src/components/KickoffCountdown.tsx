import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Coins, Gift, Layers, Loader2, Package, Search, Snowflake } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useDevMode } from "@/contexts/DevModeContext";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TcgCard } from "@/components/tcg/TcgCard";
import { PackOpening, TcgPackArt } from "@/components/tcg/PackOpening";
import { PACK_ART, packCover } from "@/components/tcg/packCovers";
import { COSMETICS } from "@/config/cosmetics";
import { CRATE_TIERS } from "@/config/crates";
import { COSMETICS_GRANTED_EVENT } from "@/config/seasonalEvents";
import {
  KICKOFF_COUNTDOWN,
  KICKOFF_DAYS,
  KICKOFF_DAY_COUNT,
  KICKOFF_PREVIEW_EVENT,
  KICKOFF_REWARDED_EVENT,
  isKickoffCountdownOn,
  kickoffDaysLeftAfterToday,
  type KickoffReward,
} from "@/config/kickoffCountdown";
import { claimKickoffCountdown, collectDevKickoffDay, pickKickoffCard } from "@/lib/kickoffCountdown";
import { getTcgPacks, openTcgPack, setCodeFor, TCG_RARITY_LABEL, type PulledCard, type TcgCard as Card, type TcgRarity } from "@/lib/tcg";

/** The popup on screen: a day's rewards, or (pickOnly) just day 14's card still to pick. */
interface Shown {
  day: number;
  pickOnly?: boolean;
  /** A developer's preview, collected in the sandbox. */
  devUserId?: string;
}

/** Time between one reward's reveal and the next's. */
const REVEAL_STAGGER_MS = 350;
const PICKABLE: TcgRarity[] = ["common", "uncommon", "rare", "double_rare", "ultra_rare"];

type PackWithCards = Awaited<ReturnType<typeof getTcgPacks>>[number];

function rewardText(reward: KickoffReward): string {
  switch (reward.kind) {
    case "points":
      return `+${reward.amount.toLocaleString()} points`;
    case "cosmetic":
      return COSMETICS.find((item) => item.id === reward.id)?.name ?? "A cosmetic";
    case "crate":
      return `A free ${CRATE_TIERS.find((tier) => tier.id === reward.tier)?.name ?? "crate"}`;
    case "pack":
      return `A free ${reward.name} pack`;
    case "card":
      return "A card";
    case "card_pick":
      return "A card of your choice";
  }
}

/** One reward, popping in after `delay` ms. */
function RewardTile({
  reward,
  delay,
  cards,
  packs,
}: {
  reward: KickoffReward;
  delay: number;
  cards: Map<string, { card: Card; setSize: number }>;
  packs: PackWithCards[] | null;
}) {
  let art: React.ReactNode;
  let label = rewardText(reward);
  let detail: string | null = null;
  if (reward.kind === "points") {
    art = <Coins className="h-14 w-14 text-yellow-400" />;
  } else if (reward.kind === "cosmetic") {
    const item = COSMETICS.find((each) => each.id === reward.id);
    art = item?.url ? (
      <img src={item.url} alt="" className="h-16 w-16 rounded-lg object-cover shadow-lg" />
    ) : (
      <span className="text-6xl leading-none">{item?.emoji}</span>
    );
    detail = item?.category === "theme" ? "Theme" : "Decoration";
  } else if (reward.kind === "crate") {
    art = <Package className="h-14 w-14 text-amber-500" />;
    detail = "Open it in the Shop's crates";
  } else if (reward.kind === "pack") {
    const pack = packs?.find((each) => each.id === reward.packId);
    art = pack ? (
      <TcgPackArt name={pack.name} cardsPerPack={pack.cards_per_pack} cover={packCover(pack.id, pack.cards)} art={PACK_ART[pack.id]} width={72} />
    ) : (
      <Layers className="h-14 w-14 text-primary" />
    );
    detail = "ScouTCG pack";
  } else if (reward.kind === "card") {
    const found = cards.get(reward.cardId);
    art = found ? (
      <TcgCard card={found.card} setSize={found.setSize} setCode={setCodeFor(found.card.pack_id)} width={96} />
    ) : (
      <Layers className="h-14 w-14 text-primary" />
    );
    if (found) label = found.card.team_name;
    detail = "ScouTCG card";
  } else {
    art = <Gift className="h-14 w-14 text-primary" />;
    detail = "Pick it below";
  }
  return (
    <div className="flex w-32 flex-col items-center gap-2 text-center">
      <div
        className="flex min-h-20 items-center justify-center"
        style={{ animation: `seasonal-reward-pop 700ms cubic-bezier(0.2, 0.9, 0.3, 1.3) ${delay}ms both` }}
      >
        {art}
      </div>
      <div style={{ animation: `seasonal-reward-fade-up 400ms ease-out ${delay + 300}ms both` }}>
        <p className="text-sm font-semibold leading-tight">{label}</p>
        {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
      </div>
    </div>
  );
}

/** A reward drawn small, for its day's square on the countdown. */
function RewardMini({
  reward,
  cards,
  packs,
}: {
  reward: KickoffReward;
  cards: Map<string, { card: Card; setSize: number }>;
  packs: PackWithCards[] | null;
}) {
  if (reward.kind === "points") {
    return (
      <span className="flex flex-col items-center leading-none">
        <Coins className="h-5 w-5 text-yellow-400" />
        <span className="mt-0.5 text-[0.6rem] font-bold tabular-nums">{reward.amount >= 1000 ? `${reward.amount / 1000}k` : reward.amount}</span>
      </span>
    );
  }
  if (reward.kind === "cosmetic") {
    const item = COSMETICS.find((each) => each.id === reward.id);
    return item?.url ? (
      <img src={item.url} alt="" className="h-7 w-7 rounded object-cover" />
    ) : (
      <span className="text-2xl leading-none">{item?.emoji}</span>
    );
  }
  if (reward.kind === "crate") return <Package className={`h-6 w-6 ${reward.tier === "rare" ? "text-purple-400" : "text-amber-500"}`} />;
  if (reward.kind === "pack") {
    const pack = packs?.find((each) => each.id === reward.packId);
    return pack ? (
      <TcgPackArt name={pack.name} cover={packCover(pack.id, pack.cards)} art={PACK_ART[pack.id]} width={22} />
    ) : (
      <Layers className="h-6 w-6 text-sky-500" />
    );
  }
  if (reward.kind === "card") {
    const image = cards.get(reward.cardId)?.card.image_url;
    return image ? (
      <img src={image} alt="" className="h-7 w-6 rounded-sm object-cover ring-1 ring-yellow-400" referrerPolicy="no-referrer" />
    ) : (
      <Layers className="h-6 w-6 text-primary" />
    );
  }
  return <Gift className="h-6 w-6 text-pink-500" />;
}

const DAYS_PER_PAGE = 7;

/** How long today's present takes to burst open before its gift shows (ms). */
const PRESENT_OPEN_MS = 520;

/**
 * The countdown as an advent calendar, 7 days at a time (arrows for the others, starting on
 * today's week): a wrapped present for each day. Past days' are open, showing what was in them;
 * today's wiggles until it's tapped (`onOpen`), then bursts open; later days' stay wrapped.
 */
function CountdownTrack({
  day,
  cards,
  packs,
  opened,
  onOpen,
}: {
  day: number;
  cards: Map<string, { card: Card; setSize: number }>;
  packs: PackWithCards[] | null;
  opened: boolean;
  onOpen: () => void;
}) {
  const pages = Math.ceil(KICKOFF_DAY_COUNT / DAYS_PER_PAGE);
  const [page, setPage] = useState(() => Math.floor((Math.max(1, day) - 1) / DAYS_PER_PAGE));
  // Today's present bursting open, before its gift shows
  const [bursting, setBursting] = useState(false);
  useEffect(() => {
    if (!bursting) return;
    const timer = window.setTimeout(() => {
      setBursting(false);
      onOpen();
    }, PRESENT_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [bursting, onOpen]);

  const first = page * DAYS_PER_PAGE;
  const days = KICKOFF_DAYS.slice(first, first + DAYS_PER_PAGE);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" className="h-7 w-7" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous week">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="text-xs font-medium text-muted-foreground">
          Days {first + 1}–{first + days.length}
        </span>
        <Button variant="ghost" size="icon" className="h-7 w-7" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next week">
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {days.map((each, index) => {
          const number = first + index + 1;
          const isToday = number === day;
          const isOpen = number < day || (isToday && opened);
          const canOpen = isToday && !opened && !bursting;
          const box = `relative flex aspect-[3/4] w-full flex-col items-center justify-between rounded-md border px-0.5 py-1 ${
            isToday
              ? "border-primary bg-primary/15 ring-2 ring-primary/40"
              : isOpen
                ? "border-primary/40 bg-primary/10"
                : "border-border bg-muted/50"
          }`;
          const inside = (
            <>
              <span className={`text-[0.6rem] font-semibold leading-none ${isOpen || isToday ? "text-primary" : "text-muted-foreground"}`}>{number}</span>
              <div className="flex flex-1 items-center justify-center gap-0.5">
                {isOpen ? (
                  // The gift, popping out of today's present once it's opened
                  <div
                    className={`flex items-center justify-center gap-0.5 ${number < day ? "opacity-60" : ""}`}
                    style={isToday ? { animation: "seasonal-reward-pop 600ms cubic-bezier(0.2, 0.9, 0.3, 1.3) both" } : undefined}
                  >
                    {each.rewards.map((reward, i) => (
                      <RewardMini key={i} reward={reward} cards={cards} packs={packs} />
                    ))}
                  </div>
                ) : (
                  <Gift
                    className={`h-7 w-7 ${
                      isToday
                        ? `text-primary ${bursting ? "kickoff-present-burst" : "kickoff-present-wiggle"}`
                        : "text-muted-foreground/50"
                    }`}
                  />
                )}
              </div>
              {number < day && (
                <span className="absolute right-0.5 top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="h-2.5 w-2.5" strokeWidth={3} />
                </span>
              )}
            </>
          );
          return canOpen ? (
            <button
              key={number}
              type="button"
              onClick={() => setBursting(true)}
              className={`${box} cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-primary`}
              aria-label={`Open your day ${number} present`}
            >
              {inside}
            </button>
          ) : (
            <div
              key={number}
              className={box}
              title={isOpen ? `Day ${number}: ${each.rewards.map(rewardText).join(" + ")}` : `Day ${number}`}
            >
              {inside}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Day 14: any Common to Legendary card from the packs on sale, searched and picked. */
function CardPicker({ packs, onPick, picking }: { packs: PackWithCards[]; onPick: (card: Card) => void; picking: boolean }) {
  const [query, setQuery] = useState("");
  const [rarity, setRarity] = useState<TcgRarity | null>(null);
  const [selected, setSelected] = useState<Card | null>(null);
  const all = useMemo(
    () => packs.flatMap((pack) => pack.cards.filter((card) => PICKABLE.includes(card.rarity)).map((card) => ({ card, setSize: pack.cards.length }))),
    [packs]
  );
  const search = query.trim().toLowerCase();
  const shown = all.filter(
    ({ card }) =>
      (!rarity || card.rarity === rarity) &&
      (!search || card.team_name.toLowerCase().includes(search) || String(card.team_number).includes(search))
  );
  const selectedSetSize = selected ? all.find(({ card }) => card.id === selected.id)?.setSize ?? 0 : 0;

  return (
    <div className="space-y-3">
      {selected && (
        <div className="flex justify-center">
          <TcgCard card={selected} setSize={selectedSetSize} setCode={setCodeFor(selected.pack_id)} width={150} />
        </div>
      )}
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search cards..." className="pl-8" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PICKABLE.map((each) => (
          <Button
            key={each}
            size="sm"
            variant={rarity === each ? "default" : "outline"}
            className="h-7 px-2 text-xs"
            onClick={() => setRarity(rarity === each ? null : each)}
          >
            {TCG_RARITY_LABEL[each]}
          </Button>
        ))}
      </div>
      {/* The cards themselves, small, to tap on (the one picked is shown big above) */}
      <div className="max-h-72 overflow-y-auto rounded-md border border-border p-2">
        {shown.length === 0 ? (
          <p className="p-3 text-center text-sm text-muted-foreground">No cards found.</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,84px)] justify-center gap-2">
            {shown.map(({ card, setSize }) => (
              <button
                key={card.id}
                type="button"
                onClick={() => setSelected(card)}
                aria-label={`${card.team_name}, ${TCG_RARITY_LABEL[card.rarity]}`}
                aria-pressed={selected?.id === card.id}
                className={`rounded-[0.55rem] transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  selected?.id === card.id ? "scale-105 ring-[3px] ring-primary ring-offset-2 ring-offset-background" : ""
                }`}
              >
                <TcgCard card={card} setSize={setSize} setCode={setCodeFor(card.pack_id)} width={84} />
              </button>
            ))}
          </div>
        )}
      </div>
      <Button className="w-full" disabled={!selected || picking} onClick={() => selected && onPick(selected)}>
        {picking ? <Loader2 className="h-4 w-4 animate-spin" /> : selected ? `Take ${selected.team_name}` : "Pick a card"}
      </Button>
    </div>
  );
}

/**
 * The 2026 Kickoff Countdown's daily popup: claims today's reward when the app's opened (and when
 * it's come back to) during the event, then shows it. Developers can preview and collect any
 * day's in the sandbox (Settings → Developer).
 */
export default function KickoffCountdown() {
  const { user } = useAuth();
  const { devMode } = useDevMode();
  const { toast } = useToast();
  const userId = user?.id;
  const [shown, setShown] = useState<Shown | null>(null);
  const [packs, setPacks] = useState<PackWithCards[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Today's present opened (tapped on the calendar), showing what's in it
  const [unwrapped, setUnwrapped] = useState(false);
  const openPresent = useCallback(() => setUnwrapped(true), []);
  // The day's free pack: being opened (its pulls on screen, the popup out of the way), and done
  const [packPull, setPackPull] = useState<{ pack: PackWithCards; pulled: PulledCard[]; godPack: boolean } | null>(null);
  const [packDone, setPackDone] = useState(false);
  const [packBusy, setPackBusy] = useState(false);

  // Claim today's reward on opening the app (not in the sandbox, which has its own)
  useEffect(() => {
    if (!userId || devMode) return;
    let running = false;
    const claim = async () => {
      if (running || document.visibilityState !== "visible" || !isKickoffCountdownOn()) return;
      running = true;
      try {
        const result = await claimKickoffCountdown();
        if (!result) return;
        if (result.new) {
          window.dispatchEvent(new Event(KICKOFF_REWARDED_EVENT));
          window.dispatchEvent(new Event(COSMETICS_GRANTED_EVENT));
          setPicked(null);
          setUnwrapped(false);
          setPackDone(false);
          setShown({ day: result.day });
        } else if (result.cardPickPending) {
          setPicked(null);
          setShown((current) => current ?? { day: 14, pickOnly: true });
        }
      } finally {
        running = false;
      }
    };
    void claim();
    document.addEventListener("visibilitychange", claim);
    return () => document.removeEventListener("visibilitychange", claim);
  }, [userId, devMode]);

  // Developers: any day's popup, collected in the sandbox
  useEffect(() => {
    if (!userId) return;
    const preview = (event: Event) => {
      const day = (event as CustomEvent<{ day: number }>).detail?.day;
      if (!devMode || !day || day < 1 || day > KICKOFF_DAY_COUNT) return;
      collectDevKickoffDay(userId, day);
      window.dispatchEvent(new Event(KICKOFF_REWARDED_EVENT));
      window.dispatchEvent(new Event(COSMETICS_GRANTED_EVENT));
      setPicked(null);
      setUnwrapped(false);
      setPackDone(false);
      setShown({ day, devUserId: userId });
    };
    window.addEventListener(KICKOFF_PREVIEW_EVENT, preview);
    return () => window.removeEventListener(KICKOFF_PREVIEW_EVENT, preview);
  }, [userId, devMode]);

  // The cards, for showing a card reward (and day 13's on the countdown) or picking one
  const needsCards = !!shown;
  useEffect(() => {
    if (!needsCards || packs) return;
    let cancelled = false;
    getTcgPacks().then((list) => {
      if (!cancelled) setPacks(list);
    });
    return () => {
      cancelled = true;
    };
  }, [needsCards, packs]);
  const cardsById = useMemo(
    () => new Map((packs ?? []).flatMap((pack) => pack.cards.map((card) => [card.id, { card, setSize: pack.cards.length }] as const))),
    [packs]
  );

  if (!shown) return null;
  const { day } = shown;
  const today = KICKOFF_DAYS[day - 1];
  // A card still to pick (from an earlier day 14) has its present open already
  const opened = unwrapped || !!shown.pickOnly;
  const rewards = shown.pickOnly || !opened ? [] : today.rewards;
  const hasPick = today.rewards.some((reward) => reward.kind === "card_pick");
  // Once its present's open, day 14's card has to be picked before the popup closes
  const mustPick = hasPick && opened && !picked;
  // How far they can still get, opening the app every day from tomorrow on
  const reachable = Math.min(KICKOFF_DAY_COUNT, day + kickoffDaysLeftAfterToday());

  // The free pack, opened right here (it's theirs as a bonus pack until then, so if this fails or
  // they leave, it waits in ScouTCG's packs)
  const packReward = opened ? today.rewards.find((reward) => reward.kind === "pack") : undefined;
  const mustOpenPack = !!packReward && !packDone;
  const openPack = async () => {
    if (packReward?.kind !== "pack" || !userId) return;
    const pack = packs?.find((each) => each.id === packReward.packId);
    if (!pack) return;
    setPackBusy(true);
    try {
      const result = await openTcgPack(pack, userId, false, true);
      window.dispatchEvent(new Event(KICKOFF_REWARDED_EVENT));
      setPackPull({ pack, pulled: result.pulled, godPack: result.godPack });
    } catch (error) {
      const message = error instanceof Error ? error.message : (error as { message?: string })?.message;
      toast({ title: "Couldn't open the pack", description: `${message || "Try again."} It's waiting in ScouTCG's packs.`, variant: "destructive" });
      setPackDone(true);
    } finally {
      setPackBusy(false);
    }
  };

  const pick = async (card: Card) => {
    setPicking(true);
    try {
      await pickKickoffCard(card.id, shown.devUserId);
      setPicked(card.team_name);
      toast({ title: `${card.team_name} is yours!`, description: "It's in your ScouTCG binder." });
    } catch (error) {
      toast({ title: "Couldn't take that card", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
    } finally {
      setPicking(false);
    }
  };

  return (
    <>
    {/* The free pack's pulls, over everything (the popup steps aside until it's done) */}
    {packPull && (
      <PackOpening
        packName={packPull.pack.name}
        cardsPerPack={packPull.pack.cards_per_pack}
        cover={packCover(packPull.pack.id, packPull.pack.cards)}
        art={PACK_ART[packPull.pack.id]}
        setSize={packPull.pack.cards.length}
        setCode={setCodeFor(packPull.pack.id)}
        pulled={[packPull.pulled]}
        godPacks={[packPull.godPack]}
        onClose={() => {
          setPackPull(null);
          setPackDone(true);
        }}
      />
    )}
    <Dialog
      open={!packPull}
      onOpenChange={(open) => {
        // Day 14's card has to be picked before it closes
        if (!open && !mustPick) setShown(null);
      }}
    >
      <DialogContent className="seasonal-reward max-h-[90vh] overflow-y-auto sm:max-w-md" showCloseButton={!mustPick}>
        <DialogHeader>
          <p className="flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-primary">
            <Snowflake className="h-3.5 w-3.5" />
            {KICKOFF_COUNTDOWN.name}
            {shown.devUserId && " · Sandbox"}
          </p>
          <DialogTitle className="text-center text-2xl">
            {shown.pickOnly ? "Pick your card" : opened ? today.message ?? `Day ${day}` : `Day ${day}`}
          </DialogTitle>
          {/* Read out only (shown just for a card still to pick) */}
          <DialogDescription className={shown.pickOnly ? "text-center" : "sr-only"}>
            {shown.pickOnly
              ? "Your day 14 reward: any Common to Legendary card."
              : opened
                ? today.rewards.map(rewardText).join(", ")
                : `Your day ${day} present, to open on the calendar below`}
          </DialogDescription>
        </DialogHeader>

        {rewards.length > 0 && (
          <div className="flex flex-wrap justify-center gap-4 py-2">
            {rewards.map((reward, index) => (
              <RewardTile key={index} reward={reward} delay={index * REVEAL_STAGGER_MS} cards={cardsById} packs={packs} />
            ))}
          </div>
        )}

        {hasPick &&
          opened &&
          (picked ? (
            <p className="text-center text-sm font-medium text-green-600 dark:text-green-400">{picked} added to your binder!</p>
          ) : packs ? (
            <CardPicker packs={packs} onPick={pick} picking={picking} />
          ) : (
            <div className="flex justify-center py-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ))}

        {/* The countdown, a week at a time: a square per day with its reward on it */}
        <div className="space-y-2">
          <CountdownTrack key={day} day={day} cards={cardsById} packs={packs} opened={opened} onOpen={openPresent} />
          {!shown.devUserId && day < KICKOFF_DAY_COUNT && (
            <p className="text-center text-xs text-muted-foreground">
              {reachable >= KICKOFF_DAY_COUNT
                ? "Open the app every day through Jan 9 to reach day 22!"
                : `You can reach day ${reachable} by Jan 9.`}
            </p>
          )}
        </div>

        <DialogFooter className="sm:justify-center">
          {opened && mustOpenPack && (
            <Button
              className="w-full sm:w-40"
              disabled={packBusy || !packs}
              style={{ animation: `seasonal-reward-fade-up 300ms ease-out ${rewards.length * REVEAL_STAGGER_MS + 300}ms both` }}
              onClick={openPack}
            >
              {packBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Open pack"}
            </Button>
          )}
          {opened && !mustOpenPack && (
          <Button
            className="w-full sm:w-40"
            disabled={mustPick}
            style={{ animation: `seasonal-reward-fade-up 300ms ease-out ${rewards.length * REVEAL_STAGGER_MS + 300}ms both` }}
            onClick={() => setShown(null)}
          >
            {mustPick ? "Pick a card first" : "Awesome!"}
          </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
