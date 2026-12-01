import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Flag, Loader2, Trophy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { setCodeFor, type TcgCard as Card_ } from "@/lib/tcg";
import {
  chooseTcgPlayingRobots,
  didIWin,
  forfeitTcgMatch,
  formatPoints,
  getTcgMatch,
  revealSeen,
  SCOUTCG_MAX_PLAYING,
  roundLabel,
  submitTcgTurn,
  subscribeToTcgMatches,
  turnLabel,
  type TcgMatchView,
  type TcgEffect,
  type TcgPlay,
} from "@/lib/scoutcg";
import { TcgBoard } from "./TcgBoard";
import { TcgReveal } from "./TcgReveal";
import { TcgCard } from "./TcgCard";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One match: choosing robots, each turn's picks, what happened so far, and the result. */
export function TcgMatchScreen({
  matchId,
  userId,
  cardsById,
  setSizes,
  onBack,
}: {
  matchId: string;
  userId: string;
  cardsById: Map<string, Card_>;
  setSizes: Map<string, number>;
  onBack: () => void;
}) {
  const { toast } = useToast();
  const [match, setMatch] = useState<TcgMatchView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Setup: the robots picked to play
  const [chosen, setChosen] = useState<string[]>([]);
  const [pickedFor, setPickedFor] = useState<string | null>(null);
  // The latest round whose reveal was watched (or skipped) here
  const [revealedTurn, setRevealedTurn] = useState(0);

  const refresh = useCallback(() => {
    getTcgMatch(matchId)
      .then((view) => {
        setMatch(view);
        setLoadError(null);
      })
      .catch((error) => setLoadError(errorText(error)));
  }, [matchId]);

  useEffect(() => {
    refresh();
    return subscribeToTcgMatches(userId, refresh);
  }, [userId, refresh]);

  // A new stage of the match: clear the setup picks
  const turnKey = match ? `${match.id}:${match.status}:${match.turn}` : null;
  if (match && turnKey !== pickedFor) {
    setPickedFor(turnKey);
    setChosen([]);
  }

  if (loadError) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" className="gap-2 px-2" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          Matches
        </Button>
        <p className="text-center text-muted-foreground">{loadError}</p>
      </div>
    );
  }
  if (!match || !match.me) return <p className="py-10 text-center text-muted-foreground">Loading match...</p>;

  const me = match.me;
  const them = match.opponent;
  const card = (id: string) => cardsById.get(id);
  const nameOf = (id: string) => card(id)?.team_name ?? "Unknown card";
  const cardTile = (id: string, width: number, dim = false) => {
    const c = card(id);
    if (!c) return null;
    return (
      <div className={dim ? "opacity-40" : undefined}>
        <TcgCard card={c} setSize={setSizes.get(c.pack_id) ?? 0} setCode={setCodeFor(c.pack_id)} width={width} />
      </div>
    );
  };

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      refresh();
    } catch (error) {
      toast({ title: "Something went wrong", description: errorText(error), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  // Bars are relative to whoever's ahead
  const leading = Math.max(Number(me.score), Number(them?.score ?? 0), 1);
  const scoreBar = (label: string, score: number, mine: boolean) => (
    <div className="flex-1 space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="truncate font-medium">{label}</span>
        <span className="tabular-nums">
          <strong className="text-lg">{formatPoints(score)}</strong> pts
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${mine ? "bg-primary" : "bg-red-500"}`}
          style={{ width: `${(Number(score) / leading) * 100}%` }}
        />
      </div>
    </div>
  );

  const turnsPlayed = [...new Set(match.turns.map((turn) => turn.turn))].sort((a, b) => b - a);

  // What happened each round, newest first (on the page, and from the board's header)
  const turnLog =
    turnsPlayed.length > 0 ? (
      <div className="space-y-3">
        {turnsPlayed.map((turn) => {
          const mine = match.turns.find((t) => t.turn === turn && t.seat === match.my_seat);
          const theirs = match.turns.find((t) => t.turn === turn && t.seat !== match.my_seat);
          const rows = Math.max(mine?.robot_order.length ?? 0, theirs?.robot_order.length ?? 0);
          // The cards played onto it that round (a member card, tools)
          const withCard = (plays: TcgPlay[] | undefined, slot: number) =>
            (plays ?? [])
              .filter((p) => p.slot === slot)
              .map((p) => ` + ${nameOf(p.card_id)}`)
              .join("");
          // A robot with the points it scored that turn (before Auto doubling)
          const robotLine = (side: typeof mine, i: number) => {
            const id = side?.robot_order[i];
            if (!id) return "—";
            // Its scoring power after effects, and what it added (the difference it won by)
            const power = side?.robot_points?.[id];
            const scored = side?.robot_scored?.[id];
            const detail = power === undefined ? "" : scored === undefined ? ` (${formatPoints(power)})` : ` (${formatPoints(power)} → +${formatPoints(scored)})`;
            return `${nameOf(id)}${detail}${withCard(side?.plays, i + 1)}`;
          };
          const effectText = (e: TcgEffect) =>
            e.result ??
            (e.percent !== undefined ? `${100 - e.percent}% of prime HighTide: −${e.percent}% scoring power` : "used");
          return (
            <div key={turn} className="space-y-1 rounded-md border p-3 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{turnLabel(turn)}</span>
                <span className="tabular-nums text-muted-foreground">
                  You +{formatPoints(mine?.points)} · Them +{formatPoints(theirs?.points)}
                </span>
              </div>
              {(mine?.batteries != null || theirs?.batteries != null) && (
                <p className="text-xs text-muted-foreground">
                  Batteries: you rolled {mine?.batteries ?? "?"}
                  {mine?.abilities_used?.length ? ` (used ${mine.abilities_used.map((id) => card(id)?.ability_name ?? nameOf(id)).join(", ")})` : ""}
                  {" · "}they rolled {theirs?.batteries ?? "?"}
                  {theirs?.abilities_used?.length ? ` (used ${theirs.abilities_used.map((id) => card(id)?.ability_name ?? nameOf(id)).join(", ")})` : ""}
                </p>
              )}
              <ul className="space-y-0.5 text-muted-foreground">
                {Array.from({ length: rows }, (_, i) => (
                  <li key={i}>
                    {robotLine(mine, i)}
                    {" vs "}
                    {robotLine(theirs, i)}
                  </li>
                ))}
              </ul>
              {[...(mine?.effects ?? []).map((e) => ({ e, by: "Your" })), ...(theirs?.effects ?? []).map((e) => ({ e, by: "Their" }))].map(
                ({ e, by }: { e: TcgEffect; by: string }, k: number) => (
                  <p key={`${by}-${k}`} className="text-xs">
                    {by} {nameOf(e.card_id)}'s <strong>{e.ability}</strong>
                    {e.target ? ` on ${nameOf(e.target)}` : ""}: {effectText(e)}
                  </p>
                )
              )}
            </div>
          );
        })}
      </div>
    ) : null;

  // Once both players lock in and a round plays out, it's revealed (once per round)
  const latestTurn = Math.max(0, ...match.turns.map((t) => t.turn));
  const lastMine = match.turns.find((t) => t.turn === latestTurn && t.seat === match.my_seat);
  const lastTheirs = match.turns.find((t) => t.turn === latestTurn && t.seat !== match.my_seat);
  const revealing = latestTurn > revealedTurn && !revealSeen(match.id, latestTurn) && !!lastMine && !!lastTheirs;

  return (
    <div className="space-y-4">
      {revealing && (
        <TcgReveal
          key={latestTurn}
          turn={latestTurn}
          mine={lastMine!}
          theirs={lastTheirs!}
          opponentName={them?.name ?? "Opponent"}
          cardsById={cardsById}
          setSizes={setSizes}
          matchId={match.id}
          onDone={() => setRevealedTurn(latestTurn)}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="gap-2 px-2" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          Matches
        </Button>
        <div className="flex items-center gap-2">
          {match.status === "active" && (
            <Badge variant={match.turn === 1 || match.turn === match.rounds ? "default" : "secondary"}>
              {roundLabel(match.turn, match.rounds)}
              {match.turn === match.rounds && match.rounds > 1 ? " · last round" : ""}
            </Badge>
          )}
          {match.status === "setup" && <Badge variant="secondary">{match.rounds} {match.rounds === 1 ? "round" : "rounds"}</Badge>}
          {(match.status === "setup" || match.status === "active") && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={busy}
              onClick={() => window.confirm("Forfeit this match? Your opponent wins.") && act(() => forfeitTcgMatch(match.id))}
            >
              <Flag className="h-4 w-4" />
              Forfeit
            </Button>
          )}
        </div>
      </div>

      {/* Scores */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row">
          {scoreBar(`You · ${me.deck_name}`, me.score, true)}
          {scoreBar(them?.name ?? "Opponent", them?.score ?? 0, false)}
        </CardContent>
      </Card>

      {match.status === "finished" && (
        <Card className={didIWin(match) ? "border-green-500/50 bg-green-500/10" : "border-red-500/40 bg-red-500/10"}>
          <CardContent className="flex items-center gap-3 p-4">
            <Trophy className="h-6 w-6 shrink-0" />
            <div>
              <p className="font-semibold">{match.winner === "both" ? "You both win!" : didIWin(match) ? "You win!" : "You lost"}</p>
              <p className="text-sm text-muted-foreground">
                {match.finish_reason === "forfeit"
                  ? didIWin(match)
                    ? "Your opponent forfeited."
                    : "You forfeited."
                  : `Auto points ${formatPoints(me.auto_score)}–${formatPoints(them?.auto_score)} · member cards played ${me.members_played}–${them?.members_played ?? 0}`}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Setup: choose playing robots */}
      {match.status === "setup" && (
        <Card>
          <CardContent className="space-y-3 p-4">
            {me.setup_done ? (
              <>
                <p className="font-semibold">Your playing robots</p>
                <div className="flex flex-wrap gap-2">{me.playing.map((robot) => <div key={robot.card_id}>{cardTile(robot.card_id, 110)}</div>)}</div>
                <p className="text-sm text-muted-foreground">Waiting for {them?.name ?? "your opponent"} to choose theirs...</p>
              </>
            ) : (
              <>
                <p className="font-semibold">Choose up to {SCOUTCG_MAX_PLAYING} robots to play</p>
                <p className="text-sm text-muted-foreground">The rest stay on the bench as backups.</p>
                <div className="flex flex-wrap gap-3">
                  {me.robots.map((id) => {
                    const picked = chosen.includes(id);
                    const full = !picked && chosen.length >= SCOUTCG_MAX_PLAYING;
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={full}
                        aria-pressed={picked}
                        className={`rounded-[0.9em] transition-transform ${picked ? "ring-4 ring-primary" : full ? "opacity-40" : "hover:-translate-y-1"}`}
                        onClick={() => setChosen((prev) => (picked ? prev.filter((r) => r !== id) : [...prev, id]))}
                      >
                        {cardTile(id, 120)}
                      </button>
                    );
                  })}
                </div>
                <Button disabled={busy || chosen.length === 0} onClick={() => act(() => chooseTcgPlayingRobots(match.id, chosen))}>
                  {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Play {chosen.length || ""} {chosen.length === 1 ? "robot" : "robots"}
                </Button>
              </>
            )}
            <p className="text-xs text-muted-foreground">
              Your opening hand: {me.hand.length} {me.hand.length === 1 ? "card" : "cards"}.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Playing: the board (it keeps the round's picks; a new round starts it fresh) */}
      {match.status === "active" && them?.playing && (
        <TcgBoard
          key={`${match.id}:${match.turn}`}
          match={{ ...match, me, opponent: them }}
          cardsById={cardsById}
          setSizes={setSizes}
          busy={busy}
          onLockIn={(order, plays, abilities) => act(() => submitTcgTurn(match.id, order, plays, abilities))}
          onBack={onBack}
          onForfeit={() => window.confirm("Forfeit this match? Your opponent wins.") && act(() => forfeitTcgMatch(match.id))}
          log={turnLog}
        />
      )}

      {/* Your opening hand (during play it's on the board) */}
      {match.status === "setup" && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">Your hand</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {me.draw_count} in deck · {me.discard.length} discarded
              </p>
            </div>
            {me.hand.length === 0 ? (
              <p className="text-sm text-muted-foreground">No cards in hand.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {me.hand.map((id, i) => (
                  <div key={`${id}-${i}`}>{cardTile(id, 100)}</div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* What happened */}
      {turnsPlayed.length > 0 && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <p className="font-semibold">Turns</p>
            {turnLog}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
