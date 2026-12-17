import { useState } from "react";
import type { DashboardHeaderProps } from "@/types";

const DEFAULT_SUBTITLES = [
  "Do you want candy????",
  "Is the blue alliance winning?",
  "You better scout well...",
  "Lemons!!!",
  "Baller",
  "Buy a decoration today!!!",
  "6 7",
  "A reminder to bet on the next match :D",
  "Fist my bump!",
  "50 26!",
  "Are you playing Mosim right now?",
  "Don't give up!!!",
  "Vote 5026 on frcmash.com!",
  "If you've been scouting for a while, get up and stretch a bit.",
  "Tell Liam to do his damn job >:(",
  "I'm proud of you",
  "bort",
  "Go bother a random lead :D",
  "Click for virus",
  "Gurt",
  "Did you do your frcdle yet?",
  "Talk to Ethan for a secret",
  "Hey! It's me!",
];

// Subtitles that are links (opened in a new tab, so the app stays open)
const SUBTITLE_LINKS: Record<string, string> = {
  "Click for virus": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
};

export default function DashboardHeader({
  userName,
  subtitle,
  subtitles,
}: DashboardHeaderProps) {
  const [randomSubtitle] = useState(() => {
    const pool = subtitles && subtitles.length > 0 ? subtitles : DEFAULT_SUBTITLES;
    return pool[Math.floor(Math.random() * pool.length)];
  });

  const shownSubtitle = subtitle ?? randomSubtitle;

  return (
    <div>
      <h1 className="text-4xl font-bold mb-2">
        Hi, <span className="text-primary">{userName}</span>
      </h1>
      <p className="text-muted-foreground">
        {SUBTITLE_LINKS[shownSubtitle] ? (
          <a
            href={SUBTITLE_LINKS[shownSubtitle]}
            target="_blank"
            rel="noopener noreferrer"
            className="underline-offset-2 hover:underline"
          >
            {shownSubtitle}
          </a>
        ) : (
          shownSubtitle
        )}
      </p>
    </div>
  );
}
