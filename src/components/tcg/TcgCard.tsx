import { useEffect, useState } from "react";
import { Battery, BatteryFull, ImageOff } from "lucide-react";
import { CURRENT_YEAR, getTeamLogo } from "@/lib/blueAlliance";
import { isSecretRare, setCodeFor, TCG_RARITY_LABEL, type TcgCard as Card, type TcgRarity } from "@/lib/tcg";

/**
 * The team's FIRST logo from The Blue Alliance, for a card with no photo (none in the pit or on
 * TBA, or one that won't load); null until loaded, or if they have none.
 */
function useTeamLogoFallback(teamNumber: number, needed: boolean): string | null {
  const [loaded, setLoaded] = useState<{ team: number; logo: string | null } | null>(null);
  useEffect(() => {
    if (!needed) return;
    let cancelled = false;
    getTeamLogo(teamNumber, CURRENT_YEAR).then((logo) => {
      if (!cancelled) setLoaded({ team: teamNumber, logo });
    });
    return () => {
      cancelled = true;
    };
  }, [teamNumber, needed]);
  return needed && loaded?.team === teamNumber ? loaded.logo : null;
}

/** Each rarity's symbol (bottom left, as on a Pokémon card) and the card's colors. */
const RARITY_STYLE: Record<TcgRarity, { symbol: string; symbolClass: string; panel: string; frame: string }> = {
  common: { symbol: "●", symbolClass: "text-neutral-800", panel: "from-stone-100 via-stone-200 to-stone-300", frame: "border-stone-400" },
  uncommon: { symbol: "◆", symbolClass: "text-neutral-800", panel: "from-emerald-50 via-emerald-100 to-emerald-200", frame: "border-emerald-500" },
  rare: { symbol: "★", symbolClass: "text-neutral-800", panel: "from-sky-50 via-sky-100 to-sky-200", frame: "border-sky-500" },
  double_rare: { symbol: "★★", symbolClass: "text-neutral-900", panel: "from-violet-50 via-violet-100 to-fuchsia-200", frame: "border-violet-500" },
  ultra_rare: { symbol: "★★", symbolClass: "tcg-silver-text", panel: "from-amber-50 via-yellow-100 to-amber-300", frame: "border-amber-500" },
  secret_rare: { symbol: "✦", symbolClass: "text-red-600", panel: "from-red-50 via-rose-100 to-red-300", frame: "border-red-600" },
};

const HOLO: TcgRarity[] = ["double_rare", "ultra_rare", "secret_rare"];

interface TcgCardProps {
  card: Card;
  /** Cards in the set, for "12/34". */
  setSize: number;
  /** Short set name shown with the card number, e.g. "MTTD 26". */
  setCode: string;
  /** Card width in px; everything inside scales with it. */
  width?: number;
  className?: string;
  /** In a match: the ability is switched on this round (highlighted green). */
  abilityOn?: boolean;
  /** In a match: tapping the ability switches it on or off. */
  onAbilityClick?: () => void;
  /** The ability can't be switched on right now (it's shown but can't be tapped). */
  abilityDisabled?: boolean;
  /** In a match: what the ability costs this round, when tools on the robot (Hex Keys) lower it. */
  batteryCost?: number;
}

/**
 * A team's (or team member's, or tool's) trading card, laid out like a Pokémon card: name and scoring power across the top,
 * a framed photo, the card's ability, and rarity and set number along the bottom.
 */
