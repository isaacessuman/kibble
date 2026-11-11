import { NextResponse } from "next/server";
import { withForms } from "@/lib/care";
import { fromView, livePets } from "@/lib/live";
import { directory } from "@/lib/market";
import { PETS, getPetView, near, type PetView } from "@/lib/near";
import { markets } from "@/lib/odds";
import { GHOST_DAYS, isGhost, type Pet } from "@/lib/pets";
import { swr } from "@/lib/swr";
import { tournamentView } from "@/lib/tournament-page";
import { ROOMS, isRoomPlace, type RoomBill, type RoomPlace, type RoomSpot } from "@/lib/world/rooms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* GET /api/town/room?place=trophy|shelter|market|exchange → who stands inside that place in Kibble Town, read
   from the chain: the Cup's champions, the pets asleep in the shelter, the pets for sale, and the pets of the
   open Kibble Odds markets with their odds. Each comes with the line its card shows and the page it opens.
   Cached twenty seconds a place; a failed read says so rather than showing an empty room. */

const near0 = (y: string) => Number(BigInt(y) / 10n ** 21n) / 1000;
const price = (y: string) => { const n = near0(y); return `${n >= 10 ? n.toFixed(0) : n.toFixed(n >= 1 ? 1 : 2)} NEAR`; };
const pct = (ppm: number) => `${Math.round(ppm / 10_000)}%`;
const ms = (ns: string) => Number(BigInt(ns) / 1_000_000n);
const looks = async (views: PetView[]): Promise<Pet[]> => withForms(views.map((v) => fromView(v)));

async function cup(): Promise<RoomSpot[]> {
  const t = await tournamentView();
  const order: Array<{ id: string; badge: string; sub: string }> = [];
  const add = (id: string | null | undefined, badge: string, sub: string) => { if (id && !order.some((o) => o.id === id)) order.push({ id, badge, sub }); };
  // the newest champion first, then every other week's, then the season's leaders on points, then this week's field
  add(t.champion, "🏆 Champion", `Won the ${t.week} cup`);
  add(t.finalist, "🥈 Finalist", `Reached the ${t.week} final`);
  for (const c of [...t.champions].sort((x, y) => (x.week < y.week ? 1 : -1))) add(c.id, "🏆 Champion", `Won the ${c.week} cup`);
  for (const r of t.season?.rows ?? []) if (r.points > 0) add(r.id, `${r.points} pts`, `${t.season!.name}: ${r.won} won of ${r.played}`);
  for (const id of t.seats) add(id, t.phase === "upcoming" ? "Entered" : "Played", `${t.phase === "upcoming" ? "Entered in" : "Played"} the ${t.week} cup`);
  const top = order.slice(0, 7);
  const views = (await Promise.all(top.map((o) => getPetView(o.id).catch(() => null))));
  const pets = await looks(views.filter((v): v is PetView => !!v));
  return top.map((o) => ({ o, p: pets.find((x) => x.id === o.id) })).filter((x) => x.p).map(({ o, p }) => ({
    pet: p!, badge: o.badge, title: p!.name, sub: `${o.sub} · level ${p!.level}`, href: `/pet/${o.id}`, cta: "See its record",
  }));
}

async function shelter(): Promise<RoomSpot[]> {
  const views = (await near().view(PETS, "shelter", { limit: 7 })) as PetView[];
  const inside = (await looks(views)).map((p) => ({ pet: p, badge: "💤 In the shelter", title: p.name, sub: `Level ${p.level}${p.quietDays ? ` · alone ${p.quietDays} days` : ""}. Feed it to take it home.`, href: "/shelter", cta: "Take it home" }));
  // with room to spare, the pets going quiet out on the lawn: asleep a week or more with an empty bowl, a feed away from waking
  const ghosts = inside.length >= 7 ? [] : (await livePets("oldest").catch(() => [])).filter((p) => isGhost(p) && !p.abandoned).slice(0, 7 - inside.length);
  return [...inside, ...ghosts.map((p) => ({ pet: p, badge: "🌙 Going quiet", title: p.name, sub: `Asleep ${p.quietDays ?? GHOST_DAYS}+ days with an empty bowl. One feed wakes it.`, href: `/pet/${p.id}`, cta: "Feed it" }))];
}

