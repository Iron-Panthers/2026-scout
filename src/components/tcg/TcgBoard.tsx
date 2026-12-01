import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, BatteryFull, Flag, Loader2, Lock, ScrollText, UserRound, Wrench, X } from "lucide-react";
import { DndContext, closestCenter, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import { setCodeFor, type TcgCard as Card } from "@/lib/tcg";
import { abilityCost, formatPoints, roundLabel, type TcgMatchView, type TcgPlay } from "@/lib/scoutcg";
import { TcgCard, TcgCardBack } from "./TcgCard";

type ActiveMatch = TcgMatchView & { me: NonNullable<TcgMatchView["me"]>; opponent: NonNullable<TcgMatchView["opponent"]> };

/** Remembers that this round's die was rolled, so reloading the page doesn't ask again. */
const rolledKey = (match: TcgMatchView) => `scoutcg-rolled:${match.id}:${match.turn}`;
function readRolled(match: TcgMatchView): boolean {
  try {
    return sessionStorage.getItem(rolledKey(match)) === "1";
  } catch {
    return false;
  }
}
function saveRolled(match: TcgMatchView) {
  try {
    sessionStorage.setItem(rolledKey(match), "1");
  } catch {
    // Storage blocked: the die just shows again after a reload
  }
}

/** A member card's or tool's photo, small, on the bottom of the robot it's on (tap to see the card). */
function AttachedThumb({ card, size, pending, onView }: { card: Card | undefined; size: number; pending?: boolean; onView: () => void }) {
  const [failed, setFailed] = useState(false);
  if (!card) return null;
  const Icon = card.card_kind === "tool" ? Wrench : UserRound;
  return (
    <button
      type="button"
      className={`pointer-events-auto shrink-0 overflow-hidden rounded-md bg-neutral-800 shadow-md ring-2 ${pending ? "ring-amber-300" : "ring-white/90"}`}
      style={{ width: size, height: size }}
      // Not a drag of the robot, and not a tap on it
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onView();
      }}
      aria-label={`Look at ${card.team_name}${pending ? " (played this round)" : ""}`}
    >
      {card.image_url && !failed ? (
        <img src={card.image_url} alt="" className="h-full w-full object-cover" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-white/80">
          <Icon style={{ width: "55%", height: "55%" }} />
        </span>
      )}
    </button>
  );
}

/** The member card and tools on a robot, as photos along its bottom edge (overlapping when there are many). */
function AttachedThumbs({
  items,
  size,
  card,
  onView,
}: {
  items: Array<{ id: string; pending?: boolean; key: string }>;
  size: number;
  card: (id: string) => Card | undefined;
  onView: (item: { id: string; pending?: boolean; key: string }) => void;
}) {
  if (items.length === 0) return null;
  const overlap = items.length > 3 ? -Math.round(size * 0.45) : 4;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex translate-y-1/2 justify-center">
      {items.map((item, k) => (
        <div key={item.key} style={{ marginLeft: k === 0 ? 0 : overlap }}>
          <AttachedThumb card={card(item.id)} size={size} pending={item.pending} onView={() => onView(item)} />
        </div>
      ))}
    </div>
  );
}

/** The width of an element, kept up to date. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Pip positions on a die face's 3x3 grid (cells 0-8, row by row). */
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

/** A die face with 1-6 pips. */
function DieFace({ value, size = 72 }: { value: number; size?: number }) {
  return (
    <div
      className="grid grid-cols-3 grid-rows-3 rounded-[22%] border-2 border-neutral-300 bg-white p-[14%] shadow-lg"
      style={{ width: size, height: size }}
      aria-label={`Die showing ${value}`}
    >
      {Array.from({ length: 9 }, (_, cell) => (
        <span key={cell} className="flex items-center justify-center">
          {PIPS[value]?.includes(cell) && <span className="block h-[70%] w-[70%] rounded-full bg-neutral-900" />}
        </span>
      ))}
    </div>
  );
}

