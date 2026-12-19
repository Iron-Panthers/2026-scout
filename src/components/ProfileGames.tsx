import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { GameCard } from "@/components/GameCard";
import { GamePlayer } from "@/components/GamePlayer";
import { CardBinder } from "@/components/tcg/CardBinder";
import { GAMES } from "@/config/games";
import { getGameProfile } from "@/lib/gameProfiles";
import type { GameDefinition } from "@/types";

/**
 * The profile's Games tab. Your own: the games you own (free ones and ones bought in the Shop),
 * played from here. Someone else's: which games they own is private, so it shows their ScouTCG
 * cards instead.
 */
export function ProfileGames({ userId, isOwn, onVisitShop }: { userId: string; isOwn: boolean; onVisitShop?: () => void }) {
  const navigate = useNavigate();
  const [unlocked, setUnlocked] = useState<string[] | null>(null);
  const [playing, setPlaying] = useState<GameDefinition | null>(null);

  useEffect(() => {
    if (!isOwn) return;
    let cancelled = false;
    getGameProfile(userId).then((profile) => {
      if (!cancelled) setUnlocked(profile?.unlocked_games ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, isOwn]);

  if (!isOwn) {
    return (
      <div className="space-y-3">
        <h3 className="font-semibold">ScouTCG cards</h3>
        <CardBinder userId={userId} isOwn={false} />
      </div>
    );
  }

  if (unlocked === null) return <p className="py-10 text-center text-muted-foreground">Loading games...</p>;

  const owned = GAMES.filter((game) => game.cost === 0 || unlocked.includes(game.id));
  const lockedCount = GAMES.length - owned.length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {owned.map((game) => (
          <GameCard
            key={game.id}
            game={game}
            isUnlocked
            userPoints={0}
            onBuy={() => {}}
            onPlay={() => (game.route ? navigate(game.route) : setPlaying(game))}
          />
        ))}
      </div>
      {lockedCount > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">
          <span>
            {lockedCount} more {lockedCount === 1 ? "game" : "games"} in the Shop
          </span>
          <Button size="sm" variant="outline" onClick={() => (onVisitShop ? onVisitShop() : navigate("/shop"))}>
            Visit the Shop
          </Button>
        </div>
      )}
      {playing && <GamePlayer game={playing} onClose={() => setPlaying(null)} />}
    </div>
  );
}
