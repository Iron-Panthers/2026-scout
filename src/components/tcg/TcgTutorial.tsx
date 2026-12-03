import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { setCodeFor, type TcgCard as Card } from "@/lib/tcg";
import {
  isRobotCard,
  SCOUTCG_DECK_SIZE,
  SCOUTCG_DEFAULT_ROUNDS,
  SCOUTCG_MAX_PLAYING,
  SCOUTCG_MAX_ROBOTS,
  SCOUTCG_MAX_ROUNDS,
  SCOUTCG_MIN_ROBOTS,
  SCOUTCG_OPENING_HAND,
  SCOUTCG_SCORING_CAP,
  markTutorialSeen,
} from "@/lib/scoutcg";
import { TcgCard } from "./TcgCard";

/** A row of cards that wraps, for the tutorial's examples. */
function CardRow({ cards, setSizes, width = 104, children }: { cards: Card[]; setSizes: Map<string, number>; width?: number; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {cards.map((card, i) => (
        <TcgCard key={`${card.id}-${i}`} card={card} setSize={setSizes.get(card.pack_id) ?? 0} setCode={setCodeFor(card.pack_id)} width={width} />
      ))}
      {children}
    </div>
  );
}

const Term = ({ children }: { children: ReactNode }) => <strong className="text-foreground">{children}</strong>;

/**
 * The ScouTCG tutorial: walks through a match step by step with real cards from the set, with a
 * few hands-on steps (picking robots, ordering matchups, a worked scoring example).
 */
