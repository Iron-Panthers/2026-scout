import { useEffect, useEffectEvent, useRef, useState } from "react";
import { FastForward, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TCG_RARITIES, type PulledCard, type TcgCard as Card } from "@/lib/tcg";
import { TcgCard } from "./TcgCard";

/**
 * A pack's wrapper: its name under its cover. `art` is drawn artwork, shown on a white panel;
 * without it, `cover` is a card whose photo fills the middle of the wrapper.
 */
export function TcgPackArt({ name, cardsPerPack, cover, art, width = 150 }: { name: string; cardsPerPack?: number; cover?: Card; art?: string; width?: number }) {
  return (
    <div
      className="relative overflow-hidden rounded-[0.6em] shadow-xl"
      style={{ width, aspectRatio: "5 / 8", fontSize: width / 12 }}
    >
      <div className="absolute inset-0 bg-gradient-to-b from-indigo-700 via-blue-900 to-slate-950" />
      {art ? (
        <div className="absolute inset-x-[9%] top-[15%] h-[55%] overflow-hidden rounded-[0.35em] bg-white p-[0.3em] shadow-inner ring-[0.12em] ring-yellow-300/80">
          <img src={art} alt="" className="h-full w-full object-contain" draggable={false} />
        </div>
      ) : (
        cover?.image_url && (
          <img src={cover.image_url} alt="" referrerPolicy="no-referrer" className="absolute inset-x-0 top-[18%] h-[52%] w-full object-cover opacity-80" />
        )
      )}
      <div className="tcg-holo absolute inset-0" aria-hidden />
      {/* Crimped ends */}
      <div className="absolute inset-x-0 top-0 h-[6%] bg-[repeating-linear-gradient(90deg,#cbd5e1_0_0.3em,#94a3b8_0.3em_0.6em)]" />
      <div className="absolute inset-x-0 bottom-0 h-[6%] bg-[repeating-linear-gradient(90deg,#cbd5e1_0_0.3em,#94a3b8_0.3em_0.6em)]" />
      <div className="absolute inset-x-0 top-[7%] px-[0.5em] text-center">
        <span className="block text-[0.6em] font-bold tracking-[0.15em] text-yellow-300">ScouTCG</span>
      </div>
      <div className="absolute inset-x-0 bottom-[8%] px-[0.5em] text-center text-white">
        <span className="block text-[0.95em] font-black leading-tight drop-shadow">{name}</span>
        {cardsPerPack != null && (
          <span className="mt-[0.2em] block text-[0.55em] font-semibold uppercase tracking-wide text-white/80">{cardsPerPack} cards</span>
        )}
      </div>
    </div>
  );
}


/** How long a card takes to slide off to the side (ms). */
const FLY_MS = 380;
/** Tearing the top strip off (all of it, from fast-forward), then the pack dropping away (ms). */
const PEEL_MS = 750;
const SLIDE_MS = 600;
/** Holding fast-forward runs everything this much quicker, stepping on by itself this often (ms). */
const FAST = 0.35;
const FAST_STEP_MS = 140;
/** The longest fast-forward waits for the pulled cards' pictures to load (ms). */
const IMAGES_WAIT_MS = 2500;
/** How far a card has to be dragged to swipe it away (px). */
const SWIPE_PX = 60;
/** A cut let go past this far along finishes by itself; a shorter one springs back. */
const CUT_FINISH = 0.55;

/** Where the tear runs: a straight line this far down the pack (%). */
const TEAR_Y = 7;
/** The rest of the pack, below the tear. */
const PACK_BODY = `polygon(0 ${TEAR_Y}%, 100% ${TEAR_Y}%, 100% 100%, 0 100%)`;
/**
 * The peeled part is drawn as linked pieces from the tear outward, each turned a little more
 * than the last, so it bends in a curve; this is the whole curve's bend once it's torn all the
 * way (degrees).
 */
const PEEL_BEND = 110;
const PEEL_PIECES = 10;

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

const rarityIndex = (card: Card) => TCG_RARITIES.indexOf(card.rarity);

/** The glow behind a rare card as it comes up. */
const RARE_GLOW: Partial<Record<Card["rarity"], string>> = {
  rare: "rgba(56, 189, 248, 0.55)",
  double_rare: "rgba(192, 132, 252, 0.65)",
  ultra_rare: "rgba(251, 191, 36, 0.75)",
  secret_rare: "rgba(239, 68, 68, 0.85)",
};