export function TcgCard({ card, setSize, setCode, width = 220, className = "", abilityOn, onAbilityClick, abilityDisabled, batteryCost }: TcgCardProps) {
  const style = RARITY_STYLE[card.rarity];
  const holo = HOLO.includes(card.rarity);
  const member = card.card_kind === "member";
  // Mentor cards are member cards under another name
  const memberLabel = card.is_mentor ? "Mentor" : "Member";
  const tool = card.card_kind === "tool";
  const robot = !member && !tool;
  const [imageFailed, setImageFailed] = useState(false);
  // A logo stored with the card shows at once; otherwise one is looked up only when there's no
  // photo (or it won't load)
  const storedLogo = card.image_kind === "logo" ? card.image_url : null;
  const photo = storedLogo ? null : card.image_url;
  // A member card or tool with no photo stays blank rather than showing a team's logo
  const fetchedLogo = useTeamLogoFallback(card.team_number, robot && !storedLogo && (!photo || imageFailed));
  const logo = storedLogo ?? fetchedLogo;

  // Batteries the ability needs: printed, or this round's when tools take some off (shown faded)
  const printedCost = card.battery_cost ?? 0;
  const cost = batteryCost == null ? printedCost : Math.min(batteryCost, printedCost);
  const costOff = printedCost - cost;
  const costLabel = costOff
    ? `Needs ${cost} ${cost === 1 ? "battery" : "batteries"} this round (${costOff} off from items)`
    : `Needs ${cost} ${cost === 1 ? "battery" : "batteries"}`;

  // The ability's name and battery icons, and its text
  const abilityBody = (
    <>
      <div className="flex items-start justify-between gap-[0.3em]">
        <p className="text-[0.62em] font-extrabold leading-tight">
          <span className="mr-[0.3em] rounded-[0.2em] bg-red-700 px-[0.3em] py-[0.05em] text-[0.8em] uppercase tracking-wide text-white">Ability</span>
          {card.ability_name}
        </p>
        {/* Batteries it needs, one icon each; a free ability shows one empty battery */}
        {card.battery_cost === 0 && (
          <span className="flex shrink-0 items-center pt-[0.05em] text-neutral-900" title="Free: needs no batteries" aria-label="Needs no batteries">
            <Battery style={{ width: "0.75em", height: "0.75em" }} strokeWidth={2.5} aria-hidden />
          </span>
        )}
        {!!card.battery_cost && (
          <span className="flex shrink-0 items-center gap-[0.05em] pt-[0.05em] text-emerald-700" title={costLabel} aria-label={costLabel}>
            {Array.from({ length: cost }, (_, i) => (
              <BatteryFull key={i} style={{ width: "0.75em", height: "0.75em" }} strokeWidth={2.5} aria-hidden />
            ))}
            {Array.from({ length: costOff }, (_, i) => (
              <Battery key={`off-${i}`} className="text-neutral-500 opacity-40" style={{ width: "0.75em", height: "0.75em" }} strokeWidth={2.5} aria-hidden />
            ))}
          </span>
        )}
      </div>
      {card.ability_text && <p className="text-[0.5em] leading-snug text-neutral-700">{card.ability_text}</p>}
    </>
  );
  // Green while it's switched on in a match
  const abilityLook = `flex flex-col gap-[0.15em] rounded-[0.35em] p-[0.25em] text-left transition-colors ${
    abilityOn ? "bg-emerald-400/80 ring-[0.12em] ring-emerald-600" : ""
  }`;

  return (
    <div
      className={`relative select-none rounded-[0.9em] p-[0.55em] shadow-lg ${
        card.rarity === "secret_rare"
          ? "tcg-secret-border"
          : card.rarity === "ultra_rare"
          ? "tcg-gold-border"
          : card.rarity === "double_rare"
            ? "tcg-silver-border"
            : "bg-gradient-to-br from-yellow-300 via-yellow-400 to-amber-400"
      } ${className}`}
      // Standard card proportions (63 × 88 mm); 1em = a twentieth of the width
      style={{ width, aspectRatio: "63 / 88", fontSize: width / 20 }}
      aria-label={`${card.team_name}, ${tool ? "item" : `${member ? `${memberLabel.toLowerCase()} of ` : ""}team ${card.team_number}`}, ${TCG_RARITY_LABEL[card.rarity]}${
        robot && card.scoring_power != null ? `, scoring power ${card.scoring_power}` : ""
      }`}
    >
      <div className={`relative flex h-full flex-col overflow-hidden rounded-[0.45em] bg-gradient-to-b ${style.panel} px-[0.55em] pt-[0.35em] pb-[0.3em] text-neutral-900`}>
        {/* Top: stage, name, and the robot's scoring power where a Pokémon's HP goes */}
        <div className="flex items-center justify-between gap-[0.3em]">
          {/* The "TEAM" (or "MEMBER"/"MENTOR", or "ITEM": a tool card) stage label left of the name, centered on it */}
          <div className="flex min-w-0 items-center gap-[0.3em]">
            <span className="shrink-0 text-[0.5em] font-bold uppercase leading-none tracking-wide text-neutral-600">{member ? memberLabel : tool ? "Item" : "Team"}</span>
            <span className="truncate text-[0.95em] font-extrabold leading-tight">{card.team_name}</span>
          </div>
          {robot && card.scoring_power != null && (
            <span className="shrink-0 whitespace-nowrap font-extrabold leading-tight" title="Scoring power">
              <span className="mr-[0.15em] text-[0.5em] font-bold uppercase tracking-wide text-neutral-600">SP</span>
              <span className="text-[1.05em]">{card.scoring_power}</span>
            </span>
          )}
        </div>

        {/* The photo, in a beveled frame */}
        <div className={`relative mt-[0.25em] overflow-hidden rounded-[0.15em] border-[0.22em] ${style.frame} bg-neutral-800 shadow-inner`} style={{ aspectRatio: "4 / 3" }}>
          {photo && !imageFailed ? (
            <img
              src={photo}
              alt=""
              className="h-full w-full object-cover"
              loading="lazy"
              draggable={false}
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
            />
          ) : logo ? (
            // No photo: the team's logo, scaled up with crisp pixels on a light panel
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-white to-neutral-200">
              <img src={logo} alt="" className="h-[70%] object-contain" style={{ imageRendering: "pixelated" }} draggable={false} />
            </div>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-[0.2em] bg-gradient-to-br from-neutral-600 to-neutral-800 text-neutral-300">
              <ImageOff style={{ width: "1.6em", height: "1.6em" }} />
              <span className="text-[0.55em] font-semibold uppercase tracking-wide">No photo</span>
            </div>
          )}
          {holo && <div className="tcg-holo pointer-events-none absolute inset-0" aria-hidden />}
        </div>

        {/* The strip under the photo (a Pokémon's species line) */}
        <div className="mx-[0.4em] -mt-[0.05em] rounded-b-[0.3em] bg-gradient-to-r from-amber-200 via-yellow-100 to-amber-200 px-[0.4em] py-[0.08em] text-center text-[0.5em] font-semibold italic text-neutral-700 shadow-sm">
          <span className="block truncate">
            {/* An item's strip is its short description, kept in `location` (or blank: a space keeps
                it the same height) */}
            {tool
              ? card.location || "\u00a0"
              : member
              ? `${card.is_mentor ? "Mentor for" : "Member of"} ${card.location ? `${card.location} · ` : ""}Team ${card.team_number}`
              : card.location
                ? `Team ${card.team_number} · ${card.location}`
                : `Team ${card.team_number}`}
          </span>
        </div>

        {/* The ability (where a Pokémon's moves go) */}
        {/* Always left-aligned, even inside a centered button or row */}
        <div className="flex min-h-0 flex-1 flex-col justify-center gap-[0.15em] overflow-hidden px-[0.2em] py-[0.3em] text-left">
          {card.ability_name &&
            (onAbilityClick ? (
              // In a match: tap the ability to switch it on or off
              <button
                type="button"
                aria-pressed={!!abilityOn}
                disabled={abilityDisabled && !abilityOn}
                onClick={onAbilityClick}
                className={`${abilityLook} ${abilityOn ? "" : "ring-[0.1em] ring-neutral-500/60 enabled:hover:bg-emerald-200/70"} disabled:opacity-60`}
              >
                {abilityBody}
              </button>
            ) : (
              <div className={abilityLook}>{abilityBody}</div>
            ))}
        </div>
        <div className="h-px bg-neutral-400/60" />

        {/* Bottom: rarity on the left, set and number on the right */}
        <div className="mt-[0.2em] flex items-center justify-between gap-[0.3em] text-[0.5em] font-bold">
          <span className="flex min-w-0 items-center gap-[0.35em]">
            <span className={`text-[1.25em] leading-none ${style.symbolClass}`}>{style.symbol}</span>
            <span className="truncate uppercase tracking-wide text-neutral-700">{TCG_RARITY_LABEL[card.rarity]}</span>
          </span>
          <span className="shrink-0 tabular-nums text-neutral-700">
            {/* A secret rare is from its own set, whatever pack it came out of, and doesn't give away how many there are */}
            {isSecretRare(card)
              ? `${setCodeFor(card.pack_id)} · ${String(card.number).padStart(3, "0")}`
              : `${setCode} · ${String(card.number).padStart(3, "0")}/${String(setSize).padStart(3, "0")}`}
          </span>
        </div>
      </div>
    </div>
  );
}

/** A card face down. */
export function TcgCardBack({ width = 220, className = "", label }: { width?: number; className?: string; label?: string }) {
  return (
    <div
      className={`relative select-none rounded-[0.9em] bg-gradient-to-br from-yellow-300 via-yellow-400 to-amber-400 p-[0.55em] shadow-lg ${className}`}
      style={{ width, aspectRatio: "63 / 88", fontSize: width / 20 }}
    >
      <div className="tcg-back flex h-full flex-col items-center justify-center gap-[0.3em] rounded-[0.45em] text-white">
        <div className="flex h-[3.4em] w-[3.4em] items-center justify-center rounded-full border-[0.25em] border-white/90 bg-black/30 text-[1em] font-black">
          5026
        </div>
        <span className="text-[0.65em] font-bold tracking-[0.15em] text-white/90">ScouTCG</span>
        {label && <span className="mt-[0.3em] text-[0.8em] font-bold tabular-nums text-white/80">{label}</span>}
      </div>
    </div>
  );
}
