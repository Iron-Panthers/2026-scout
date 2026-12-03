import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { CardBinder } from "@/components/tcg/CardBinder";
import { DeckBuilder } from "@/components/tcg/DeckBuilder";

// Play (matches) and the tutorial are switched off for now; TcgPlayTab, TcgMatchScreen and
// TcgTutorial are kept, ready to be put back as a "play" tab.
const TABS = ["decks", "binder"] as const;
type Tab = (typeof TABS)[number];

/** ScouTCG: build decks and look through your binder. */
export default function ScouTCG() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // ?tab=binder (from the Shop's TCG tab) opens on the binder; anything else (including old
  // ?tab=play and ?match= links) opens on Decks
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "decks";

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
            <TabsTrigger value="decks" className="flex-1">
              Decks
            </TabsTrigger>
            <TabsTrigger value="binder" className="flex-1">
              Binder
            </TabsTrigger>
          </TabsList>

          <TabsContent value="decks" className="mt-4">
            {user?.id && <DeckBuilder userId={user.id} />}
          </TabsContent>

          <TabsContent value="binder" className="mt-4">
            {user?.id && <CardBinder userId={user.id} isOwn />}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
