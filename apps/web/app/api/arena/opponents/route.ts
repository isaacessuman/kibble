import { after, NextResponse } from "next/server";
import { eloStale, eloTable, refreshElo, bestOpponents, unrated } from "@/lib/elo";
import { allPets } from "@/lib/market";
import { near, PETS } from "@/lib/near";
import { swr } from "@/lib/swr";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET /api/arena/opponents?pet=ID[&n=8] → the pets best matched to ID by skill rating (lib/elo.ts), closest
   first: { pet: { id, rating, games }, opponents: [{ id, name, species, level, mood, owner, rating, games, form,
   streak, gap, fairness: "fair" | "tough" | "easy", winChance }] }. Pets of the same owner are left out (their
   duels don't count for a rating), and so are retired pets. Public. */
type Candidate = { id: string; name: string; species: string; level: number; mood: string; owner: string };

const candidates = () =>
  swr("arena:opponents", 60_000, async (): Promise<Candidate[]> => {
    const pets = (await allPets()).filter((p) => !p.abandoned);
    const owners = await Promise.all(pets.map((p) => (near().view(PETS, "nft_token", { token_id: p.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")));
    return pets.map((p, i) => ({ id: p.id, name: p.name, species: String(p.species), level: p.level, mood: String(p.mood), owner: owners[i] }));
  });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const id = q.get("pet");
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const n = Math.min(20, Math.max(1, Number(q.get("n")) || 8));
  const [all, t] = await Promise.all([candidates(), eloTable()]);
  const me = all.find((c) => c.id === id);
  if (!me) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (await eloStale()) after(() => refreshElo().catch(() => undefined));
  const mine = t.pets[me.id] ?? unrated(me.id);
  const byId = new Map(all.map((c) => [c.id, c]));
  const pool = all.filter((c) => c.id !== me.id && !(me.owner && c.owner === me.owner)).map((c) => t.pets[c.id] ?? unrated(c.id));
  const opponents = bestOpponents(mine, pool, n).map((o) => {
    const c = byId.get(o.pet)!;
    return { id: o.pet, name: c.name, species: c.species, level: c.level, mood: c.mood, owner: c.owner, rating: o.rating, games: o.games, form: o.form, streak: o.streak, gap: o.gap, fairness: o.fairness, winChance: o.winChance };
  });
  return NextResponse.json({ pet: { id: me.id, rating: mine.rating, games: mine.games }, opponents }, { headers: t.at > 0 ? { "cache-control": "public, max-age=30", "Netlify-Vary": "query=pet|n" } : { "cache-control": "no-store" } });
}
