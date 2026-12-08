import { TCG_RARITIES, type TcgCard } from "@/lib/tcg";
import mttd26Cover from "@/assets/tcg/mttd26-cover.png";

/** Packs with their own cover artwork (others use a card's photo; see packCover). */
export const PACK_ART: Record<string, string> = { mttd26: mttd26Cover };

/** Packs whose cover is a chosen card's photo, by card id (others use their rarest card's). */
const PACK_COVER_CARD: Record<string, string> = { ip26: "mttd26-m-rain-yang" };

/** A pack's cover photo: its chosen card, or else the photo of its rarest card that has one. */
export function packCover(packId: string, cards: TcgCard[]): TcgCard | undefined {
  return (
    cards.find((card) => card.id === PACK_COVER_CARD[packId] && card.image_url) ??
    [...cards].filter((card) => card.image_url).sort((a, b) => TCG_RARITIES.indexOf(b.rarity) - TCG_RARITIES.indexOf(a.rarity))[0]
  );
}
