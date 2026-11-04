import "server-only";
import { entrantPets, lotteryState } from "./lottery";
import { shownItem } from "./pets";
import { cutoutFor, outfitSlug } from "./looks";
import { tinted } from "./palette";
import { swr } from "./swr";

/* What the lottery page and /api/lottery show: lotteryState with each entered pet's name and picture. */
export type LotteryPetCard = { id: string; name: string; level: number; img: string | null };
export type LotteryPublic = { live: false } | ({ live: true; pets: Record<string, LotteryPetCard> } & NonNullable<Awaited<ReturnType<typeof lotteryState>>>);

export const lotteryPublic = () => swr<LotteryPublic>("lottery:state:v1", 4_000, async () => {
  const s = await lotteryState();
  if (!s) return { live: false };
  const ids = [...new Set([...(s.current?.entrants.map(([id]) => id) ?? []), ...s.past.flatMap((p) => p.entrants.map(([id]) => id))])];
  const meta = await entrantPets(ids);
  const pets = Object.fromEntries(ids.map((id) => {
    const p = meta[id];
    return [id, p ? { id, name: p.name, level: p.level, img: tinted(cutoutFor(p.species, outfitSlug(p.looks, shownItem(p.outfit))), p.species, p.palette) } : { id, name: `Pet #${id}`, level: 0, img: null }];
  }));
  return { live: true, ...s, pets };
}, 60_000);
