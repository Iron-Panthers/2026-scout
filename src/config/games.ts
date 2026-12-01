import type { GameDefinition } from "@/types";

// Points awarded per completed scouting submission
export const POINTS_PER_MATCH = 20;

// What an FRCdle spin beyond the day's free one costs, in points (the frcdle-spin edge
// function charges its own copy: keep them the same)
export const FRCDLE_SPIN_COST = 100;

// Event points awarded per completed scouting submission
export const EVENT_POINTS_PER_MATCH = 10;

// Static game catalog — games are iframe embeds, no DB table needed.
// To add a game: append an entry here and provide a real iframeUrl.
export const GAMES: GameDefinition[] = [
  {
    id: "2048",
    name: "2048",
    description: "Slide tiles to reach the 2048 tile.",
    cost: 0,
    // Self-hosted in public/games/2048.html — no X-Frame-Options issues
    iframeUrl: "/games/2048.html",
    thumbnailUrl: "/game-thumbnails/2048.svg",
  },
  {
    id: "tetris",
    name: "Tetris",
    description: "Classic block-stacking puzzle game.",
    cost: 20,
    // open-source React Tetris on GitHub Pages — no X-Frame-Options restriction
    iframeUrl: "https://onlinetetris.org/GoodOldTetris/",
    thumbnailUrl: "/game-thumbnails/tetris.png",
  },
  {
    id: "block-blast",
    name: "Block Blast",
    description: "Fit blocks onto the board to clear lines.",
    cost: 50,
    // GitHub Pages hosted — no X-Frame-Options restriction
    iframeUrl: "https://games.engineering.com/blockblastgame/index.html",
    thumbnailUrl: "/game-thumbnails/block-blast.png",
  },
  {
    id: "subway-surfers",
    name: "Subway Surfers",
    description: "Run, dodge, and surf through the subway.",
    cost: 50,
    // GitHub Pages hosted — no X-Frame-Options restriction
    iframeUrl: "https://77pen.github.io/p8/subway-surfers-newyork/",
    thumbnailUrl: "/game-thumbnails/subway-surfers.avif",
  },
  {
    id: "frcdle",
    name: "frcdle",
    description: "Spin six digits. Discover real FRC teams and their Match13 xP.",
    cost: 100,
    iframeUrl: "/games/frcdle.html",
    thumbnailUrl: "/game-thumbnails/frcdle.svg",
    thumbnailFit: "contain",
  },
  {
    id: "scoutcg",
    name: "ScouTCG",
    description: "Battle another player with the ScouTCG cards you've collected.",
    cost: 0,
    iframeUrl: "",
    thumbnailUrl: "/game-thumbnails/scoutcg.svg",
    thumbnailFit: "contain",
    route: "/scoutcg",
  },
];

// Ensure no duplicate IDs at module load time (dev guard)
if (import.meta.env.DEV) {
  const ids = GAMES.map((g) => g.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) {
    console.error("[games.ts] Duplicate game IDs detected:", dupes);
  }
}
