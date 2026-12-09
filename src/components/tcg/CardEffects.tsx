import type { CSSProperties, ReactNode } from "react";
import type { TcgCardEffect } from "@/lib/tcg";

/** A repeatable pseudo-random number in [0, 1) for particle `i` (so particles land the same every render). */
function seeded(i: number, salt: number): number {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Sparkle: stars bursting out from behind the card in every direction
const SPARKLE_STARS = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2 + seeded(i, 1) * 0.4;
  const reach = 0.95 + seeded(i, 2) * 0.6;
  return {
    // Where it flies to, as a fraction of the card's width / height from its center
    x: Math.cos(angle) * reach * 0.62,
    y: Math.sin(angle) * reach * 0.6,
    size: 1.3 + seeded(i, 3) * 1.5,
    delay: seeded(i, 4) * 0.25,
    color: ["#fde047", "#ffffff", "#fbbf24", "#fef9c3"][i % 4],
  };
});

// Glimmer: glitter specks twinkling all over the card's face
const GLITTER = Array.from({ length: 44 }, (_, i) => ({
  // A little past the edges too, so it spills off the card
  left: -4 + seeded(i, 5) * 108,
  top: -3 + seeded(i, 6) * 106,
  size: 0.45 + seeded(i, 7) * 0.75,
  delay: seeded(i, 8) * 1.1,
  color: ["#ffffff", "#e0f2fe", "#fef3c7", "#fce7f3", "#ede9fe"][i % 5],
}));

// Slam: dust kicked out sideways along the bottom edge when it lands
const DUST = Array.from({ length: 10 }, (_, i) => ({
  left: 8 + (i / 9) * 84,
  dx: (i < 5 ? -1 : 1) * (1.2 + seeded(i, 9) * 1.6),
  size: 0.5 + seeded(i, 10) * 0.7,
}));

/** When the slam's card hits the table; the other effects start then, when they play with it. */
const SLAM_IMPACT = 0.33;

/**
 * A card playing its effects (any of Sparkle, Glimmer and Slam, together). They play once each
 * time `playKey` changes (from 1 up; 0 plays nothing). `width` is the card's width in px, which
 * sizes the particles.
 */
export function CardEffects({
  effects,
  playKey,
  width,
  children,
}: {
  effects: readonly TcgCardEffect[];
  playKey: number;
  width: number;
  children: ReactNode;
}) {
  const playing = playKey > 0;
  const sparkle = playing && effects.includes("sparkle");
  const glimmer = playing && effects.includes("glimmer");
  const slam = playing && effects.includes("slam");
  const start = slam ? SLAM_IMPACT : 0;
  // 1em: a twentieth of the card's width, as on the card itself
  const height = (width * 88) / 63;

  return (
    <div key={playKey} className={`relative inline-block ${slam ? "tcg-fx-shake" : ""}`} style={{ fontSize: width / 20, ["--fx-start" as string]: `${start}s` } as CSSProperties}>
      {slam && (
        <>
          {/* The shockwave, and dust, as it lands */}
          <div className="tcg-fx-shockwave pointer-events-none absolute inset-0 rounded-[0.9em]" aria-hidden />
          {DUST.map((puff, i) => (
            <span
              key={i}
              className="tcg-fx-dust pointer-events-none absolute rounded-full"
              aria-hidden
              style={{ left: `${puff.left}%`, bottom: "-0.3em", width: `${puff.size}em`, height: `${puff.size}em`, ["--dx" as string]: `${puff.dx}em` } as CSSProperties}
            />
          ))}
        </>
      )}
      {sparkle &&
        SPARKLE_STARS.map((star, i) => (
          <span
            key={i}
            className="tcg-fx-star pointer-events-none absolute left-1/2 top-1/2"
            aria-hidden
            style={
              {
                width: `${star.size}em`,
                height: `${star.size}em`,
                background: star.color,
                filter: `drop-shadow(0 0 0.3em ${star.color})`,
                ["--x" as string]: `${star.x * width}px`,
                ["--y" as string]: `${star.y * height}px`,
                animationDelay: `calc(var(--fx-start) + ${star.delay}s)`,
              } as CSSProperties
            }
          />
        ))}
      <div className={slam ? "tcg-fx-slam" : undefined}>{children}</div>
      {glimmer && (
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {/* The shine stays on the card; the glitter can spill past it */}
          <div className="absolute inset-0 overflow-hidden rounded-[0.9em]">
            <div className="tcg-fx-sweep absolute inset-0" />
          </div>
          {GLITTER.map((speck, i) => (
            <span
              key={i}
              className="tcg-fx-glitter absolute"
              style={{
                left: `${speck.left}%`,
                top: `${speck.top}%`,
                width: `${speck.size}em`,
                height: `${speck.size}em`,
                background: speck.color,
                boxShadow: `0 0 0.6em 0.15em ${speck.color}`,
                animationDelay: `calc(var(--fx-start) + ${speck.delay}s)`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
