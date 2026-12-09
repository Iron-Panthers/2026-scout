import { ArrowLeft, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";
import type { GameDefinition } from "@/types";
import { FrcdleGame } from "@/components/FrcdleGame";

interface GamePlayerProps {
  game: GameDefinition | null;
  onClose: () => void;
  /** Pre-built navigation URL for the Start Match button. Omit if match isn't configured yet. */
  startUrl?: string | null;
  /** Called when Start Match is clicked but the match isn't configured yet. */
  onStartWithoutConfig?: () => void;
  /** The player's new points balance after spending some in a game (FRCdle's bought spins). */
  onPointsChange?: (points: number) => void;
}

export function GamePlayer({ game, onClose, startUrl, onStartWithoutConfig, onPointsChange }: GamePlayerProps) {
  const navigate = useNavigate();

  if (!game) return null;

  // The Shop has no match to start, so it passes neither prop and the button is hidden.
  const showStartMatch = Boolean(startUrl || onStartWithoutConfig);

  function handleStartMatch() {
    if (startUrl) {
      navigate(startUrl);
    } else if (onStartWithoutConfig) {
      onStartWithoutConfig();
    } else {
      onClose();
    }
  }

  return (
    <div
      className="fixed inset-0 bg-background z-[9999] flex flex-col"
      role="dialog"
      aria-label={`Playing ${game.name}`}
    >
      {/* Top bar — always above the iframe, never overlapping game controls.
          This overlay is fixed to the viewport, so it skips the body's
          safe-area padding; pad for the notch / status bar here instead. */}
      <div className="relative flex items-center justify-between px-3 pb-2 pt-[calc(env(safe-area-inset-top)_+_0.5rem)] border-b border-border bg-background shrink-0">
        {/* The same back button as every game's (ScouTCG's too) */}
        <Button variant="outline" size="sm" className="gap-1.5 rounded-md hover:border-secondary hover:bg-secondary hover:text-secondary-foreground" onClick={onClose} aria-label="Close game and go back to games">
          <ArrowLeft className="h-4 w-4" />
          Games
        </Button>

        <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-sm font-medium text-muted-foreground">{game.name}</span>

        {showStartMatch && (
          <button
            onClick={handleStartMatch}
            className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors bg-primary text-primary-foreground hover:bg-primary/90"
            aria-label={startUrl ? "Start scouting match" : "Configure match in Settings first"}
            title={startUrl ? undefined : "Set up a match in Settings first"}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Start Match
          </button>
        )}
      </div>

      {game.id === "frcdle" ? (
        <FrcdleGame onPointsChange={onPointsChange} />
      ) : (
        <iframe
          src={game.iframeUrl}
          title={game.name}
          className="w-full flex-1 border-none"
          allow="fullscreen; autoplay"
          sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-pointer-lock"
        />
      )}
    </div>
  );
}
