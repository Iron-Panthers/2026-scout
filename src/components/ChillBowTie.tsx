/**
 * A black bow tie hung across the bottom edge of a button, like the Chill Out penguin's. Only
 * shown while the Chill Out theme is on (.chill-bowtie in index.css); put it inside a `relative`
 * box around the button.
 */
export function ChillBowTie() {
  return (
    <svg
      viewBox="0 0 48 24"
      className="chill-bowtie pointer-events-none absolute -bottom-3 left-1/2 z-10 h-6 w-12 -translate-x-1/2 drop-shadow"
      aria-hidden
    >
      <g fill="#000" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M24 12 L5 2.5 Q1.5 12 5 21.5 Z" />
        <path d="M24 12 L43 2.5 Q46.5 12 43 21.5 Z" />
        <rect x="19.5" y="7.5" width="9" height="9" rx="2.5" />
      </g>
    </svg>
  );
}

/**
 * Lets a scrolling row of cards show their top hat in the space already around it (it would
 * otherwise cut it off), without moving anything (.chill-hat-row in index.css: Chill Out only).
 */
export const CHILL_HAT_ROOM = "chill-hat-row";

/**
 * A black top hat with a cyan band, tipped like the Chill Out penguin's, sitting on the top left
 * corner of a card: its brim lies along the card's top edge, over the corner, so none of the
 * card shows above it. It stays within the 16px above and beside the row (the gap under its heading). Only shown while the Chill Out theme is on (.chill-tophat in index.css); put
 * it inside a `relative` card, in a row with room around it (CHILL_HAT_ROOM).
 */
export function ChillTopHat() {
  return (
    <svg
      viewBox="0 0 40 36"
      className="chill-tophat pointer-events-none absolute -left-[12px] -top-[18px] z-10 h-10 w-11 -rotate-[12deg] drop-shadow-md"
      aria-hidden
    >
      <g stroke="#fff" strokeWidth="1.2" strokeLinejoin="round">
        <path d="M9 3.5 Q20 1.5 31 3.5 L30 26 L10 26 Z" fill="#000" />
        <path d="M9.6 18 L30.4 18 L30.1 24 L9.9 24 Z" fill="#00bcd4" />
        <rect x="2" y="25" width="36" height="5.5" rx="2.75" fill="#000" />
      </g>
    </svg>
  );
}
