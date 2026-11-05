import "server-only";
import { listings as arenaListings, type Listing as ArenaListing } from "./arena";
import { getPetsPage, getTotalPets, near, PETS, type PetView } from "./near";
import { eloTable, unrated } from "./elo";

/* The Kibble market (contracts/market, market.kibble.near): listings, offers on any pet, stat offers, and
   book value (the NEAR inside a pet: bowl + savings). Read-only here; every write is signed by the user's
   wallet. Until the market contract is deployed, `marketLive()` is false and only the arena's older
   fixed-price listings show. */

export const MARKET = process.env.MARKET_CONTRACT ?? "market.kibble.near";

export type MarketListing = { pet_id: string; seller: string; price: string; approval_id: number; listed_at: string; venue: "market" | "arena" };
export type Criteria = { species?: string | null; min_level?: number | null; min_wins?: number | null; min_age_days?: number | null; rare_trait?: boolean | null };
export type Offer = { id: string; buyer: string; amount: string; deposit: string; target: { Pet: string } | { Match: Criteria }; min_book: string; created_at: string; expires_at: string };
export type MarketStats = { listings: number; offers: number; stat_offers: number; sales: number; volume: string; fees: string; escrow: string; config: { premium_fee_bps: number; min_fee_bps: number; bowl_bps: number; min_price: string; stat_offer_fee: string; max_days: number } };

/** Book value of a pet: its bowl plus its savings jar, in yocto. */
export const bookOf = (v: Pick<PetView, "balance"> & { savings?: string }): bigint => BigInt(v.balance ?? "0") + BigInt(v.savings ?? "0");

const view = <T>(method: string, args: Record<string, unknown> = {}) => near().view(MARKET, method, args) as Promise<T>;

/** The market contract's numbers, or null while it isn't deployed. */
export const marketStats = () => view<MarketStats>("stats").catch(() => view<MarketStats>("stats")).catch(() => null); // once more: one RPC blip shouldn't blank the directory for its cache life
export const marketLive = async () => (await marketStats()) !== null;

export async function allListings(): Promise<MarketListing[]> {
  const [m, a] = await Promise.all([
    view<Array<Omit<MarketListing, "venue">>>("listings", { limit: 200 }).catch(() => []),
    arenaListings().catch(() => [] as ArenaListing[]),
  ]);
  const seen = new Set(m.map((l) => l.pet_id));
  return [
    ...m.map((l) => ({ ...l, venue: "market" as const })),
    // the arena's fixed-price listings keep working until they are taken down
    ...a.filter((l) => !seen.has(l.pet_id)).map((l) => ({ ...l, listed_at: String(l.listed_at), venue: "arena" as const })),
  ];
}

/** Whether an offer can still be accepted: the contract refuses one at or past `expires_at` (block time, in ns).
    (5 Nov scan: ended offers stayed on the board with a live Accept and in every count.) */
export const openOffer = (o: Pick<Offer, "expires_at">, nowMs = Date.now()): boolean => BigInt(o.expires_at) > BigInt(Math.floor(nowMs)) * 1_000_000n;

export const offersFor = (petId: string) => view<Offer[]>("offers_for", { pet_id: petId }).then((os) => os.filter((o) => openOffer(o))).catch(() => [] as Offer[]);
/** A buyer's own offers, ended ones included: an ended offer isn't sent back by itself, so its buyer still needs it to take it back. */
export const offersBy = (buyer: string) => view<Offer[]>("offers_by", { buyer }).catch(() => [] as Offer[]);
export const statOffers = () => view<Offer[]>("stat_offers", { from_index: 0, limit: 200 }).then((os) => os.filter((o) => openOffer(o))).catch(() => [] as Offer[]);

/** Whether a pet meets a stat offer's criteria (the contract checks the same on chain at acceptance). */
export function matches(c: Criteria, p: PetView): boolean {
  if (c.species && c.species.toLowerCase() !== String(p.species).toLowerCase()) return false;
  if (c.min_level != null && p.level < c.min_level) return false;
  if (c.min_wins != null && (p.duel_wins ?? 0) < c.min_wins) return false;
  if (c.min_age_days != null && (p.age_days ?? 0) < c.min_age_days) return false;
  const rare = !!p.rare_trait && String(p.rare_trait).toLowerCase() !== "none";
  if (c.rare_trait && !rare) return false;
  if (c.rare_trait === false && rare) return false; // (5 Nov scan: "no rare trait" ads matched rare pets the contract then refused)
  return true;
}

/** Every pet in the collection (paged, so it scales past the leaderboard's 50). */
export async function allPets(): Promise<PetView[]> {
  const total = await getTotalPets().catch(() => 0);
  const out: PetView[] = [];
  for (let from = 0; from < Math.max(total, 1) && from < 5000; from += 100) {
    const page = await getPetsPage(from, 100).catch(() => [] as PetView[]);
    out.push(...page);
    if (page.length < 100) break;
  }
  return out;
}

export type DirectoryPet = {
  /** the pet as the app draws it (lib/live.ts fromView) */
  view: PetView;
  id: string; name: string; species: string; level: number; wins: number; losses: number; ageDays: number; rare: string; mood: string; shown?: { wins: number; losses: number; draws: number };
  book: string; earned: string; listing: MarketListing | null; bestOffer: string | null; offers: number; matchingStatOffers: number;
  /** skill rating (lib/elo.ts): 1200 before its first counted duel; form is the last five results, oldest first */
  elo: number; eloRank: number | null; form: string; streak: string;
};

/** The directory: every pet with its book value, listing, best open offer, and how many stat offers it matches. */
export async function directory(): Promise<{ pets: DirectoryPet[]; live: boolean; stats: MarketStats | null }> {
  const [pets, ls, stats, wanted, elo] = await Promise.all([allPets(), allListings(), marketStats(), statOffers(), eloTable().catch(() => null)]);
  const byPet = new Map(ls.map((l) => [l.pet_id, l]));
  const offers = stats ? await view<Offer[]>("offers", { from_index: 0, limit: 200 }).then((os) => os.filter((o) => openOffer(o))).catch(() => [] as Offer[]) : [];
  return {
    live: stats !== null,
    stats,
    pets: pets.map((p) => {
      const mine = offers.filter((o) => "Pet" in o.target && o.target.Pet === p.id);
      const r = elo?.pets[p.id] ?? unrated(p.id);
      const best = mine.reduce<bigint | null>((m, o) => (m === null || BigInt(o.amount) > m ? BigInt(o.amount) : m), null);
      return {
        view: p, id: p.id, name: p.name, species: String(p.species), level: p.level, wins: p.duel_wins ?? 0, losses: p.duel_losses ?? 0, ageDays: p.age_days ?? 0,
        rare: String(p.rare_trait ?? "none"), mood: String(p.mood), book: bookOf(p as PetView & { savings?: string }).toString(), earned: String(p.earned ?? "0"),
        listing: byPet.get(p.id) ?? null, bestOffer: best === null ? null : best.toString(), offers: mine.length,
        matchingStatOffers: wanted.filter((o) => "Match" in o.target && matches(o.target.Match, p)).length,
        elo: r.rating, eloRank: r.rank, form: r.form, streak: r.streak,
        // the record to show: the rating's when it has seen more duels than the pets contract's counters (wanted ads still match on the contract's)
        shown: r.games > (p.duel_wins ?? 0) + (p.duel_losses ?? 0) ? { wins: r.wins, losses: r.losses, draws: r.draws } : { wins: p.duel_wins ?? 0, losses: p.duel_losses ?? 0, draws: 0 },
      };
    }),
  };
}

export const PETS_CONTRACT = PETS;
