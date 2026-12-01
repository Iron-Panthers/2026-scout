import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, ChevronRight, Loader2, Search, Swords, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDevMode } from "@/contexts/DevModeContext";
import { useMessages } from "@/contexts/MessagesContext";
import { useToast } from "@/hooks/use-toast";
import { getBinder, type TcgCard } from "@/lib/tcg";
import {
  cancelTcgMatch,
  challengeTcgPlayer,
  deckProblems,
  didIWin,
  formatPoints,
  getTcgDecks,
  joinTcgQueue,
  listMyTcgMatches,
  respondTcgChallenge,
  roundLabel,
  startTcgAiMatch,
  startTcgAiSandboxMatch,
  SCOUTCG_DEFAULT_ROUNDS,
  SCOUTCG_MAX_ROUNDS,
  SCOUTCG_MIN_ROUNDS,
  subscribeToTcgMatches,
  type TcgDeck,
  type TcgMatchSummary,
} from "@/lib/scoutcg";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A deck picker limited to decks that can be played right now. */
function DeckSelect({ decks, value, onChange }: { decks: TcgDeck[]; value: string; onChange: (id: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full sm:w-56" aria-label="Deck">
        <SelectValue placeholder="Choose a deck" />
      </SelectTrigger>
      <SelectContent>
        {decks.map((deck) => (
          <SelectItem key={deck.id} value={deck.id}>
            {deck.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function statusText(match: TcgMatchSummary): string {
  switch (match.status) {
    case "challenge":
      return `${match.my_seat === 2 ? "Challenged you" : "Waiting for them to accept"} · ${match.rounds} rounds`;
    case "queued":
      return `Looking for an opponent · ${match.rounds} rounds`;
    case "setup":
      return match.my_turn ? "Choose your robots" : "Waiting for them to choose robots";
    case "active":
      return `${roundLabel(match.turn, match.rounds)} · ${match.my_turn ? "Your move" : "Waiting for their move"}`;
    case "declined":
      return match.my_seat === 1 ? "Declined your challenge" : "You declined";
    case "finished":
      return match.winner === "both" ? "Both won" : didIWin(match) ? "You won" : "You lost";
    default:
      return match.status;
  }
}

/** The ScouTCG page's Play tab: start matches, answer challenges, and open matches in progress. */
export function TcgPlayTab({
  userId,
  cardsById,
  onOpenMatch,
  onBuildDeck,
}: {
  userId: string;
  cardsById: Map<string, TcgCard>;
  onOpenMatch: (matchId: string) => void;
  onBuildDeck: () => void;
}) {
  const { toast } = useToast();
  const { devMode } = useDevMode();
  const { contacts } = useMessages();
  const [decks, setDecks] = useState<TcgDeck[] | null>(null);
  const [matches, setMatches] = useState<TcgMatchSummary[] | null>(null);
  const [deckId, setDeckId] = useState("");
  const [opponentId, setOpponentId] = useState("");
  const [rounds, setRounds] = useState(SCOUTCG_DEFAULT_ROUNDS);
  const [busy, setBusy] = useState<string | null>(null);
  // An incoming challenge being accepted: which deck to answer with
  const [answerDeck, setAnswerDeck] = useState<Record<string, string>>({});

  // Dev mode: the sandbox's decks and AI matches (people can't be played in dev mode)
  const refreshMatches = useCallback(() => {
    listMyTcgMatches(devMode)
      .then(setMatches)
      .catch((error) => {
        console.error("Error loading matches:", error);
        setMatches([]);
      });
  }, [devMode]);

  useEffect(() => {
    let cancelled = false;
    setDecks(null);
    setMatches(null);
    setDeckId("");
    // The account's decks and binder, or in dev mode the sandbox's
    Promise.all([getTcgDecks(userId), getBinder(userId, devMode)]).then(([list, owned]) => {
      if (cancelled) return;
      const playable = list.filter((deck) => deckProblems(deck.card_ids, cardsById, owned).length === 0);
      setDecks(playable);
      setDeckId((current) => current || playable[0]?.id || "");
    });
    refreshMatches();
    const unsubscribe = subscribeToTcgMatches(userId, refreshMatches);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [userId, cardsById, devMode, refreshMatches]);

  const people = useMemo(() => [...contacts].filter((person) => person.id !== userId).sort((a, b) => a.name.localeCompare(b.name)), [contacts, userId]);

  async function run(key: string, action: () => Promise<unknown>, success?: string) {
    setBusy(key);
    try {
      await action();
      if (success) toast({ title: success });
      refreshMatches();
    } catch (error) {
      toast({ title: "Something went wrong", description: errorText(error), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  const ongoing = (matches ?? []).filter((match) => !["finished", "declined"].includes(match.status));
  const past = (matches ?? []).filter((match) => ["finished", "declined"].includes(match.status));
  const waitingInQueue = ongoing.some((match) => match.status === "queued");

  return (
    <div className="space-y-4">
      {/* Starting a match */}
      <Card>
        <CardContent className="space-y-4 p-5">
          <h3 className="flex items-center gap-2 font-semibold">
            <Swords className="h-4 w-4" />
            New match
          </h3>
          {devMode && (
            <p className="text-xs text-muted-foreground">
              Dev mode: you can play the AI with the sandbox's decks. These matches are kept apart from your real ones. Playing people is
              off in dev mode.
            </p>
          )}
          {decks === null ? (
            <p className="text-sm text-muted-foreground">Loading decks...</p>
          ) : decks.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              You need a deck that's ready to play.
              <Button size="sm" variant="outline" onClick={onBuildDeck}>
                Build a deck
              </Button>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-sm text-muted-foreground">Deck</p>
                <DeckSelect decks={decks} value={deckId} onChange={setDeckId} />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm text-muted-foreground">Rounds (whoever has more points after the last round wins)</p>
                <Select value={String(rounds)} onValueChange={(value) => setRounds(Number(value))}>
                  <SelectTrigger className="w-full sm:w-56" aria-label="Rounds">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: SCOUTCG_MAX_ROUNDS - SCOUTCG_MIN_ROUNDS + 1 }, (_, i) => SCOUTCG_MIN_ROUNDS + i).map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n} {n === 1 ? "round" : "rounds"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!devMode && <p className="text-xs text-muted-foreground">Find an opponent only pairs you with someone who picked the same number of rounds.</p>}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                {!devMode && (
                  <Button
                    className="gap-1.5"
                    disabled={!deckId || !!busy || waitingInQueue}
                    onClick={() =>
                      run("queue", async () => {
                        const matchId = await joinTcgQueue(deckId, rounds);
                        const list = await listMyTcgMatches();
                        // Paired at once: straight into the match
                        if (list.find((match) => match.id === matchId)?.status === "setup") onOpenMatch(matchId);
                      })
                    }
                  >
                    {busy === "queue" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                    {waitingInQueue ? "Looking for an opponent..." : "Find an opponent"}
                  </Button>
                )}
                <Button
                  variant={devMode ? "default" : "outline"}
                  className="gap-1.5"
                  disabled={!deckId || !!busy}
                  onClick={() =>
                    run("ai", async () => {
                      const deck = decks.find((d) => d.id === deckId);
                      if (!deck) return;
                      onOpenMatch(devMode ? await startTcgAiSandboxMatch(deck.card_ids, rounds) : await startTcgAiMatch(deckId, rounds));
                    })
                  }
                >
                  {busy === "ai" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
                  Play the AI
                </Button>
                {!devMode && (
                  <>
                    <span className="text-center text-xs text-muted-foreground sm:pb-2.5">or</span>
                    <div className="flex flex-1 flex-col gap-2 sm:flex-row">
                      <Select value={opponentId} onValueChange={setOpponentId}>
                        <SelectTrigger className="w-full sm:w-56" aria-label="Player to challenge">
                          <SelectValue placeholder="Choose a player" />
                        </SelectTrigger>
                        <SelectContent>
                          {people.map((person) => (
                            <SelectItem key={person.id} value={person.id}>
                              {person.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        variant="outline"
                        className="gap-1.5"
                        disabled={!deckId || !opponentId || !!busy}
                        onClick={() =>
                          run(
                            "challenge",
                            async () => {
                              await challengeTcgPlayer(opponentId, deckId, rounds);
                              setOpponentId("");
                            },
                            "Challenge sent"
                          )
                        }
                      >
                        {busy === "challenge" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
                        Challenge
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Matches */}
      <section className="space-y-2">
        <h3 className="font-semibold">Your matches</h3>
        {matches === null ? (
          <p className="text-sm text-muted-foreground">Loading matches...</p>
        ) : ongoing.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No matches going on.</p>
        ) : (
          <ul className="space-y-2">
            {ongoing.map((match) => {
              const incoming = match.status === "challenge" && match.my_seat === 2;
              const withdrawable = (match.status === "challenge" && match.my_seat === 1) || match.status === "queued";
              const openable = match.status === "setup" || match.status === "active";
              return (
                <li key={match.id} className="rounded-lg border bg-card p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" className="min-w-0 flex-1 text-left disabled:cursor-default" disabled={!openable} onClick={() => onOpenMatch(match.id)}>
                      <p className="truncate font-medium">{match.opponent_name ? `vs ${match.opponent_name}` : "Open queue"}</p>
                      <p className="text-sm text-muted-foreground">
                        {statusText(match)}
                        {match.status === "active" && ` · ${formatPoints(match.my_score)}–${formatPoints(match.opponent_score)}`}
                      </p>
                    </button>
                    {match.my_turn && !incoming && <Badge>Your move</Badge>}
                    {openable && (
                      <Button size="sm" variant="ghost" className="gap-1" onClick={() => onOpenMatch(match.id)}>
                        Open
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    )}
                    {withdrawable && (
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run(match.id, () => cancelTcgMatch(match.id))}>
                        {match.status === "queued" ? "Stop looking" : "Withdraw"}
                      </Button>
                    )}
                  </div>
                  {incoming && (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                      {decks && decks.length > 0 ? (
                        <>
                          <DeckSelect
                            decks={decks}
                            value={answerDeck[match.id] ?? deckId}
                            onChange={(id) => setAnswerDeck((prev) => ({ ...prev, [match.id]: id }))}
                          />
                          <Button
                            size="sm"
                            disabled={!!busy || !(answerDeck[match.id] ?? deckId)}
                            onClick={() =>
                              run(match.id, async () => {
                                await respondTcgChallenge(match.id, answerDeck[match.id] ?? deckId);
                                onOpenMatch(match.id);
                              })
                            }
                          >
                            Accept
                          </Button>
                        </>
                      ) : (
                        <span className="text-sm text-muted-foreground">Build a deck to accept.</span>
                      )}
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(match.id, () => respondTcgChallenge(match.id, null))}>
                        Decline
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-semibold">Recent results</h3>
          <ul className="space-y-1">
            {past.map((match) => (
              <li key={match.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-accent/40 disabled:cursor-default disabled:hover:bg-transparent"
                  disabled={match.status !== "finished"}
                  onClick={() => onOpenMatch(match.id)}
                >
                  <span className="truncate">vs {match.opponent_name ?? "someone"}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {statusText(match)}
                    {match.status === "finished" && match.finish_reason === "forfeit" ? " (forfeit)" : ""}
                    {match.status === "finished" && ` · ${formatPoints(match.my_score)}–${formatPoints(match.opponent_score)}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
