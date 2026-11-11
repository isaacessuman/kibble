import type { Pet } from "../pets";

/* The rooms you can walk into in Kibble Town besides the arena: the Cup, the shelter, the market and Kibble
   Odds. Each is the same room inside (lib/world/engine.ts builds it) dressed for its place, with the pets the
   chain puts there standing in it (GET /api/town/room). Nothing stands in a room that isn't really there. */

export type RoomPlace = "trophy" | "shelter" | "market" | "exchange";
export const ROOM_PLACES: RoomPlace[] = ["trophy", "shelter", "market", "exchange"];
export const isRoomPlace = (id: string): id is RoomPlace => (ROOM_PLACES as string[]).includes(id);

/** One pet in a room: what floats over it, and what its card says and opens. */
export type RoomSpot = { pet: Pet; badge: string; title: string; sub: string; href: string; cta: string };

/** How a room looks and reads: its name on the back wall, its colours, what the card says, where its page is. */
export type RoomLook = { title: string; icon: string; blurb: string; empty: string; page: { href: string; label: string }; wall: number; floor: number; trim: number; props: "podium" | "beds" | "stalls" | "board" };
export const ROOMS: Record<RoomPlace, RoomLook> = {
  trophy: { title: "THE CUP", icon: "🏆", blurb: "This week's champion and the season's leaders, on the podium.", empty: "No cup played yet this season.", page: { href: "/tournament", label: "See the bracket" }, wall: 0xf4e6c4, floor: 0x8a5a3a, trim: 0xd9a520, props: "podium" },
  shelter: { title: "THE SHELTER", icon: "🏠", blurb: "Pets asleep and alone for two weeks wait here to be fed and taken home. So do the ones going quiet on the lawn.", empty: "Nobody's waiting here: every pet has someone.", page: { href: "/shelter", label: "Visit the shelter" }, wall: 0xf6e3e8, floor: 0xa87a5a, trim: 0xd8567f, props: "beds" },
  market: { title: "THE MARKET", icon: "🧺", blurb: "Pets for sale, cheapest first, then the best rated of the rest: any pet takes an offer.", empty: "No pets at the stalls right now.", page: { href: "/market", label: "Browse the market" }, wall: 0xf2ead8, floor: 0x9a6b44, trim: 0x2f7f70, props: "stalls" },
  exchange: { title: "KIBBLE ODDS", icon: "📈", blurb: "The pets of the open markets, with the odds the market gives them now.", empty: "No markets are open right now.", page: { href: "/odds", label: "Open Kibble Odds" }, wall: 0xe4eef2, floor: 0x5a6a7a, trim: 0x2a6f97, props: "board" },
};

export type RoomBill = RoomLook & { place: RoomPlace; spots: RoomSpot[]; at: number };

/** Where the pets stand: a shallow arc across the room, facing the door you came in by. `n` up to 7. */
export function roomSpots(n: number, width = 18, depth = 3.2): Array<{ x: number; z: number }> {
  if (n <= 0) return [];
  if (n === 1) return [{ x: 0, z: -depth }];
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1) - 0.5, x = t * Math.min(width, 3.1 * (n - 1));
    return { x, z: -depth + (t * t) * 3.2 };
  });
}
