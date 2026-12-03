import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, GraduationCap, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { CardBinder } from "@/components/tcg/CardBinder";
import { DeckBuilder } from "@/components/tcg/DeckBuilder";
import { TcgMatchScreen } from "@/components/tcg/TcgMatchScreen";
import { TcgPlayTab } from "@/components/tcg/TcgPlayTab";
import { TcgTutorial } from "@/components/tcg/TcgTutorial";
import { getAllTcgCards, type TcgCard } from "@/lib/tcg";
import { tutorialSeen } from "@/lib/scoutcg";

const TABS = ["play", "decks", "binder"] as const;
type Tab = (typeof TABS)[number];

/** ScouTCG: play matches with your cards, build decks, and look through your binder. */
export default function ScouTCG() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // ?tab=binder (from the Shop's TCG tab) opens on the binder; ?match= opens a match
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "play";
  const matchId = searchParams.get("match");
  const [cards, setCards] = useState<TcgCard[] | null>(null);
  // Opens by itself the first time someone comes to Play; replayable from the Tutorial button
  const [tutorialOpen, setTutorialOpen] = useState(() => tab === "play" && !matchId && !tutorialSeen());

  useEffect(() => {
    let cancelled = false;
    getAllTcgCards().then((list) => !cancelled && setCards(list));
    return () => {
      cancelled = true;
    };
  }, []);

  const cardsById = useMemo(() => new Map((cards ?? []).map((card) => [card.id, card])), [cards]);
  const setSizes = useMemo(() => {
    const sizes = new Map<string, number>();
    for (const card of cards ?? []) sizes.set(card.pack_id, (sizes.get(card.pack_id) ?? 0) + 1);
    return sizes;
  }, [cards]);

  const openMatch = (id: string | null) => setSearchParams(id ? { tab: "play", match: id } : { tab: "play" });

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-5">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" className="gap-2 px-2" onClick={() => navigate("/profile?view=games")}>
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
          <div className="flex items-center gap-2">
            <Layers className="h-6 w-6 text-primary" />
            <span className="text-2xl font-bold">ScouTCG</span>
          </div>
        </div>

        <Tabs value={tab} onValueChange={(value) => setSearchParams({ tab: value }, { replace: true })}>
          <TabsList className="w-full">
            <TabsTrigger value="play" className="flex-1">
              Play
            </TabsTrigger>
            <TabsTrigger value="decks" className="flex-1">
              Decks
            </TabsTrigger>
            <TabsTrigger value="binder" className="flex-1">
              Binder
            </TabsTrigger>
          </TabsList>

          <TabsContent value="play" className="mt-4 space-y-4">
            {!user?.id || cards === null ? (
              <p className="py-10 text-center text-muted-foreground">Loading...</p>
            ) : matchId ? (
              <TcgMatchScreen
                key={matchId}
                matchId={matchId}
                userId={user.id}
                cardsById={cardsById}
                setSizes={setSizes}
                onBack={() => openMatch(null)}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
                  <p className="text-sm text-muted-foreground">New to ScouTCG? The tutorial walks you through a match.</p>
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setTutorialOpen(true)}>
                    <GraduationCap className="h-4 w-4" />
                    Tutorial
                  </Button>
                </div>
                <TcgPlayTab
                  userId={user.id}
                  cardsById={cardsById}
                  onOpenMatch={openMatch}
                  onBuildDeck={() => setSearchParams({ tab: "decks" })}
                />
              </>
            )}
          </TabsContent>

          <TabsContent value="decks" className="mt-4">
            {user?.id && <DeckBuilder userId={user.id} />}
          </TabsContent>

          <TabsContent value="binder" className="mt-4">
            {user?.id && <CardBinder userId={user.id} isOwn />}
          </TabsContent>
        </Tabs>
      </div>
      {cards && <TcgTutorial open={tutorialOpen} onOpenChange={setTutorialOpen} cards={cards} />}
    </div>
  );
}