export function TcgTutorial({
  open,
  onOpenChange,
  cards,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cards: Card[];
}) {
  const [step, setStep] = useState(0);
  // Hands-on steps
  const [picked, setPicked] = useState<string[]>([]);
  const [order, setOrder] = useState<string[] | null>(null);

  const setSizes = useMemo(() => {
    const sizes = new Map<string, number>();
    for (const card of cards) sizes.set(card.pack_id, (sizes.get(card.pack_id) ?? 0) + 1);
    return sizes;
  }, [cards]);

  // Example cards from the set (by team number), falling back to whatever robots exist
  const robots = cards.filter(isRobotCard);
  const team = (number: number, fallback = 0) => robots.find((card) => card.team_number === number) ?? robots[fallback];
  const member = cards.find((card) => card.card_kind === "member" && card.ability_name) ?? cards.find((card) => !isRobotCard(card));
  const ex = {
    hightide: team(4414, 0),
    bread: team(5940, 1),
    madtown: team(1323, 2),
    citrus: team(1678, 3),
    poofs: team(254, 4),
    eagle: team(2073, 5),
    plainA: team(2135, 6),
    plainB: team(5817, 7),
  };
  const sp = (card: Card | undefined) => card?.scoring_power ?? 0;
  const name = (card: Card | undefined) => card?.team_name ?? "a robot";

  if (!ex.hightide || !ex.bread || !ex.madtown) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>ScouTCG tutorial</DialogTitle>
          <DialogDescription>The cards are still loading. Try again in a moment.</DialogDescription>
        </DialogContent>
      </Dialog>
    );
  }

  const setupChoices = [ex.hightide, ex.bread, ex.madtown, ex.citrus].filter(Boolean) as Card[];
  const yourLineup = [ex.hightide, ex.bread, ex.citrus].filter(Boolean) as Card[];
  const theirLineup = [ex.madtown, ex.poofs].filter(Boolean) as Card[];
  const currentOrder = (order ?? yourLineup.map((card) => card.id)).map((id) => yourLineup.find((card) => card.id === id)!).filter(Boolean);

  // Worked example: your BREAD against their MadTown, with their Julian Hackos attached and rolling 50%
  const worked = (() => {
    const lines: Array<{ label: string; value: number }> = [];
    let value = sp(ex.bread);
    lines.push({ label: `${name(ex.bread)}'s printed scoring power`, value });
    // Member cards apply first
    if (member?.ability_name) {
      value = Math.round(value * 50) / 100;
      lines.push({ label: `Member cards first: ${name(member)}'s ${member.ability_name} rolls 50%: −50%`, value });
    }
    if (ex.madtown.ability_name === "Shot Blocker") {
      if (value > 0 && value % 2 === 0) {
        value = value / 2;
        lines.push({ label: `${name(ex.madtown)}'s Shot Blocker: ${sp(ex.bread)} is even, so it's halved`, value });
      } else {
        lines.push({ label: `${name(ex.madtown)}'s Shot Blocker: ${sp(ex.bread)} is odd, so nothing happens`, value });
      }
    }
    value = Math.min(Math.max(value, 0), SCOUTCG_SCORING_CAP);
    lines.push({ label: `Never below 0, at most ${SCOUTCG_SCORING_CAP}`, value });
    value += 2;
    lines.push({ label: `${name(ex.bread)}'s Modulate!: +2 after everything else`, value });
    // Matchup: only the difference over the opposing robot counts
    const theirs = sp(ex.madtown);
    const scored = Math.max(0, Math.round((value - theirs) * 10) / 10);
    lines.push({
      label: `Against ${name(ex.madtown)}'s ${theirs}: ${scored > 0 ? "adds the difference" : "not stronger, so it adds nothing"}`,
      value: scored,
    });
    lines.push({ label: "In Auto, doubled", value: scored * 2 });
    return lines;
  })();

  const steps: Array<{ title: string; body: ReactNode }> = [
    {
      title: "Welcome to ScouTCG",
      body: (
        <>
          <p>
            ScouTCG is a card game played with the cards you pull from packs in the Shop. You and another player each bring a deck
            and battle over a set number of <Term>rounds</Term>.
          </p>
          <p>
            <Term>Whoever has more points after the last round wins.</Term> Matches last 1 to {SCOUTCG_MAX_ROUNDS} rounds ({SCOUTCG_DEFAULT_ROUNDS}{" "}
            by default), picked when the match is started.
          </p>
          <CardRow cards={[ex.hightide, member].filter(Boolean) as Card[]} setSizes={setSizes} width={120} />
        </>
      ),
    },
    {
      title: "Two kinds of cards",
      body: (
        <>
          <p>
            <Term>Robot cards</Term> are the team cards. They're the ones that score points.
          </p>
          <p>
            <Term>Member cards</Term> are people (<Term>mentor cards</Term> are member cards too), and <Term>items</Term> are parts and tools (like a Rivet or a Hex Key). You play them onto your robots to help them, and
            each has its own ability.
          </p>
          <CardRow cards={[ex.poofs, member].filter(Boolean) as Card[]} setSizes={setSizes} width={130} />
        </>
      ),
    },
    {
      title: "Scoring power",
      body: (
        <>
          <p>
            The number in a robot's top right corner is its <Term>scoring power (SP)</Term>. It's never more than{" "}
            {SCOUTCG_SCORING_CAP}.
          </p>
          <p>
            {name(ex.hightide)} has {sp(ex.hightide)}, {name(ex.bread)} has {sp(ex.bread)}, and {name(ex.plainA)} has {sp(ex.plainA)}. Stronger
            robots tend to be rarer.
          </p>
          <CardRow cards={[ex.hightide, ex.bread, ex.plainA].filter(Boolean) as Card[]} setSizes={setSizes} />
        </>
      ),
    },
    {
      title: "Building a deck",
      body: (
        <>
          <p>
            A deck is {SCOUTCG_DECK_SIZE} cards: {SCOUTCG_MIN_ROBOTS} to {SCOUTCG_MAX_ROBOTS} robots, and the rest other cards like member
            cards. You can only use cards you own.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Each robot can only be in a deck once.</li>
            <li>Other cards can have up to 2 copies each (if you own them).</li>
            <li>For now, decks can be smaller than {SCOUTCG_DECK_SIZE} until there are enough non-robot cards to fill one.</li>
          </ul>
          <p>Build decks in the Decks tab.</p>
        </>
      ),
    },
    {
      title: "Before the first round",
      body: (
        <>
          <p>
            Choose up to {SCOUTCG_MAX_PLAYING} of your robots to be <Term>playing</Term>. The others sit out as <Term>backups</Term>. Your
            opponent can't see your picks until you've both chosen.
          </p>
          <p className="font-medium text-foreground">Try it: pick up to {SCOUTCG_MAX_PLAYING} robots.</p>
          <div className="flex flex-wrap justify-center gap-2">
            {setupChoices.map((card) => {
              const on = picked.includes(card.id);
              const full = !on && picked.length >= SCOUTCG_MAX_PLAYING;
              return (
                <button
                  key={card.id}
                  type="button"
                  disabled={full}
                  aria-pressed={on}
                  className={`rounded-[0.9em] transition-transform ${on ? "ring-4 ring-primary" : full ? "opacity-40" : "hover:-translate-y-1"}`}
                  onClick={() => setPicked((prev) => (on ? prev.filter((id) => id !== card.id) : [...prev, card.id]))}
                >
                  <TcgCard card={card} setSize={setSizes.get(card.pack_id) ?? 0} setCode={setCodeFor(card.pack_id)} width={96} />
                </button>
              );
            })}
          </div>
          <p className="text-center text-xs">
            {picked.length === 0
              ? "Nothing picked yet."
              : `Playing: ${picked.map((id) => name(setupChoices.find((card) => card.id === id))).join(", ")}${
                  picked.length === SCOUTCG_MAX_PLAYING ? ` · ${name(setupChoices.find((card) => !picked.includes(card.id)))} is a backup` : ""
                }`}
          </p>
          <p>
            Then you draw {SCOUTCG_OPENING_HAND} cards into your hand. Robots never go into your draw pile, so you only ever draw the
            other cards.
          </p>
        </>
      ),
    },
    {
      title: "Drawing cards",
      body: (
        <>
          <ul className="list-disc space-y-1 pl-5">
            <li>At the start of every round, both players draw a card, including the first round.</li>
            <li>There's no hand limit: keep cards as long as you like.</li>
            <li>
              Cards you play go to your <Term>discard pile</Term> for good. They're never shuffled back in.
            </li>
            <li>When your draw pile runs out, you stop drawing.</li>
          </ul>
          <p>You can always see how many cards your opponent has in hand, in their deck, and in their discard pile.</p>
        </>
      ),
    },
    {
      title: "Matchups",
      body: (
        <>
          <p>
            Each round, both players secretly put their playing robots in order. Your first robot is matched against their first, your
            second against their second, and so on. There are only as many <Term>matchups</Term> as the player with fewer robots has.
          </p>
          <p className="font-medium text-foreground">Try it: reorder your robots against theirs.</p>
          <ol className="space-y-1.5">
            {currentOrder.map((card, i) => {
              const opponent = theirLineup[i];
              return (
                <li key={card.id} className="flex items-center gap-2 rounded-md border bg-background p-2 text-sm">
                  <div className="flex flex-col">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      disabled={i === 0}
                      aria-label="Move up"
                      onClick={() => {
                        const next = currentOrder.map((c) => c.id);
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        setOrder(next);
                      }}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      disabled={i === currentOrder.length - 1}
                      aria-label="Move down"
                      onClick={() => {
                        const next = currentOrder.map((c) => c.id);
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        setOrder(next);
                      }}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-foreground">
                      {i + 1}. {name(card)}
                    </span>{" "}
                    {opponent ? `vs their ${name(opponent)}` : <span className="italic">unmatched</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          <p>
            In each matchup, the two robots compare scoring power (after every effect). The stronger one adds{" "}
            <Term>only the difference</Term> to its player's score; the weaker one adds nothing, and a tie adds nothing for either. An
            8 against a 5 scores 3.
          </p>
          <p>
            An <Term>unmatched</Term> robot has no one to beat, so it adds its whole scoring power, but its own ability doesn't work
            that round (its member card and items still do).
          </p>
          <p>
            Some abilities (like Mixtape) make a robot <Term>sit out</Term> the next round. One of your backups fills in for it, and it
            comes back the round after. No backups? You play one robot fewer that round.
          </p>
        </>
      ),
    },
    {
      title: "Member cards and items",
      body: (
        <>
          <p>
            When you put your robots in order, you can also drag member cards and items from your hand onto any of your robots, matched
            or not. They <Term>stay on that robot for the rest of the match</Term> and work every round it plays.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>A robot can have one member card, and any number of items.</li>
            <li>While a robot sits out or isn't active, its cards stay on it but do nothing.</li>
            <li>On an unmatched robot, a card that acts on the opposing robot has nothing to act on.</li>
          </ul>
          {member && (
            <CardRow cards={[member]} setSizes={setSizes} width={140}>
              <p className="max-w-56 text-sm">
                {member.ability_name ? (
                  <>
                    <Term>{member.ability_name}</Term>: {member.ability_text}
                  </>
                ) : (
                  "Member cards' abilities show on the card."
                )}
              </p>
            </CardRow>
          )}
          <p>Every member card you play counts toward a tiebreaker, even if its ability gets blocked. Items don't.</p>
        </>
      ),
    },
    {
      title: "Robot abilities",
      body: (
        <>
          <p>
            Some robots have an <Term>ability</Term> of their own, shown on the card. Robot abilities only work while the robot is in a
            matchup.
          </p>
          <CardRow cards={[ex.madtown, ex.citrus, ex.bread].filter(Boolean) as Card[]} setSizes={setSizes} width={110} />
          <ul className="list-disc space-y-1 pl-5">
            {[ex.madtown, ex.citrus, ex.bread, ex.hightide, ex.eagle]
              .filter((card): card is Card => !!card?.ability_name)
              .map((card) => (
                <li key={card.id}>
                  <Term>{card.ability_name}</Term> ({name(card)}): {card.ability_text}
                </li>
              ))}
          </ul>
        </>
      ),
    },
    {
      title: "Batteries",
      body: (
        <>
          <p>
            Robot abilities need <Term>batteries</Term>. The battery icons next to an ability's name show how many it needs. Abilities
            with none (like Team Spirit) are free and always on.
          </p>
          <CardRow cards={[ex.madtown, ex.bread].filter(Boolean) as Card[]} setSizes={setSizes} width={130} />
          <ul className="list-disc space-y-1 pl-5">
            <li>At the start of every round, including Auto, you roll a die for 1 to 6 batteries.</li>
            <li>
              When you lock in your move, switch on the abilities you want to use, as long as they don't need more batteries than you
              rolled. Abilities you don't switch on do nothing that round.
            </li>
            <li>Only robots in a matchup can use their abilities.</li>
            <li>Unused batteries are lost when the round ends.</li>
            <li>Both players' rolls are public, but which abilities you switched on stays secret until the round plays out.</li>
            <li>Member cards' and items' abilities don't need batteries.</li>
            <li>
              A <Term>Hex Key</Term> (an item) lowers its robot's ability cost by 1, starting the round you play it. Two take off 2, but a
              cost never goes below 0. An ability brought down to 0 is free and always on.
            </li>
          </ul>
        </>
      ),
    },
    {
      title: "How a robot's points are worked out",
      body: (
        <>
          <p>When several effects hit the same robot, they always happen in this order:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Start from its printed scoring power.</li>
            <li>
              Member cards always go first. In a matchup, the card attached to the robot with the higher printed scoring power applies
              first (on a tie, each robot's own card first).
            </li>
            <li>
              Then the opposing robot's cuts: flat ones (Certified Dumper, Dominate!!!), then Shot Blocker. "Even" and "more than 15" are
              checked on printed scoring power. Limestone, or Final Boss landing heads, ignores every cut, member cards' too.
            </li>
            <li>Increases: Team Spirit, Dominate!!!.</li>
            <li>Never below 0, and at most {SCOUTCG_SCORING_CAP} (Short or Tall? raises it).</li>
            <li>Modulate!'s +2.</li>
            <li>Compared with the robot it's matched against: it adds the difference if it's stronger, otherwise nothing.</li>
            <li>Doubled in Auto.</li>
          </ol>
          <div className="space-y-1 rounded-md border bg-background p-3 text-sm">
            <p className="font-medium text-foreground">
              Example: your {name(ex.bread)} vs their {name(ex.madtown)}
              {member?.ability_name ? `, with ${name(member)} attached to theirs` : ""}
            </p>
            {worked.map((line) => (
              <div key={line.label} className="flex justify-between gap-3">
                <span>{line.label}</span>
                <span className="font-semibold tabular-nums text-foreground">{line.value}</span>
              </div>
            ))}
          </div>
          <p>Points can have a tenths place, like 2.5.</p>
        </>
      ),
    },
    {
      title: "Auto: the first round",
      body: (
        <>
          <p>
            Round 1 is <Term>Auto</Term>. <Term>Every point scored in Auto counts double</Term>, so a strong opening lineup can build an
            early lead. Some robots' moves may also be different in Auto.
          </p>
          <p>
            Points scored in Auto also matter for breaking ties, so it's worth putting your best robots in from the start.
          </p>
        </>
      ),
    },
    {
      title: "Playing a round",
      body: (
        <>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Both players draw a card.</li>
            <li>Each player orders their robots and plays any member cards and items onto them, then locks in their move.</li>
            <li>
              Moves are secret: you'll only see that your opponent has locked in. There's no time limit, so you can each move whenever
              you like.
            </li>
            <li>
              Once you've both locked in, the round plays out: each matchup's stronger robot scores the difference, unmatched robots
              score in full, and the turn log shows what happened.
            </li>
          </ol>
          <p>
            A robot can become <Term>inactive</Term> during a match. Inactive robots don't score.
          </p>
        </>
      ),
    },
    {
      title: "Winning",
      body: (
        <>
          <p>After the last round, whoever has more points wins. If it's a tie:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Whoever scored more points in Auto wins.</li>
            <li>Then whoever played more member cards wins.</li>
            <li>Still tied? You both win.</li>
          </ol>
          <p>You can forfeit a match anytime; your opponent wins.</p>
        </>
      ),
    },
    {
      title: "You're ready",
      body: (
        <>
          <p>
            Build a deck in the <Term>Decks</Term> tab, then come back to Play to <Term>find an opponent</Term>,{" "}
            <Term>challenge</Term> someone you know, or practice against the <Term>ScouTCG AI</Term>.
          </p>
          <p>You can replay this tutorial anytime with the Tutorial button on the Play tab.</p>
        </>
      ),
    },
  ];

  const last = step === steps.length - 1;
  const close = () => {
    markTutorialSeen();
    onOpenChange(false);
    setStep(0);
    setPicked([]);
    setOrder(null);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      {/* The same size on every step: long steps scroll inside, short ones leave space below */}
      <DialogContent className="flex h-[min(40rem,90vh)] flex-col gap-4 sm:max-w-xl">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Tutorial · {step + 1} of {steps.length}
          </p>
          <DialogTitle>{steps[step].title}</DialogTitle>
          <DialogDescription className="sr-only">ScouTCG tutorial</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto text-sm text-muted-foreground">{steps[step].body}</div>
        {/* Progress */}
        <div className="flex justify-center gap-1" aria-hidden>
          {steps.map((_, i) => (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              className={`h-1.5 rounded-full transition-all ${i === step ? "w-5 bg-primary" : "w-1.5 bg-muted-foreground/30"}`}
              onClick={() => setStep(i)}
            />
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" onClick={close}>
            Skip
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" className="gap-1" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
            {last ? (
              <Button className="gap-1" onClick={close}>
                <Check className="h-4 w-4" />
                Done
              </Button>
            ) : (
              <Button className="gap-1" onClick={() => setStep((s) => s + 1)}>
                Next
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
