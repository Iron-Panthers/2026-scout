import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Coins, Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useDevMode } from "@/contexts/DevModeContext";
import { CardBinder } from "@/components/tcg/CardBinder";
import { DeckBuilder } from "@/components/tcg/DeckBuilder";
import { TcgPacksTab } from "@/components/tcg/TcgPacksTab";
import { getGameProfile } from "@/lib/gameProfiles";

// Play (matches) and the tutorial are switched off for now; their components were removed (see git
// history to bring them back), and their server functions are still in the database.
const TABS = ["packs", "decks", "binder"] as const;
type Tab = (typeof TABS)[number];

/**
 * ScouTCG, opened from your profile's Games: open card packs, build decks, and look through
 * your binder.
 */
export default function ScouTCG() {
  const navigate = useNavigate();
  const { user } = useAuth();
  // Dev mode spends the sandbox's points
  const { devMode } = useDevMode();
  // ?tab=decks or ?tab=binder opens on that tab; anything else (including old ?tab=play and
  // ?match= links) opens on Packs
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "packs";
  const [points, setPoints] = useState<number | null>(null);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    getGameProfile(user.id).then((profile) => {
      if (!cancelled) setPoints(profile?.points ?? 0);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, devMode]);

  const openTab = (value: string) => setSearchParams({ tab: value }, { replace: true });

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" className="gap-1.5 rounded-md hover:border-secondary hover:bg-secondary hover:text-secondary-foreground" onClick={() => navigate("/profile?view=games")}>
              <ArrowLeft className="h-4 w-4" />
              Games
            </Button>
            <div className="flex items-center gap-2">
              <Layers className="h-6 w-6 text-primary" />
              <span className="text-2xl font-bold">ScouTCG</span>
            </div>
          </div>
          <Badge variant="outline" className="gap-1.5 border-yellow-500/40 bg-yellow-500/10 text-sm font-semibold text-yellow-400">
            <Coins className="h-3.5 w-3.5" />
            {points == null ? "—" : points.toLocaleString()} pts
          </Badge>
        </div>

        <Tabs value={tab} onValueChange={openTab}>
          <TabsList className="w-full">
            <TabsTrigger value="packs" className="flex-1">
              Packs
            </TabsTrigger>
            <TabsTrigger value="decks" className="flex-1">
              Decks
            </TabsTrigger>
            <TabsTrigger value="binder" className="flex-1">
              Binder
            </TabsTrigger>
          </TabsList>

          <TabsContent value="packs" className="mt-4">
            {user?.id && points != null ? (
              <TcgPacksTab userId={user.id} points={points} onPointsChange={setPoints} />
            ) : (
              <p className="py-10 text-center text-muted-foreground">Loading packs...</p>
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
    </div>
  );
}
