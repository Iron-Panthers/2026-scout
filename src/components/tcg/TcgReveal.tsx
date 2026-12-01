import { useEffect, useMemo, useState } from "react";
import { UserRound, Wrench } from "lucide-react";
import { setCodeFor, type TcgCard as Card } from "@/lib/tcg";
import { formatPoints, markRevealSeen, turnLabel, type TcgEffect, type TcgMatchView } from "@/lib/scoutcg";
import { TcgCard, TcgCardBack } from "./TcgCard";

type Turn = TcgMatchView["turns"][number];
type Item = { e: TcgEffect; yours: boolean };

/**
 * The reveal, step by step: their cards face down, then flipped; then for each matchup, the two
 * robots at their printed scoring power, each member card's effect on it in turn, the robots'
 * own abilities taking it to its final power, and the score; then the unmatched robots; then the
 * round's total.
 */
type Frame =
  | { kind: "intro" }
  | { kind: "flip" }
  | { kind: "start"; i: number }
  | { kind: "member"; i: number; item: Item }
  | { kind: "effects"; i: number }
  | { kind: "score"; i: number }
  | { kind: "unmatched" }
  | { kind: "total" };

/** How long each kind of step lasts (ms). */
const FRAME_MS: Record<Frame["kind"], number> = { intro: 600, flip: 1100, start: 900, member: 1500, effects: 1300, score: 1100, unmatched: 1400, total: 0 };

/** A card that flips from its back to its face. */
function FlipCard({ card, faceUp, width, setSize }: { card: Card | undefined; faceUp: boolean; width: number; setSize: number }) {
  const height = (width * 88) / 63;
  return (
    <div className="tcg-flip" style={{ width, height }}>
      <div className={`tcg-flip-inner ${faceUp ? "tcg-flipped" : ""}`}>
        <div className="tcg-face">
          <TcgCardBack width={width} />
        </div>
        <div className="tcg-face tcg-face-front">{card && <TcgCard card={card} setSize={setSize} setCode={setCodeFor(card.pack_id)} width={width} />}</div>
      </div>
    </div>
  );
}

/** A member card's or tool's photo on a robot; it grows and glows while its effect plays. */
function Thumb({ card, size, active }: { card: Card | undefined; size: number; active: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!card) return null;
  const Icon = card.card_kind === "tool" ? Wrench : UserRound;
  return (
    <div
      className={`shrink-0 overflow-hidden rounded-md bg-neutral-800 shadow-md ring-2 transition-all duration-300 ${
        active ? "z-10 scale-150 ring-amber-300 shadow-[0_0_18px_6px_rgba(252,211,77,0.7)]" : "ring-white/90"
      }`}
      style={{ width: size, height: size }}
      title={card.team_name}
    >
      {card.image_url && !failed ? (
        <img src={card.image_url} alt="" className="h-full w-full object-cover" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-white/80">
          <Icon style={{ width: "55%", height: "55%" }} />
        </span>
      )}
    </div>
  );
}

/** "+2", "−50%": what a member card did to a robot's scoring power. */
function changeLabel(e: TcgEffect): string {
  if (e.percent !== undefined) return `−${e.percent}%`;
  const delta = Number(e.to) - Number(e.from);
  return `${delta >= 0 ? "+" : "−"}${formatPoints(Math.abs(delta))}`;
}

/**
 * The end of a round, played out: the opponent's cards flip over in the order they chose, then
 * each matchup in turn: its member cards' effects one at a time (the card lights up and the
 * robot's scoring power changes), the robots' own abilities, and the difference the stronger one
 * adds; unmatched robots add theirs in full; then the round's total. Tap to skip.
 */