async function market(): Promise<RoomSpot[]> {
  const d = await directory();
  // the town is never without pets: an empty directory is a read that failed, and says so rather than showing bare stalls
  if (!d.pets.length) throw new Error("the directory came back empty");
  const listed = d.pets.filter((p) => p.listing).sort((a, b) => Number(BigInt(a.listing!.price) - BigInt(b.listing!.price))).slice(0, 7);
  // any pet takes an offer: with stalls to spare, the best rated of the rest stand at them too
  const rest = d.pets.filter((p) => !p.listing && p.mood !== "asleep").sort((a, b) => b.elo - a.elo).slice(0, 7 - listed.length);
  const all = [...listed, ...rest], pets = await looks(all.map((p) => p.view));
  const record = (l: (typeof all)[number]) => `${(l.shown ?? { wins: l.wins }).wins}–${(l.shown ?? { losses: l.losses }).losses}`;
  return all.map((l, i) => l.listing
    ? { pet: pets[i], badge: price(l.listing.price), title: l.name, sub: `For sale · level ${l.level} · ${record(l)} in duels`, href: `/market/${l.id}`, cta: "See the listing" }
    : { pet: pets[i], badge: `Rated ${Math.round(l.elo)}`, title: l.name, sub: `Not listed, but takes offers · level ${l.level} · ${record(l)} in duels`, href: `/market/${l.id}`, cta: "Make an offer" });
}

async function odds(): Promise<RoomSpot[]> {
  const now = Date.now();
  const all = await markets(false);
  if (!all) throw new Error("the markets couldn't be read"); // not "no markets are open": that would be a guess
  const open = all.filter((m) => m.status === "open" && !m.guardian_paused && ms(m.close_at) > now).sort((a, b) => ms(a.close_at) - ms(b.close_at));
  const want: Array<{ id: string; badge: string; sub: string; href: string }> = [];
  for (const m of open) {
    const href = m.kind.kind === "season" ? "/trade" : `/predict?m=${m.id}`;
    const closes = new Date(ms(m.close_at)).toISOString().slice(11, 16);
    if (m.kind.kind === "duel") m.outcomes.forEach((o, i) => { if (o !== "draw") want.push({ id: o, badge: pct(m.prices[i]), sub: `To win duel #${m.kind.kind === "duel" ? m.kind.duel_id : ""} · closes ${closes} UTC`, href }); });
    else if (m.kind.kind === "riddle") want.push({ id: m.kind.pet, badge: `Yes ${pct(m.prices[0])}`, sub: `To crack the riddle of ${m.kind.day}`, href });
    else { const f = m.prices.map((p, i) => ({ p, i })).filter((x) => m.outcomes[x.i] !== "draw").sort((a, b) => b.p - a.p)[0]; if (f) want.push({ id: m.outcomes[f.i], badge: pct(f.p), sub: m.kind.kind === "tournament" ? `Favourite for the ${m.kind.week} cup` : `Favourite to top season ${m.kind.season.replace(/^S/, "")}`, href }); }
  }
  const top = want.filter((w, i) => want.findIndex((x) => x.id === w.id) === i).slice(0, 7);
  const views = await Promise.all(top.map((w) => getPetView(w.id).catch(() => null)));
  const pets = await looks(views.filter((v): v is PetView => !!v));
  return top.map((w) => ({ w, p: pets.find((x) => x.id === w.id) })).filter((x) => x.p).map(({ w, p }) => ({ pet: p!, badge: w.badge, title: p!.name, sub: w.sub, href: w.href, cta: "See the market" }));
}

const READ: Record<RoomPlace, () => Promise<RoomSpot[]>> = { trophy: cup, shelter, market, exchange: odds };

export async function GET(req: Request) {
  const place = new URL(req.url).searchParams.get("place") ?? "";
  if (!isRoomPlace(place)) return NextResponse.json({ error: "Which place?" }, { status: 400 });
  try {
    const bill = await swr(`town-room-${place}`, 20_000, async (): Promise<RoomBill> => ({ place, spots: await READ[place](), at: Date.now(), ...ROOMS[place] }), 5 * 60_000); // never older than five minutes: a listing, the odds and the cup move
    return NextResponse.json(bill, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "NEAR didn't answer just now" }, { status: 503 });
  }
}