/** A face-down pile with how many cards are in it. */
function Pile({ count, width, label }: { count: number; width: number; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1" aria-label={`${label}: ${count}`}>
      <div className="relative" style={{ width: width + 6, height: (width * 88) / 63 + 6 }}>
        {count === 0 ? (
          <div className="absolute inset-0 rounded-[0.6em] border-2 border-dashed border-white/30" />
        ) : (
          // A few backs stacked with a small offset (each in its own positioned box: the back itself is position: relative)
          Array.from({ length: Math.min(3, count) }, (_, i) => (
            <div key={i} className="absolute" style={{ left: i * 3, top: i * 3 }}>
              <TcgCardBack width={width} className="shadow-md" />
            </div>
          ))
        )}
      </div>
      <span className="text-[11px] font-semibold tabular-nums text-white/80">
        {label} · {count}
      </span>
    </div>
  );
}

/** The green battery circle: batteries left this round. */
function BatteryCircle({ left, total, hidden, mine }: { left: number; total: number; hidden?: boolean; mine: boolean }) {
  return (
    <div className="flex flex-col items-center gap-0.5" title={hidden ? "Roll the die for batteries" : `${left} of ${total} batteries left`}>
      <div
        className={`flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 shadow-lg ${
          mine ? "border-emerald-200 bg-emerald-500 text-white" : "border-white/40 bg-emerald-800 text-emerald-100"
        }`}
      >
        <BatteryFull className="h-4 w-4" aria-hidden />
        <span className="text-lg font-black leading-none tabular-nums">{hidden ? "?" : left}</span>
      </div>
    </div>
  );
}

/** One of your robots in the lineup: drag it to change the order. */
function SortableRobot({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled: boolean;
  children: (handle: { ref: (el: HTMLElement | null) => void; props: object; dragging: boolean }) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 30 : undefined };
  return (
    <div ref={setNodeRef} style={style} className="flex flex-col items-center">
      {children({ ref: setActivatorNodeRef, props: { ...attributes, ...listeners }, dragging: isDragging })}
    </div>
  );
}

/**
 * The match board for a round in play, on its own page: the opponent's robots across the top and
 * yours along the bottom (drag to order them left to right = matchups 1, 2, 3; tap one to pull it
 * up and switch its ability on), backups off to the side, both decks, your battery circle, a die
 * to roll at the start of the round, and your hand in a fan. Hovering (or pressing) a card in
 * your hand or a backup shows it large in the middle of the screen.
 */