/**
 * Sparks for a Secret Rare: spread evenly around, each its own distance, size and delay. Two
 * waves: a burst as it comes up, then a wider, later one.
 */
const SECRET_SPARKS = Array.from({ length: 48 }, (_, i) => {
  const second = i >= 28;
  const n = second ? i - 28 : i;
  const count = second ? 20 : 28;
  const angle = (n / count) * Math.PI * 2 + (n % 2 ? 0.11 : 0) + (second ? 0.08 : 0);
  const distance = second ? 200 + ((n * 29) % 80) : 140 + ((n * 37) % 90);
  return {
    x: Math.round(Math.cos(angle) * distance),
    y: Math.round(Math.sin(angle) * distance),
    delay: (second ? 0.45 : 0) + (n % 7) * 0.05,
    scale: 0.6 + ((i * 13) % 10) / 10,
    color: i % 3 === 0 ? "#fde68a" : i % 3 === 1 ? "#ef4444" : "#fca5a5",
  };
});

/**
 * A Secret Rare coming up in a pack, the grandest of the three: a flash on the card, red and gold
 * light rays turning behind it, a rainbow shine across it, and two waves of sparks bursting out.
 */
function SecretSparks({ width }: { width: number }) {
  const radius = (width / 20) * 0.9;
  return (
    <>
      {/* Light rays, turning slowly behind the card as they fade */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 -z-20" style={{ width: width * 2.8, height: width * 2.8, margin: `${-width * 1.4}px 0 0 ${-width * 1.4}px` }} aria-hidden>
        <div className="tcg-secret-rays h-full w-full rounded-full" />
      </div>
      {/* A flash, then a rainbow shine sweeping across */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" style={{ borderRadius: radius }} aria-hidden>
        <div className="tcg-secret-flash absolute inset-0 bg-white" />
        <div className="tcg-secret-prism absolute inset-y-0" />
      </div>
      <SecretSparkBurst />
    </>
  );
}

/** Red and gold sparks bursting out from behind a Secret Rare. */
function SecretSparkBurst() {
  return (
    <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden>
      {SECRET_SPARKS.map((spark, i) => (
        <span
          key={i}
          className="tcg-secret-spark"
          style={
            {
              "--x": `${spark.x}px`,
              "--y": `${spark.y}px`,
              "--d": `${spark.delay}s`,
              background: spark.color,
              boxShadow: `0 0 8px 2px ${spark.color}`,
              width: `${0.6 * spark.scale}rem`,
              height: `${0.6 * spark.scale}rem`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Glints for a Legendary: spaced around the card's edge, each twinkling in turn. */
const LEGENDARY_GLINTS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2 + (i % 2 ? 0.2 : -0.1);
  // Just outside the card: an oval a bit wider and taller than it (as fractions of its size)
  const reach = 0.56 + ((i * 7) % 5) * 0.025;
  return {
    left: 50 + Math.cos(angle) * reach * 100,
    top: 50 + Math.sin(angle) * reach * 100,
    delay: ((i * 5) % 12) * 0.07,
    size: 1.1 + ((i * 3) % 4) * 0.25,
    color: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#fde047" : "#fbbf24",
  };
});

/**
 * An Epic coming up in a pack: two purple rings rippling out from the card's edge. The mildest of
 * the three (Epic, Legendary, Secret Rare).
 */
function EpicRings({ width }: { width: number }) {
  // The card's own corner radius (0.9em, at a twentieth of its width)
  const radius = (width / 20) * 0.9;
  return (
    <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden>
      {[0, 0.22].map((delay) => (
        <div key={delay} className="tcg-epic-ring absolute inset-0 border-[3px] border-purple-300" style={{ borderRadius: radius, animationDelay: `${delay}s` }} />
      ))}
    </div>
  );
}

/**
 * A Legendary coming up in a pack: a golden shine sweeping across the card while glints twinkle
 * all around it. More than an Epic's ripple, less than a Secret Rare's burst of sparks.
 */
function LegendaryShine({ width }: { width: number }) {
  const radius = (width / 20) * 0.9;
  return (
    <>
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" style={{ borderRadius: radius }} aria-hidden>
        <div className="tcg-legendary-sweep absolute inset-0" />
      </div>
      <div className="pointer-events-none absolute inset-0 z-10" aria-hidden>
        {LEGENDARY_GLINTS.map((glint, i) => (
          <span
            key={i}
            className="tcg-legendary-glint absolute"
            style={{
              left: `${glint.left}%`,
              top: `${glint.top}%`,
              width: `${glint.size}rem`,
              height: `${glint.size}rem`,
              margin: `${-glint.size / 2}rem 0 0 ${-glint.size / 2}rem`,
              background: glint.color,
              filter: `drop-shadow(0 0 6px ${glint.color})`,
              animationDelay: `${0.15 + glint.delay}s`,
            }}
          />
        ))}
      </div>
    </>
  );
}

/**
 * Whether a press at (x, y) can start cutting the pack: near its top left corner (the left third,
 * down to a little under the tear line), with some slack just outside its edges for fingers.
 */
function startsCut(pack: DOMRect, x: number, y: number): boolean {
  const slack = 24;
  return (
    x >= pack.left - slack &&
    x <= pack.left + pack.width * 0.35 &&
    y >= pack.top - slack &&
    y <= pack.top + pack.height * 0.2
  );
}

type Stage = "pack" | "tearing" | "sliding" | "reveal" | "result" | "summary";

interface PackOpeningProps {
  packName: string;
  cardsPerPack: number;
  cover?: Card;
  art?: string;
  setSize: number;
  setCode: string;
  /** What each pack held, one list per pack opened (several are opened one after another). */
  pulled: PulledCard[][];
  /** Which of the packs were god packs (only Epic and Legendary cards): they open with their own animation. */
  godPacks?: boolean[];
  onClose: () => void;
}

/**
 * Opening packs: from its top left corner, swipe right across the top of a pack to cut it open (a
 * tap, or a swipe starting anywhere else, won't), and it drops away
 * to uncover its cards. Swipe each card off to the side to see the next (rarest last, as in a
 * real pack), then the pack's cards are shown together. Opening several, the packs appear one
 * at a time: tap on from one pack's cards and the next appears to be cut; after the last, every card pulled
 * is shown in a grid, rarest first. Holding the fast-forward button (bottom right) plays it
 * all quicker by itself.
 *
 * A god pack looks like any other until it's cut open: then there's a flash, and golden light
 * rays turn behind its cards.
 */
export function PackOpening({ packName, cardsPerPack, cover, art, setSize, setCode, pulled, godPacks, onClose }: PackOpeningProps) {
  // Stable sort keeps the pull order within a rarity
  const [packs] = useState(() => pulled.map((pack) => [...pack].sort((a, b) => rarityIndex(a.card) - rarityIndex(b.card))));
  // Every pulled card's picture, loaded (and decoded) up front, so cards don't flicker in as they
  // come up; fast-forward waits for them, but only so long (a picture that's slow, or whose
  // decode never settles, as happens in some browsers, mustn't leave fast-forward dead)
  const [imagesReady, setImagesReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const ready = () => {
      if (!cancelled) setImagesReady(true);
    };
    const urls = [...new Set(packs.flat().map((pull) => pull.card.image_url).filter((url): url is string => !!url))];
    Promise.all(
      urls.map((url) => {
        const image = new Image();
        image.src = url;
        // One that fails to load just shows as it would have; it doesn't hold the rest up
        return image.decode().catch(() => undefined);
      })
    ).then(ready);
    const timeout = window.setTimeout(ready, IMAGES_WAIT_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [packs]);
  const multi = packs.length > 1;
  const [packIndex, setPackIndex] = useState(0);
  const cards = packs[packIndex] ?? [];
  const god = !!godPacks?.[packIndex];
  const [stage, setStage] = useState<Stage>("pack");
  const [index, setIndex] = useState(0);

  // The cut: how far along the top the tear has got (0–1), and the finger doing it
  const [peel, setPeel] = useState(0);
  const cut = useRef<{ x: number } | null>(null);
  // The pack itself, to tell where on it a cut starts
  const packRef = useRef<HTMLDivElement>(null);
  const [cutting, setCutting] = useState(false);
  // The top card: being dragged sideways, then sliding off one way or the other
  const [dragX, setDragX] = useState(0);
  const swipe = useRef<{ x: number; moved: boolean } | null>(null);
  const [swiping, setSwiping] = useState(false);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  // Fast-forward, while it's held
  const [fast, setFast] = useState(false);
  const fastRef = useRef(false);
  // The speed the pack's cards came up together at, kept for that screen: letting go of
  // fast-forward (or its button going, after a single pack) mustn't stretch their delays part
  // way through, which pops them all in again
  const [resultSpeed, setResultSpeed] = useState(1);

  // The page behind stays put while packs are being opened (it can't scroll under the overlay)
  useEffect(() => {
    const { documentElement: html, body } = document;
    const before = { html: html.style.overflow, body: body.style.overflow };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = before.html;
      body.style.overflow = before.body;
    };
  }, []);

  const timers = useRef<number[]>([]);
  const peelFrame = useRef<number | null>(null);
  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      if (peelFrame.current !== null) cancelAnimationFrame(peelFrame.current);
    },
    []
  );
  const speed = () => (fastRef.current ? FAST : 1);
  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms * speed()));

  const current = cards[index];
  const hasNext = index + 1 < cards.length;

  const cardWidth = Math.floor(Math.min(270, window.innerWidth - 64, (window.innerHeight - 190) / 1.75));
  // A little wider than the cards, so the pack covers them until it drops away
  const packWidth = Math.round(cardWidth * 1.06);
  const packShown = stage === "pack" || stage === "tearing" || stage === "sliding";
  const peelAt = `${(peel * 100).toFixed(2)}%`;
  const sp = fast ? FAST : 1;

  // Runs the tear from one point to another a frame at a time
  const animatePeel = (from: number, to: number, ms: number, done: () => void) => {
    if (peelFrame.current !== null) cancelAnimationFrame(peelFrame.current);
    const start = performance.now();
    const duration = Math.max(60, ms * speed());
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setPeel(from + (to - from) * (from === 0 ? easeInOut(t) : easeOut(t)));
      if (t < 1) {
        peelFrame.current = requestAnimationFrame(frame);
        return;
      }
      peelFrame.current = null;
      done();
    };
    peelFrame.current = requestAnimationFrame(frame);
  };

  // Tears the rest of the strip off, then drops the pack away to uncover the cards
  const finishCut = (from: number) => {
    setStage("tearing");
    animatePeel(from, 1, from === 0 ? PEEL_MS : Math.max(150, PEEL_MS * (1 - from)), () => {
      setStage("sliding");
      later(() => setStage("reveal"), SLIDE_MS);
    });
  };

  // The top card slides off to one side, uncovering the next (or the pack's cards all together)
  const flyCard = (direction: 1 | -1) => {
    if (leaving) return;
    setLeaving(direction);
    later(() => {
      setDragX(0);
      setLeaving(0);
      if (hasNext) setIndex(index + 1);
      else {
        setResultSpeed(speed());
        setStage("result");
      }
    }, FLY_MS);
  };

  // The next pack appears, to be cut
  const nextPack = () => {
    setPackIndex(packIndex + 1);
    setIndex(0);
    setPeel(0);
    setStage("pack");
  };

  // On from a pack's cards: the next pack, or (after the last) every card pulled
  const continueOn = () => {
    if (packIndex + 1 < packs.length) nextPack();
    else setStage("summary");
  };

  // One finger (or mouse) on the pack or the card: cutting the pack, or swiping the card. A cut
  // only starts near the pack's top left corner, where the tear begins
  const pointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stage === "pack") {
      const rect = packRef.current?.getBoundingClientRect();
      if (!rect || !startsCut(rect, e.clientX, e.clientY)) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      cut.current = { x: e.clientX };
      setCutting(true);
    } else if (stage === "reveal" && !leaving) {
      e.currentTarget.setPointerCapture(e.pointerId);
      swipe.current = { x: e.clientX, moved: false };
      setSwiping(true);
    }
  };
  const pointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (cut.current) {
      // The tear follows the finger rightward across the top (moving back left doesn't undo it)
      const dx = Math.max(0, e.clientX - cut.current.x);
      const along = Math.min(1, dx / (packWidth * 0.85));
      setPeel((prev) => Math.max(prev, along));
      if (along >= 1) {
        cut.current = null;
        setCutting(false);
        finishCut(1);
      }
    } else if (swipe.current) {
      const dx = e.clientX - swipe.current.x;
      if (Math.abs(dx) > 6) swipe.current.moved = true;
      setDragX(dx);
    }
  };
  const pointerUp = () => {
    if (cut.current) {
      cut.current = null;
      setCutting(false);
      // Only a swipe opens it (a tap does nothing): a cut let go part way finishes, or springs
      // back if it's short. (Holding fast-forward still cuts it by itself.)
      if (peel >= CUT_FINISH) finishCut(peel);
      else if (peel > 0) animatePeel(peel, 0, 220, () => {});
    } else if (swipe.current) {
      const { moved } = swipe.current;
      swipe.current = null;
      setSwiping(false);
      // A tap sends it off to the left; a short drag puts it back
      if (!moved || Math.abs(dragX) >= SWIPE_PX) flyCard(dragX > 0 ? 1 : -1);
      else setDragX(0);
    }
  };

  // Fast-forward: while it's held, each step happens by itself. A step skipped because a finger
  // was on the pack or card is tried again once it's lifted (hence cutting and swiping below)
  const autoStep = useEffectEvent(() => {
    if (!imagesReady) return;
    if (stage === "pack" && !cutting) finishCut(peel);
    else if (stage === "reveal" && !leaving && !swiping) flyCard(-1);
    else if (stage === "result" && multi) continueOn();
  });
  useEffect(() => {
    if (!fast) return;
    const timer = window.setTimeout(() => autoStep(), stage === "result" ? FAST_STEP_MS * 3 : FAST_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [fast, stage, index, packIndex, leaving, imagesReady, cutting, swiping]);
  const holdFast = (held: boolean) => {
    fastRef.current = held;
    setFast(held);
  };

  /**
   * Piece `k` of the peeled strip (0 at the tear), turned upward about its joint with the
   * piece before, with the rest of the strip nested inside so the turns add up into a curve.
   */
  const renderPeel = (k: number): React.ReactNode => {
    if (k === PEEL_PIECES) return null;
    const right = peel * (1 - k / PEEL_PIECES) * 100;
    // A hair wider than its share, so no seam shows between pieces
    const left = Math.max(0, peel * (1 - (k + 1) / PEEL_PIECES) * 100 - 0.4);
    return (
      <div
        className="absolute inset-0"
        style={{ transformOrigin: `${right}% ${TEAR_Y}%`, transform: `rotate(${(PEEL_BEND * peel) / PEEL_PIECES}deg)` }}
      >
        <div className="absolute inset-0" style={{ clipPath: `polygon(${left}% 0, ${right}% 0, ${right}% ${TEAR_Y}%, ${left}% ${TEAR_Y}%)` }}>
          <TcgPackArt name={packName} cardsPerPack={cardsPerPack} cover={cover} art={art} width={packWidth} />
        </div>
        {renderPeel(k + 1)}
      </div>
    );
  };

  // The pack's cards together, and every card at the end
  const resultWidth = Math.floor(Math.min(150, (window.innerWidth - 32 - 24) / Math.min(3, Math.max(1, cards.length))));
  const columns = Math.max(1, Math.min(5, cardsPerPack));
  const gridWidth = Math.floor(Math.min(130, (Math.min(window.innerWidth, 576) - 32 - (columns - 1) * 8) / columns));
  // Rarest first, then by card number (stable, so pull order within a card)
  const allPulls = packs.flat().sort((a, b) => rarityIndex(b.card) - rarityIndex(a.card) || a.card.number - b.card.number);

  return (
    <div
      className={`fixed inset-0 z-50 flex select-none flex-col items-center gap-5 overscroll-contain bg-black/85 p-4 pt-[calc(env(safe-area-inset-top)_+_1rem)] backdrop-blur-sm ${
        // Only the final list of every card pulled scrolls (inside the overlay); before that,
        // scroll gestures do nothing
        stage === "summary" ? "justify-start overflow-y-auto" : "touch-none justify-center overflow-hidden"
      }`}
      onClick={stage === "result" && multi ? continueOn : undefined}
      role="dialog"
      aria-label={`Opening ${packName}`}
    >
      {/* A god pack, once it's cut open: golden light rays turning behind its cards */}
      {god && (stage === "sliding" || stage === "reveal" || stage === "result") && (
        <div key={`rays-${packIndex}`} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          <div className="tcg-god-rays absolute left-1/2 top-1/2 h-[220vmax] w-[220vmax]" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(251,191,36,0.35)_0%,rgba(251,191,36,0.08)_35%,transparent_65%)]" />
        </div>
      )}
      {/* Cut open: a white flash */}
      {god && (stage === "sliding" || stage === "reveal") && (
        <div key={`flash-${packIndex}`} className="tcg-god-flash pointer-events-none absolute inset-0 z-30 bg-white" aria-hidden />
      )}

      {multi && stage !== "summary" && (
        <p className="absolute inset-x-0 top-0 z-20 p-4 pt-[calc(env(safe-area-inset-top)_+_1rem)] text-center text-sm font-semibold tabular-nums text-white/80">
          Pack {packIndex + 1} / {packs.length}
        </p>
      )}

      {/* The pack, then its cards one at a time */}
      {stage !== "result" && stage !== "summary" && (
        <>
          <div
            className="relative touch-none"
            style={{ width: cardWidth, aspectRatio: "63 / 88" }}
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={pointerUp}
          >
            {/* The cards, face up under the pack */}
            {stage !== "pack" && current && (
              <>
                {hasNext && (
                  <div className="absolute inset-0">
                    <TcgCard card={cards[index + 1].card} setSize={setSize} setCode={setCode} width={cardWidth} />
                  </div>
                )}
                {/* The top card; keyed by card, so each new one appears in place instead of animating in */}
                <div
                  key={`${packIndex}-${index}`}
                  className="relative"
                  style={{
                    transition: swiping ? "none" : `transform ${FLY_MS * sp}ms cubic-bezier(0.4, 0, 0.7, 0.4)`,
                    transform: leaving
                      ? `translateX(${leaving * 130}vw) rotate(${leaving * 28}deg)`
                      : `translateX(${dragX}px) rotate(${dragX / 14}deg)`,
                  }}
                >
                  {stage === "reveal" && RARE_GLOW[current.card.rarity] && (
                    <div
                      className="tcg-pop pointer-events-none absolute -inset-8 -z-10 rounded-[3rem] blur-2xl"
                      style={{ background: RARE_GLOW[current.card.rarity] }}
                      aria-hidden
                    />
                  )}
                  {/* Each rarer pull its own (bigger) entrance: Epic, Legendary, then Secret Rare */}
                  {stage === "reveal" && current.card.rarity === "double_rare" && <EpicRings width={cardWidth} />}
                  {stage === "reveal" && current.card.rarity === "ultra_rare" && <LegendaryShine width={cardWidth} />}
                  {stage === "reveal" && current.card.rarity === "secret_rare" && <SecretSparks width={cardWidth} />}
                  <TcgCard card={current.card} setSize={setSize} setCode={setCode} width={cardWidth} />
                  {/* First copy: "New" on the card's top right (hidden under the pack until it's open) */}
                  {current.isNew && stage === "reveal" && (
                    <span className="absolute -right-2 -top-2">
                      <NewPill />
                    </span>
                  )}
                </div>
              </>
            )}

            {/* The pack over the cards: cut across its top, then it drops out of the way */}
            {packShown && (
              <div
                key={packIndex}
                className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${stage === "pack" ? "" : "pointer-events-none"}`}
              >
                {/* Keyed by pack, so each one appears in turn */}
                <div className="tcg-pack-in">
                  {/* It bobs gently while it waits to be cut */}
                  <div ref={packRef} className={`relative ${stage === "pack" && peel === 0 && !cutting ? "tcg-pack-idle" : ""}`}>
                    <div
                      style={{
                        clipPath: PACK_BODY,
                        transition: `transform ${SLIDE_MS * sp}ms cubic-bezier(0.55, 0, 0.8, 0.2)`,
                        transform: stage === "sliding" ? "translateY(120vh)" : "none",
                      }}
                    >
                      <TcgPackArt name={packName} cardsPerPack={cardsPerPack} cover={cover} art={art} width={packWidth} />
                    </div>
                    {/* The strip still attached, right of the tear */}
                    {stage !== "sliding" && (
                      <div className="absolute inset-0" style={{ clipPath: `polygon(${peelAt} 0, 100% 0, 100% ${TEAR_Y}%, ${peelAt} ${TEAR_Y}%)` }}>
                        <TcgPackArt name={packName} cardsPerPack={cardsPerPack} cover={cover} art={art} width={packWidth} />
                      </div>
                    )}
                    {/* The part cut so far, bending up and back from where the tear has reached like a
                        strip pulled by a finger; once it's all torn off it flies away */}
                    {peel > 0 && (
                      <div
                        className="absolute inset-0"
                        style={{
                          transformOrigin: `${peelAt} ${TEAR_Y}%`,
                          transition: stage === "sliding" ? `transform ${450 * sp}ms ease-in, opacity ${450 * sp}ms ease-in` : "none",
                          transform: stage === "sliding" ? "translate(-5%, -80%) rotate(20deg)" : "none",
                          opacity: stage === "sliding" ? 0 : 1,
                        }}
                      >
                        {renderPeel(0)}
                      </div>
                    )}
                    {/* Where to cut: a dotted line along the top, with a light running across it */}
                    {stage === "pack" && peel === 0 && !cutting && (
                      <div className="pointer-events-none absolute inset-x-[5%]" style={{ top: `${TEAR_Y}%` }} aria-hidden>
                        <div className="border-t-2 border-dashed border-white/80" />
                        <span className="tcg-cut-hint absolute -top-[7px] h-3 w-3 -translate-x-1/2 rounded-full bg-white shadow-[0_0_12px_4px_rgba(255,255,255,0.8)]" />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
          {/* Keeps the pack where it was when text sat under it */}
          <div className="h-8" aria-hidden />
        </>
      )}

      {/* The pack's cards together */}
      {stage === "result" && (
        <div className="relative flex flex-col items-center gap-5">
          <div className="flex flex-wrap justify-center gap-3">
            {cards.map((pull, i) => (
              <div key={i} className="tcg-pop relative" style={{ animationDelay: `${i * 90 * resultSpeed}ms` }}>
                <TcgCard card={pull.card} setSize={setSize} setCode={setCode} width={resultWidth} />
                {pull.isNew && (
                  <span className="absolute -right-2 -top-2">
                    <NewPill />
                  </span>
                )}
              </div>
            ))}
          </div>
          {multi ? (
            <p className="text-sm text-white/70">{packIndex + 1 < packs.length ? "Tap for the next pack" : "Tap to see all your cards"}</p>
          ) : (
            <Button onClick={onClose}>Done</Button>
          )}
        </div>
      )}

      {/* Every card pulled, rarest first */}
      {stage === "summary" && (
        <div className="flex w-full max-w-xl flex-col items-center gap-4 py-2">
          <p className="flex items-center gap-2 text-lg font-bold text-white">
            <Sparkles className="h-5 w-5 text-yellow-300" />
            Your pulls
          </p>
          <div className="grid w-full justify-items-center gap-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {allPulls.map((pull, i) => (
              <div key={i} className="tcg-pop relative" style={{ animationDelay: `${Math.min(i, 40) * 25}ms` }}>
                <TcgCard card={pull.card} setSize={setSize} setCode={setCode} width={gridWidth} />
                {pull.isNew && (
                  <span className="absolute -right-1.5 -top-1.5">
                    <NewPill />
                  </span>
                )}
              </div>
            ))}
          </div>
          <Button className="sticky bottom-2 mt-2 shadow-lg" onClick={onClose}>
            Done
          </Button>
        </div>
      )}

      {/* Hold to fast-forward */}
      {stage !== "summary" && !(stage === "result" && !multi) && (
        <button
          type="button"
          className={`absolute bottom-[calc(env(safe-area-inset-bottom)_+_1.25rem)] right-5 flex h-14 w-14 touch-none items-center justify-center rounded-full text-white ring-1 ring-white/30 transition-colors ${
            fast ? "bg-white/35" : "bg-white/15"
          }`}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            holdFast(true);
          }}
          onPointerUp={() => holdFast(false)}
          onPointerCancel={() => holdFast(false)}
          onLostPointerCapture={() => holdFast(false)}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          title="Hold to fast-forward"
          aria-label="Hold to fast-forward"
        >
          <FastForward className={`h-6 w-6 ${fast ? "animate-pulse" : ""}`} fill="currentColor" />
        </button>
      )}
    </div>
  );
}

function NewPill() {
  return <span className="tcg-pop inline-block rounded-full bg-green-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow">New</span>;
}