export function TcgReveal({
  turn,
  mine,
  theirs,
  opponentName,
  cardsById,
  setSizes,
  matchId,
  onDone,
}: {
  turn: number;
  mine: Turn;
  theirs: Turn;
  opponentName: string;
  cardsById: Map<string, Card>;
  setSizes: Map<string, number>;
  matchId: string;
  onDone: () => void;
}) {
  const card = (id: string) => cardsById.get(id);
  const nameOf = (id: string) => card(id)?.team_name ?? "a card";
  const setSize = (id: string) => setSizes.get(card(id)?.pack_id ?? "") ?? 0;
  const matchups = Math.min(mine.robot_order.length, theirs.robot_order.length);
  const unmatched = mine.robot_order.length !== theirs.robot_order.length;

  // Everything the round's steps need, worked out once from the two turns
  const plan = useMemo(() => {
    const effects: Item[] = [...(mine.effects ?? []).map((e) => ({ e, yours: true })), ...(theirs.effects ?? []).map((e) => ({ e, yours: false }))];
    // A member card's change to scoring power (it says what the power was before and after)
    const isChange = (item: Item) => item.e.from !== undefined && item.e.to !== undefined;
    const involves = (ids: string[]) => (item: Item) => ids.includes(item.e.card_id) || (item.e.target !== null && ids.includes(item.e.target));
    const count = Math.min(mine.robot_order.length, theirs.robot_order.length);
    const pairs = Array.from({ length: count }, (_, i) => [mine.robot_order[i], theirs.robot_order[i]]);
    // Each matchup's member card changes (in the order they happened), and everything else
    const changes = pairs.map((pair) =>
      effects
        .filter(involves(pair))
        .filter(isChange)
        .sort((a, b) => (a.e.step ?? 0) - (b.e.step ?? 0))
    );
    const others = pairs.map((pair) => effects.filter(involves(pair)).filter((item) => !isChange(item)));
    const unmatchedIds = [...mine.robot_order.slice(count), ...theirs.robot_order.slice(count)];
    const unmatchedEffects = effects.filter(involves(unmatchedIds));

    const frames: Frame[] = [{ kind: "intro" }, { kind: "flip" }];
    for (let i = 0; i < count; i++) {
      frames.push({ kind: "start", i });
      for (const item of changes[i]) frames.push({ kind: "member", i, item });
      frames.push({ kind: "effects", i }, { kind: "score", i });
    }
    if (mine.robot_order.length !== theirs.robot_order.length) frames.push({ kind: "unmatched" });
    frames.push({ kind: "total" });
    return { pairs, others, unmatchedEffects, frames };
  }, [mine, theirs]);
  const { pairs, others, unmatchedEffects, frames } = plan;

  const [step, setStep] = useState(0);
  const last = frames.length - 1;
  useEffect(() => {
    if (step >= last) return;
    const frame = frames[step];
    // A matchup with no other effects moves on quickly
    const ms = frame.kind === "effects" && others[frame.i].length === 0 ? 600 : FRAME_MS[frame.kind];
    const timer = window.setTimeout(() => setStep((s) => s + 1), ms);
    return () => window.clearTimeout(timer);
  }, [step, last, frames, others]);

  function finish() {
    markRevealSeen(matchId, turn);
    onDone();
  }

  const frame = frames[Math.min(step, last)];
  const showTotal = step >= last;
  const flipped = step >= 1;
  // The matchup being played out (null before the first and after the last)
  const current = "i" in frame ? frame.i : null;
  // Where each matchup's steps are in the list
  const indexOf = (kind: Frame["kind"], i?: number) => frames.findIndex((f) => f.kind === kind && (i === undefined || ("i" in f && f.i === i)));
  const started = (i: number) => step >= indexOf("start", i);
  const finalShown = (i: number) => step >= indexOf("effects", i);
  const scored = (i: number) => step >= indexOf("score", i);
  const unmatchedShown = unmatched && step >= indexOf("unmatched");
  // The member card whose effect is playing now
  const playing = frame.kind === "member" ? frame.item : null;

  const width = Math.max(72, Math.min(150, Math.floor((typeof window === "undefined" ? 800 : window.innerHeight - 300) / 3.2)));
  const thumbSize = Math.max(18, Math.round(width * 0.22));
  const multiplier = turn === 1 ? 2 : 1;

  // A robot's scoring power as the reveal has got to it: printed, then after each member card's
  // effect so far, then its final power once its own abilities are in
  const powerNow = (side: Turn, id: string, i: number): number | undefined => {
    const matched = i < matchups;
    if (matched ? !started(i) : !unmatchedShown) return undefined;
    if (!matched || finalShown(i)) return side.robot_points?.[id] === undefined ? undefined : Number(side.robot_points[id]);
    const applied = frames
      .slice(0, step + 1)
      .filter((f): f is Extract<Frame, { kind: "member" }> => f.kind === "member" && f.i === i && f.item.e.target === id);
    const latest = applied[applied.length - 1];
    return latest ? Number(latest.item.e.to) : Number(card(id)?.scoring_power ?? 0);
  };

  // One side's row of robots: each with what's on it, its scoring power as it changes, and what it added
  const row = (side: Turn, yours: boolean) => (
    <div className="flex items-start justify-center gap-3">
      {side.robot_order.map((id, i) => {
        const matched = i < matchups;
        const active = current === i;
        const power = powerNow(side, id, i);
        const added = side.robot_scored?.[id];
        const showAdded = matched ? scored(i) : unmatchedShown;
        const attached = side.attachments?.[id] ?? [];
        // This robot's power is changing right now
        const changing = playing && playing.e.target === id ? playing.e : null;
        return (
          <div
            key={id}
            className={`relative flex flex-col items-center transition-all duration-300 ${current !== null && !active ? "opacity-40" : ""} ${
              active ? (yours ? "-translate-y-3 scale-105" : "translate-y-3 scale-105") : ""
            }`}
          >
            <div className="relative" style={{ marginBottom: attached.length ? thumbSize / 2 : 0 }}>
              {yours ? (
                card(id) && <TcgCard card={card(id)!} setSize={setSize(id)} setCode={setCodeFor(card(id)!.pack_id)} width={width} />
              ) : (
                <FlipCard card={card(id)} faceUp={flipped} width={width} setSize={setSize(id)} />
              )}
              {/* Its member card and tools, along the bottom edge (the one whose effect is playing lights up) */}
              {attached.length > 0 && flipped && (
                <div className="absolute inset-x-0 bottom-0 flex translate-y-1/2 justify-center gap-1">
                  {attached.map((cardId, k) => (
                    <Thumb
                      key={`${cardId}-${k}`}
                      card={card(cardId)}
                      size={thumbSize}
                      active={!!playing && playing.e.card_id === cardId && matched && pairs[i].includes(playing.e.target ?? "")}
                    />
                  ))}
                </div>
              )}
              {/* Its scoring power, popping each time it changes, with the change floating off it */}
              {power !== undefined && (
                <div className="absolute inset-x-0 top-1/3 flex flex-col items-center gap-1">
                  {changing && (
                    <span
                      key={`change-${step}`}
                      className={`tcg-float-up rounded-full px-2.5 py-0.5 text-sm font-black tabular-nums shadow ${
                        Number(changing.to) >= Number(changing.from) ? "bg-sky-300 text-sky-950" : "bg-rose-400 text-rose-950"
                      }`}
                    >
                      {changeLabel(changing)}
                    </span>
                  )}
                  <span key={`power-${formatPoints(power)}`} className="tcg-pop rounded-full bg-black/75 px-3 py-1 text-2xl font-black tabular-nums">
                    {formatPoints(power)}
                  </span>
                  {showAdded && added !== undefined && (
                    <span
                      className={`tcg-float-up rounded-full px-2.5 py-0.5 text-sm font-bold tabular-nums ${
                        Number(added) > 0 ? "bg-emerald-400 text-emerald-950" : "bg-white/20 text-white"
                      }`}
                    >
                      +{formatPoints(added)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const effectLine = ({ e, yours }: Item) =>
    `${yours ? "Your" : "Their"} ${nameOf(e.card_id)}: ${e.ability}${e.target ? ` on ${nameOf(e.target)}` : ""}, ${e.result ?? "used"}`;

  // Who wins a matchup, with Josh Hart's ability (on either robot) flipping it: the lower robot
  // wins, and a higher one earns 0 (named as the turn log names it)
  const verdict = (i: number) => {
    const a = Number(mine.robot_points?.[mine.robot_order[i]] ?? 0);
    const b = Number(theirs.robot_points?.[theirs.robot_order[i]] ?? 0);
    const strategized = (side: Turn) => (side.effects ?? []).find((e) => e.kind === "strategize" && e.target === side.robot_order[i]);
    if (a === b) return "Tie: nobody scores";
    const flip = strategized(mine) ?? strategized(theirs);
    if (flip) {
      const lowerIsMine = a < b;
      if (!strategized(lowerIsMine ? mine : theirs)) return `${flip.ability}: nobody scores`;
      return lowerIsMine ? `${flip.ability}: you win it by ${formatPoints(b - a)}` : `${flip.ability}: they win it by ${formatPoints(a - b)}`;
    }
    return a > b ? `You win it by ${formatPoints(a - b)}` : `They win it by ${formatPoints(b - a)}`;
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col items-center justify-between overflow-hidden bg-[radial-gradient(ellipse_at_center,_#166534_0%,_#14532d_55%,_#052e16_100%)] px-3 py-6 text-white"
      onClick={() => (showTotal ? finish() : setStep(last))}
      role="dialog"
      aria-label={`${turnLabel(turn)} results`}
    >
      <p className="text-sm font-semibold text-white/80">
        {opponentName}'s order · {turnLabel(turn)}
      </p>
      {row(theirs, false)}

      {/* What's happening */}
      <div className="flex min-h-28 w-full max-w-md flex-col items-center justify-center gap-1 text-center">
        {frame.kind === "start" && (
          <p key={step} className="tcg-pop text-sm font-bold">
            {nameOf(mine.robot_order[frame.i])} vs {nameOf(theirs.robot_order[frame.i])}
          </p>
        )}
        {frame.kind === "member" && (
          <div key={step} className="tcg-pop space-y-0.5">
            <p className="text-sm font-bold">
              {frame.item.yours ? "Your" : "Their"} {nameOf(frame.item.e.card_id)}: {frame.item.e.ability}
            </p>
            <p className="text-xs text-white/85">
              {nameOf(frame.item.e.target ?? "")}: {formatPoints(Number(frame.item.e.from))} → {formatPoints(Number(frame.item.e.to))}
            </p>
          </div>
        )}
        {frame.kind === "effects" &&
          (others[frame.i].length === 0 ? (
            <p key={step} className="tcg-pop text-xs text-white/70">
              No other effects
            </p>
          ) : (
            others[frame.i].map((item, k) => (
              <p key={`${step}-${k}`} className="tcg-pop text-xs text-white/90" style={{ animationDelay: `${k * 150}ms` }}>
                {effectLine(item)}
              </p>
            ))
          ))}
        {frame.kind === "score" && (
          <p key={step} className="tcg-pop text-lg font-black">
            {verdict(frame.i)}
          </p>
        )}
        {frame.kind === "unmatched" && (
          <>
            <p className="tcg-pop text-sm font-bold">Unmatched robots add their whole scoring power</p>
            {unmatchedEffects.map((item, k) => (
              <p key={k} className="tcg-pop text-xs text-white/90" style={{ animationDelay: `${(k + 1) * 150}ms` }}>
                {effectLine(item)}
              </p>
            ))}
          </>
        )}
        {showTotal && (
          <div className="tcg-pop space-y-1">
            <p className="text-2xl font-black tabular-nums">
              You +{formatPoints(mine.points)} · Them +{formatPoints(theirs.points)}
            </p>
            {multiplier === 2 && <p className="text-xs text-white/80">Auto: points doubled</p>}
            <p className="text-xs text-white/70">Tap to continue</p>
          </div>
        )}
        {!showTotal && <p className="mt-1 text-[11px] text-white/50">Tap to skip</p>}
      </div>

      {row(mine, true)}
      <p className="text-sm font-semibold text-white/80">Your order</p>
    </div>
  );
}