export function TcgBoard({
  match,
  cardsById,
  setSizes,
  busy,
  onLockIn,
  onBack,
  onForfeit,
  log,
}: {
  match: ActiveMatch;
  cardsById: Map<string, Card>;
  setSizes: Map<string, number>;
  busy: boolean;
  onLockIn: (order: string[], plays: TcgPlay[], abilities: string[]) => void;
  /** Back to your matches. */
  onBack: () => void;
  onForfeit: () => void;
  /** The turn log, shown from the header. */
  log?: ReactNode;
}) {
  const me = match.me;
  const them = match.opponent;
  const locked = !!me.submission;
  const card = (id: string) => cardsById.get(id);
  const nameOf = (id: string) => card(id)?.team_name ?? "a card";
  const matchups = match.matchups ?? Math.min(me.playing.length, them.playing?.length ?? 0);

  // Robots fielded this round: the playing ones, with a backup filling in for one sitting out
  const playingIds = me.playing.map((robot) => robot.card_id);
  const backups = me.robots.filter((id) => !playingIds.includes(id));
  const [order, setOrder] = useState<string[]>(() => {
    if (me.submission) return me.submission.order;
    const fill = me.subbed_out ? backups[0] : undefined;
    return playingIds.map((id) => (id === me.subbed_out ? fill : id)).filter((id): id is string => !!id);
  });
  // Member cards and tools that stay on robots from earlier rounds (by robot)
  const lastingMember = me.attached ?? {};
  const lastingTools = me.tools ?? {};
  // Cards from the hand being played onto robots this round (the robot, and the card's place in
  // the hand, so each copy is only used once)
  const [pending, setPending] = useState<Array<{ robot: string; index: number }>>(() => {
    const taken = new Set<number>();
    return (me.submission?.plays ?? []).flatMap((play) => {
      const index = me.hand.findIndex((id, i) => id === play.card_id && !taken.has(i));
      if (index === -1) return [];
      taken.add(index);
      return [{ robot: me.submission!.order[play.slot - 1], index }];
    });
  });
  // Robots whose abilities are switched on
  const [abilitiesOn, setAbilitiesOn] = useState<string[]>(() => me.submission?.abilities ?? []);
  // A member card or tool being dragged from the hand onto a robot: its place in the hand, where
  // the pointer is, and the robot under it
  const [drag, setDrag] = useState<{ index: number; x: number; y: number; over: string | null } | null>(null);
  const dragStart = useRef<{ index: number; x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  // One of your robots pulled up to look at (and to switch its ability on)
  const [raised, setRaised] = useState<string | null>(null);
  // One of the opponent's robots pulled up to look at
  const [viewing, setViewing] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);

  // The die: rolled once per round (the server already knows the number; this reveals it)
  const [rolled, setRolled] = useState(() => locked || readRolled(match));
  const [rolling, setRolling] = useState(false);
  const [face, setFace] = useState(1);
  const [landed, setLanded] = useState(false);
  const rollTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (rollTimer.current) window.clearInterval(rollTimer.current);
    },
    []
  );
  function roll() {
    if (rolling || rolled) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setFace(me.batteries);
      setRolled(true);
      saveRolled(match);
      return;
    }
    setRolling(true);
    let ticks = 0;
    rollTimer.current = window.setInterval(() => {
      ticks++;
      setFace(1 + Math.floor(Math.random() * 6));
      if (ticks >= 12) {
        window.clearInterval(rollTimer.current!);
        rollTimer.current = null;
        setFace(me.batteries);
        setRolling(false);
        setLanded(true);
        // Show where it landed for a moment, then put the batteries in the circle
        window.setTimeout(() => {
          setRolled(true);
          saveRolled(match);
        }, 900);
      }
    }, 75);
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } })
  );
  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setOrder((prev) => arrayMove(prev, prev.indexOf(String(active.id)), prev.indexOf(String(over.id))));
  }

  // Cards played onto a robot that's fielded this round (one swapped out takes its cards back)
  const played = pending.filter((p) => order.includes(p.robot));
  const usedIndexes = new Set(played.map((p) => p.index));
  // A robot can have one member card for the whole match, and any number of tools
  const hasMember = (robot: string) =>
    !!lastingMember[robot] || played.some((p) => p.robot === robot && card(me.hand[p.index])?.card_kind === "member");
  const canTake = (robot: string, cardId: string) => card(cardId)?.card_kind === "tool" || !hasMember(robot);

  // Batteries: an ability costs less with Hex Keys on its robot (ones played this round too), and
  // one that comes to 0 is free and always on
  const toolsOn = (robot: string) => [
    ...(lastingTools[robot] ?? []),
    ...played.filter((p) => p.robot === robot && card(me.hand[p.index])?.card_kind === "tool").map((p) => me.hand[p.index]),
  ];
  const costOf = (id: string) => abilityCost(card(id), toolsOn(id).map(card));
  const isMatched = (id: string) => {
    const index = order.indexOf(id);
    return index !== -1 && index < matchups;
  };
  const switchedOn = abilitiesOn.filter((id) => isMatched(id) && costOf(id) > 0);
  const spent = switchedOn.reduce((sum, id) => sum + costOf(id), 0);
  const left = me.batteries - spent;

  // Dragging a card from the hand: it follows the pointer, and letting go over a robot that can
  // take it plays it there
  function startDrag(index: number, e: React.PointerEvent<HTMLElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { index, x: e.clientX, y: e.clientY };
  }
  function moveDrag(e: React.PointerEvent<HTMLElement>) {
    const start = dragStart.current;
    if (!start) return;
    if (!drag && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8) return;
    setZoom(null);
    // The robot under the pointer (the dragged card itself lets the pointer through)
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-robot]")?.getAttribute("data-robot") ?? null;
    setDrag({ index: start.index, x: e.clientX, y: e.clientY, over });
  }
  function endDrag() {
    if (drag?.over && canTake(drag.over, me.hand[drag.index])) {
      const { over, index } = drag;
      setPending((prev) => [...prev, { robot: over, index }]);
    }
    dragStart.current = null;
    setDrag(null);
  }
  const dragCard = drag ? me.hand[drag.index] : null;

  function lockIn() {
    const plays: TcgPlay[] = played.map((p) => ({ slot: order.indexOf(p.robot) + 1, card_id: me.hand[p.index] }));
    onLockIn(order, plays, switchedOn);
  }

  // Sizes from the board's width
  // Sizes from the board's width and the window's height, so the whole board fits without
  // scrolling on a desktop screen (both rows of robots and both hands add up to about 4.4
  // robot-widths of height; the header, labels and gaps take about 190px)
  const [boardRef, boardWidth] = useWidth<HTMLDivElement>();
  const [viewHeight, setViewHeight] = useState(() => (typeof window === "undefined" ? 900 : window.innerHeight));
  useEffect(() => {
    const onResize = () => setViewHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Your bench (backups) sits in two columns when there are more than two
  const benchCount = backups.filter((id) => !order.includes(id)).length + (me.subbed_out ? 1 : 0);
  const benchColumns = benchCount > 2 ? 2 : 1;
  // Both rows are [side | robots | side] with equal sides, so the robots line up in the middle;
  // a side is wide enough for the bench, Lock in, and the deck and battery circle
  const sideFor = (robot: number) => Math.max(boardWidth < 520 ? 72 : 112, benchColumns * Math.max(40, Math.round(robot * 0.45)) + 8);
  let robotWidth = Math.floor((viewHeight - 190) / 4.4);
  for (let k = 0; k < 3; k++) robotWidth = Math.min(Math.floor((viewHeight - 190) / 4.4), Math.floor((boardWidth - 2 * sideFor(robotWidth) - 48) / 3));
  robotWidth = Math.max(64, Math.min(200, robotWidth));
  const sideWidth = sideFor(robotWidth);
  const rowStyle: CSSProperties = { gridTemplateColumns: `${sideWidth}px auto ${sideWidth}px` };
  const smallWidth = Math.max(40, Math.round(robotWidth * 0.45));
  const handWidth = Math.max(52, Math.min(104, Math.round(robotWidth * 0.72)));
  const bigWidth = Math.min(300, typeof window === "undefined" ? 300 : window.innerWidth - 64);
  // Member cards and tools on a robot, as photos on its bottom edge
  const thumbSize = Math.max(20, Math.round(robotWidth * 0.26));
  const theirThumbs = (robot: string) =>
    [them.attached?.[robot], ...(them.tools?.[robot] ?? [])].filter((id): id is string => !!id).map((id, k) => ({ id, key: `${id}-${k}` }));
  const myThumbs = (robot: string) => [
    ...[lastingMember[robot], ...(lastingTools[robot] ?? [])].filter((id): id is string => !!id).map((id, k) => ({ id, key: `${id}-${k}` })),
    ...played.filter((p) => p.robot === robot).map((p) => ({ id: me.hand[p.index], pending: true, key: `new-${p.index}` })),
  ];

  /** A card on the board (tap it to see it up close; only the hand zooms on hover). */
  const tile = (id: string, width: number, extra?: { dim?: boolean; className?: string; abilityOn?: boolean; batteryCost?: number }) => {
    const c = card(id);
    if (!c) return null;
    return (
      <div className={`${extra?.dim ? "opacity-40 grayscale" : ""} ${extra?.className ?? ""}`}>
        <TcgCard card={c} setSize={setSizes.get(c.pack_id) ?? 0} setCode={setCodeFor(c.pack_id)} width={width} abilityOn={extra?.abilityOn} batteryCost={extra?.batteryCost} />
      </div>
    );
  };

  // Hand fan: cards spread on an arc, the middle one highest. Cards played onto a robot this
  // round leave the hand for good
  const inHand = me.hand.map((id, i) => ({ id, i })).filter(({ i }) => !usedIndexes.has(i));
  const n = inHand.length;
  const spread = Math.min(10, 60 / Math.max(1, n - 1));
  const overlap = Math.min(handWidth * 0.62, Math.max(handWidth * 0.3, (boardWidth - handWidth - 40) / Math.max(1, n - 1)));

  const theirBackups = Math.max(0, (them.robot_count ?? 0) - (them.playing?.length ?? 0));
  // Their hand, face down: fanned like yours, upside down along the top
  const theirHand = them.hand_count ?? 0;
  const theirHandWidth = Math.round(handWidth * 0.6);
  const theirSpread = Math.min(10, 60 / Math.max(1, theirHand - 1));
  const theirOverlap = Math.min(theirHandWidth * 0.62, Math.max(theirHandWidth * 0.3, (boardWidth - theirHandWidth - 40) / Math.max(1, theirHand - 1)));

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[radial-gradient(ellipse_at_center,_#166534_0%,_#14532d_55%,_#052e16_100%)] text-white">
      <div ref={boardRef} className="relative mx-auto flex min-h-full max-w-5xl flex-col px-3 pt-[calc(env(safe-area-inset-top)_+_0.5rem)] pb-2 sm:px-5">
        {/* ---------- Header: back, round, scores ---------- */}
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} className="rounded-full p-1.5 hover:bg-white/10" aria-label="Back to your matches">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">
            {roundLabel(match.turn, match.rounds)}
            {match.turn === match.rounds && match.rounds > 1 ? " · last round" : ""}
          </span>
          <span className="ml-auto text-sm tabular-nums">
            You <strong>{formatPoints(me.score)}</strong> · {them.name ?? "Them"} <strong>{formatPoints(them.score)}</strong>
          </span>
          {log && (
            <button type="button" onClick={() => setShowLog(true)} className="rounded-full p-1.5 hover:bg-white/10" aria-label="Turn log" title="Turn log">
              <ScrollText className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onForfeit}
            disabled={busy}
            className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-50"
            aria-label="Forfeit"
            title="Forfeit"
          >
            <Flag className="h-4 w-4" />
          </button>
        </div>

        {/* ---------- Opponent: a mirror of your side ---------- */}
        {/* Their hand, face down, fanned along the top */}
        <div className="relative mt-1 w-full" style={{ height: (theirHandWidth * 88) / 63 + 16 }} aria-label={`${them.hand_count ?? 0} cards in their hand`}>
          {Array.from({ length: theirHand }, (_, i) => {
            const angle = (i - (theirHand - 1) / 2) * theirSpread;
            const x = (i - (theirHand - 1) / 2) * theirOverlap;
            return (
              <div
                key={i}
                className="absolute left-1/2 top-0 origin-top"
                style={{ transform: `translateX(calc(-50% + ${x}px)) translateY(${Math.abs(angle) * 1.2}px) rotate(${-angle}deg)` }}
              >
                <TcgCardBack width={theirHandWidth} className="shadow-md" />
              </div>
            );
          })}
        </div>

        <div className="mt-2 grid items-start justify-center gap-3" style={rowStyle}>
          {/* Their deck, with their batteries below it (their right) */}
          <div className="flex shrink-0 flex-col items-center gap-3 self-start">
            <Pile count={them.draw_count ?? 0} width={smallWidth * 0.7} label="Deck" />
            <BatteryCircle left={them.batteries ?? 0} total={them.batteries ?? 0} mine={false} />
          </div>

          <div className="flex items-end justify-center gap-2 sm:gap-3">
            {(them.playing ?? []).map((robot) => (
              <div key={robot.card_id} className="flex flex-col items-center gap-1">
                <div className="relative" style={{ marginBottom: theirThumbs(robot.card_id).length ? thumbSize / 2 : 0 }}>
                  {/* Tap to look at it up close */}
                  <button type="button" className="cursor-pointer rounded-[0.9em]" onClick={() => setViewing(robot.card_id)} aria-label={`Look at ${nameOf(robot.card_id)}`}>
                    {tile(robot.card_id, robotWidth, { dim: !robot.active || robot.card_id === them.subbed_out })}
                  </button>
                  {/* Their member card and tools on it */}
                  <AttachedThumbs items={theirThumbs(robot.card_id)} size={thumbSize} card={card} onView={(item) => setViewing(item.id)} />
                </div>
                {robot.card_id === them.subbed_out && <span className="text-[11px] font-semibold text-amber-200">Sitting out</span>}
              </div>
            ))}
          </div>

          {/* Their backups, face down (their left) */}
          <div className="flex flex-col items-center gap-1 self-start">
            {theirBackups > 0 && <Pile count={theirBackups} width={smallWidth} label="Backups" />}
          </div>
        </div>

        {/* ---------- Middle ---------- */}
        <div className="my-3 flex items-center gap-3 text-xs text-white/80">
          <div className="h-px flex-1 bg-white/20" />
          {them.submitted && <span className="text-center">They've locked in</span>}
          <div className="h-px flex-1 bg-white/20" />
        </div>

        {/* ---------- You ---------- */}
        <div className="grid items-start justify-center gap-3" style={rowStyle}>
          {/* Backups off to the side, with Lock in under them */}
          <div className="flex shrink-0 flex-col items-center gap-2">
            {(backups.length > 0 || me.subbed_out) && (
              <div className="flex flex-col items-center gap-1">
                <span className="text-[11px] font-semibold text-white/70">Backups</span>
                {/* Two columns when there are more than two, so they don't stack taller than the robots */}
                <div className={`grid gap-1 ${benchColumns === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
                  {me.subbed_out && (
                    <button type="button" className="relative cursor-pointer rounded-[0.6em]" onClick={() => setViewing(me.subbed_out)} aria-label={`Look at ${nameOf(me.subbed_out)}`}>
                      {tile(me.subbed_out, smallWidth, { dim: true })}
                      <span className="absolute inset-x-0 bottom-1 text-center text-[10px] font-bold text-amber-200">Out</span>
                    </button>
                  )}
                  {backups
                    .filter((id) => !order.includes(id))
                    .map((id) => (
                      <button
                        key={id}
                        type="button"
                        className="cursor-pointer rounded-[0.6em]"
                        onClick={() => setViewing(id)}
                        aria-label={`Look at ${nameOf(id)}`}
                      >
                        {tile(id, smallWidth)}
                      </button>
                    ))}
                </div>
              </div>
            )}
            <div>
              {locked ? (
                <p className="flex items-center gap-1 rounded-full bg-black/30 px-2.5 py-1 text-xs" title={`Waiting for ${them.name ?? "your opponent"}`}>
                  <Lock className="h-3.5 w-3.5" />
                  Locked in
                </p>
              ) : (
                <Button size="sm" className="bg-white text-emerald-900 hover:bg-white/90" disabled={busy || !rolled} onClick={lockIn}>
                  {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Lock in move
                </Button>
              )}
            </div>
          </div>

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={order} strategy={horizontalListSortingStrategy}>
              <div className="flex items-start justify-center gap-2 sm:gap-3">
                {order.map((id, i) => {
                  const matched = i < matchups;
                  const c = card(id);
                  const on = switchedOn.includes(id);
                  // While a card is dragged: robots that can take it light up, the one under it most
                  const takes = !!dragCard && canTake(id, dragCard);
                  const thumbs = myThumbs(id);
                  return (
                    <SortableRobot key={id} id={id} disabled={locked}>
                      {({ ref, props, dragging }) => (
                        <>
                          <div
                            ref={ref}
                            {...props}
                            data-robot={id}
                            className={`relative touch-none transition-transform ${locked ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${dragging ? "scale-105 drop-shadow-2xl" : ""} ${
                              takes && drag?.over === id ? "scale-105" : ""
                            }`}
                            style={{ marginBottom: thumbs.length ? thumbSize / 2 : 0 }}
                            // A tap (not a drag) pulls the card up
                            onClick={() => setRaised(id)}
                          >
                            {tile(id, robotWidth, {
                              className: takes
                                ? `rounded-[0.9em] ring-4 ${drag?.over === id ? "ring-emerald-300" : "ring-amber-300/80"}`
                                : dragCard
                                  ? "opacity-50"
                                  : "",
                              abilityOn: on || (matched && !!c?.ability_name && costOf(id) === 0),
                              batteryCost: costOf(id),
                            })}
                            {/* Its member card and tools (ones played this round outlined in amber) */}
                            <AttachedThumbs
                              items={thumbs}
                              size={thumbSize}
                              card={card}
                              onView={(item) => setViewing(item.id)}
                            />
                          </div>
                        </>
                      )}
                    </SortableRobot>
                  );
                })}
              </div>
            </SortableContext>
          </DndContext>

          {/* Deck above batteries, bottom right */}
          <div className="flex shrink-0 flex-col items-center gap-3 self-end">
            <Pile count={me.draw_count} width={smallWidth * 0.7} label="Deck" />
            <BatteryCircle left={left} total={me.batteries} hidden={!rolled} mine />
          </div>
        </div>

        {me.subbed_out && !locked && (
          <p className="mt-2 text-center text-xs text-amber-200">
            {nameOf(me.subbed_out)} sits out this round (Mixtape).{" "}
            {backups.length > 0 ? "To change who fills in, tap a backup, then tap the card again." : "You have no backups, so you play one robot fewer."}
          </p>
        )}

        {/* ---------- Your hand, fanned along the bottom ---------- */}
        <div className="relative mt-auto w-full pt-2" style={{ height: (handWidth * 88) / 63 + 32 }}>
          {n === 0 && <p className="pt-6 text-center text-xs text-white/60">No cards in hand.</p>}
          {inHand.map(({ id, i }, k) => {
            const c = card(id);
            const angle = (k - (n - 1) / 2) * spread;
            const x = (k - (n - 1) / 2) * overlap;
            // Member cards and tools are dragged onto a robot
            const canAttach = !locked && (c?.card_kind === "member" || c?.card_kind === "tool");
            const lifted = drag?.index === i;
            return (
              <button
                key={`${id}-${i}`}
                type="button"
                className={`absolute bottom-0 left-1/2 origin-bottom transition-transform duration-150 hover:z-20 ${lifted ? "opacity-0" : ""} ${
                  canAttach ? "touch-none cursor-grab active:cursor-grabbing" : ""
                }`}
                style={{ transform: `translateX(calc(-50% + ${x}px)) translateY(${Math.abs(angle) * 1.2}px) rotate(${angle}deg)` }}
                aria-label={`${nameOf(id)}${canAttach ? ", drag onto a robot to play it" : ""}`}
                onPointerEnter={(e) => e.pointerType === "mouse" && !drag && setZoom(id)}
                onPointerLeave={(e) => e.pointerType === "mouse" && setZoom(null)}
                onPointerDown={(e) => {
                  // On touch, pressing and holding shows it large (until it's dragged)
                  if (e.pointerType !== "mouse") setZoom(id);
                  if (canAttach) startDrag(i, e);
                }}
                onPointerMove={moveDrag}
                onPointerUp={(e) => {
                  if (e.pointerType !== "mouse") setZoom(null);
                  endDrag();
                }}
                onPointerCancel={() => {
                  setZoom(null);
                  dragStart.current = null;
                  setDrag(null);
                }}
              >
                <div className="rounded-[0.9em] transition-transform hover:-translate-y-3">
                  {c && <TcgCard card={c} setSize={setSizes.get(c.pack_id) ?? 0} setCode={setCodeFor(c.pack_id)} width={handWidth} />}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ---------- The die, at the start of the round ---------- */}
      {!rolled && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-black/55 backdrop-blur-[2px]">
          <p className="text-lg font-bold">{match.turn === 1 ? "Auto" : `Round ${match.turn}`}: roll for batteries</p>
          <button
            type="button"
            onClick={roll}
            disabled={rolling}
            className={`rounded-[22%] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${rolling ? "tcg-die-rolling" : "transition-transform hover:scale-105"}`}
            aria-label="Roll the die"
          >
            <DieFace value={face} size={96} />
          </button>
          <p className="h-5 text-sm font-semibold text-white/90">
            {rolling ? "Rolling..." : landed ? `${me.batteries} ${me.batteries === 1 ? "battery" : "batteries"}!` : "Tap the die to roll"}
          </p>
          <button type="button" onClick={onBack} className="absolute left-3 top-[calc(env(safe-area-inset-top)_+_0.5rem)] rounded-full p-1.5 hover:bg-white/10" aria-label="Back to your matches">
            <ArrowLeft className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* ---------- A robot pulled up: tap its ability to use it ---------- */}
      {raised &&
        card(raised) &&
        (() => {
          const c = card(raised)!;
          const matched = isMatched(raised);
          const cost = costOf(raised);
          const on = switchedOn.includes(raised);
          const canTap = !!c.ability_name && cost > 0 && !locked && matched && rolled && (on || cost <= left);
          const toggle = () => setAbilitiesOn((prev) => (prev.includes(raised) ? prev.filter((r) => r !== raised) : [...prev, raised]));
          return (
            <div className="fixed inset-0 z-[65] flex flex-col items-center justify-center gap-3 bg-black/60 p-4" onClick={() => setRaised(null)}>
              <div className="tcg-pop drop-shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <TcgCard
                  card={c}
                  setSize={setSizes.get(c.pack_id) ?? 0}
                  setCode={setCodeFor(c.pack_id)}
                  width={bigWidth}
                  abilityOn={on || (matched && !!c.ability_name && cost === 0)}
                  batteryCost={cost}
                  onAbilityClick={c.ability_name && cost > 0 && !locked ? () => canTap && toggle() : undefined}
                  abilityDisabled={!canTap}
                />
              </div>
            </div>
          );
        })()}

      {/* ---------- A card up close: an opponent's robot or one of your backups ---------- */}
      {viewing &&
        card(viewing) &&
        (() => {
          // A backup on the bench while one of your robots sits out: tapping it sends it in
          const canSendIn = !!me.subbed_out && !locked && backups.includes(viewing) && !order.includes(viewing);
          return (
            <div
              className="fixed inset-0 z-[65] flex flex-col items-center justify-center gap-3 bg-black/60 p-4"
              onClick={() => setViewing(null)}
            >
              <div
                className={`tcg-pop drop-shadow-2xl ${canSendIn ? "cursor-pointer rounded-[0.9em] ring-4 ring-amber-300" : ""}`}
                onClick={(e) => {
                  if (!canSendIn) return;
                  e.stopPropagation();
                  setOrder((prev) => prev.map((r) => (backups.includes(r) ? viewing : r)));
                  setViewing(null);
                }}
              >
                <TcgCard card={card(viewing)!} setSize={setSizes.get(card(viewing)!.pack_id) ?? 0} setCode={setCodeFor(card(viewing)!.pack_id)} width={bigWidth} />
              </div>
            </div>
          );
        })()}

      {/* ---------- Turn log ---------- */}
      {showLog && log && (
        <div className="fixed inset-0 z-[65] flex items-end justify-center bg-black/60 sm:items-center" onClick={() => setShowLog(false)}>
          <div
            className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-background p-4 text-foreground sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="font-semibold">Turns</p>
              <button type="button" onClick={() => setShowLog(false)} aria-label="Close" className="rounded-full p-1 hover:bg-accent">
                <X className="h-4 w-4" />
              </button>
            </div>
            {log}
          </div>
        </div>
      )}

      {/* ---------- A member card or tool being dragged onto a robot ---------- */}
      {drag && dragCard && card(dragCard) && (
        <div
          className="pointer-events-none fixed left-0 top-0 z-[75] drop-shadow-2xl"
          style={{ transform: `translate(${drag.x}px, ${drag.y}px) translate(-50%, -60%) rotate(-4deg)` }}
          aria-hidden
        >
          <TcgCard card={card(dragCard)!} setSize={setSizes.get(card(dragCard)!.pack_id) ?? 0} setCode={setCodeFor(card(dragCard)!.pack_id)} width={handWidth} />
        </div>
      )}

      {/* ---------- Zoomed card ---------- */}
      {zoom && card(zoom) && (
        <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center" aria-hidden>
          <div className="tcg-pop drop-shadow-2xl">
            <TcgCard card={card(zoom)!} setSize={setSizes.get(card(zoom)!.pack_id) ?? 0} setCode={setCodeFor(card(zoom)!.pack_id)} width={bigWidth} />
          </div>
        </div>
      )}
    </div>
  );
}
