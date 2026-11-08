import { sponsorsDue } from "@/lib/shop";
import { ordersInReview, supportRequests } from "@/lib/stars";
import { Nav } from "@/components/kibble";
import { PETS, cached, getLeaderboard, near } from "@/lib/near";
import { headers } from "next/headers";
import { after } from "next/server";
import { getDoc, putDoc, takeLease } from "@/lib/db";
import { rateLimit } from "@/lib/ratelimit";
import { fromView } from "@/lib/live";
import { activity, arenaState, balances, clock, configs, contracts, headroom, keys, oddsState, safetyState, savingsBook } from "@/lib/admin";
import { markets } from "@/lib/odds";
import { subscriptions } from "@/lib/telegram";
import { AdminClient } from "./admin-client";
import "./admin.css";

export const dynamic = "force-dynamic";

/** The owner's room, as a control room (option A, Isaac 24 Oct): everything the operator can see and
    change across the three contracts, the service accounts and the town clock. All of it is read from
    the chain or the diary; every change is a transaction the admin signs. */
const SNAPSHOT = "misc-admin-snapshot";
/** A saved read younger than this is shown at once; an older one is shown too, and refreshed after the response. */
const FRESH_MS = 15_000;

export default async function Admin({ searchParams }: { searchParams: Promise<{ fresh?: string }> }) {
  const wantFresh = Boolean((await searchParams).fresh);
  // the page is public (the books are on chain anyway) and reading them costs ~300 RPC calls: one shared
  // read every 15 s across visitors, and at most 20 loads per address per 10 minutes (round-4 audit)
  const h = await headers();
  const ip = h.get("x-nf-client-connection-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  try {
    await rateLimit("admin-page", ip, 20, 10 * 60 * 1000);
  } catch {
    return (<><Nav active="Admin" /><main className="wrap section"><p className="body">Too many loads of the control room from here. Try again in a few minutes.</p></main></>);
  }
  const load = async () => {
    const [bal, cfg, views, room, cs, ks, arena, savings, odds, clk, mk, chats] = await Promise.all([
      balances(), configs(), getLeaderboard("oldest", 50).catch(() => []), headroom(), contracts(), keys(), arenaState(), savingsBook(), oddsState(), clock(),
      markets(false).catch(() => []), subscriptions().then((s) => s.length).catch(() => 0),
    ]);
    const pets = views.map((v) => fromView(v));
    const owners = await Promise.all(views.map((v) => (near().view(PETS, "nft_token", { token_id: v.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")));
    // each pet's Odds hold on chain (ms), so the room can release the holds no open market needs
    const holdEnds = await Promise.all(views.map((v) => (near().view(PETS, "market_hold_of", { pet_id: v.id }) as Promise<string | null>).then((t) => (t ? Number(BigInt(t) / 1_000_000n) : null)).catch(() => null)));
    const acts = await activity(views, 14);
    const due = await sponsorsDue().catch(() => []);
    // counts only: the buyers' messages go to the team's Telegram chat, never into this public page
    const help = (await supportRequests().catch(() => [])).length;
    const review = await ordersInReview().catch(() => 0);
    const live = mk.filter((m) => m.status === "open");
    const safety = await safetyState(live.map((m) => Number(m.id)));
    return { bal, cfg, views, room, cs, ks, arena, savings, odds, clk, pets, owners, holdEnds, acts, due, help, review, live, safety, chats };
  };
  type Data = Awaited<ReturnType<typeof load>>;
  // reading the books takes ~300 RPC calls (often 20 s+, near Netlify's function limit), so the room opens on
  // the last saved read and refreshes it after the response; an action or Refresh asks for a fresh read
  const readLive = () => cached("admin:page", FRESH_MS, async () => {
    const v = await load();
    const at = Date.now();
    let plain: unknown = null;
    try { plain = JSON.parse(JSON.stringify(v)); } catch { /* not plain JSON: show it live, keep no snapshot */ }
    if (plain) await putDoc(SNAPSHOT, "misc", { at, d: plain }).catch(() => undefined);
    return { at, v };
  });
  let read: { at: number; v: Data };
  const kept = await getDoc<{ at: number; d: Data }>(SNAPSHOT).catch(() => null);
  // ?fresh forces a live read at most once per 15 s across every visitor (8 Nov scan: each load cost ~300 RPC calls
  // on the endpoint the duels use); a younger read, or one another load is taking, is shown instead
  const forced = wantFresh && (!kept || (Date.now() - kept.at >= FRESH_MS && (await takeLease("misc-admin-fresh", FRESH_MS).catch(() => false))));
  const saved = forced ? null : kept;
  if (saved) {
    read = { at: saved.at, v: saved.d };
    if (Date.now() - saved.at > FRESH_MS) after(() => readLive().then(() => undefined).catch(() => undefined));
  } else {
    read = await readLive();
  }
  const d = read.v;
  const { bal, cfg, views, room, cs, ks, arena, savings, odds, clk, pets, owners, holdEnds, acts, due, help, review, live, safety, chats } = d;
  return (
    <>
      <Nav active="Admin" />
      <AdminClient
        balances={bal} cfg={cfg} headroom={room} contracts={cs} keys={ks} arena={arena} savings={savings} odds={odds} clock={clk} markets={live} telegramChats={chats}
        pets={pets.map((p, i) => ({ ...p, owner: owners[i] }))}
        views={views.map((v) => ({ id: v.id, thoughts: v.thoughts, last_active_at: v.last_active_at, daily_spent: v.daily_spent }))}
        holds={Object.fromEntries(views.map((v, i) => [v.id, holdEnds[i]]))}
        sponsorsDue={due}
        starsHelp={{ requests: help, review }}
        safety={safety}
        activity={acts} sponsoredCap={Number(process.env.MAX_SPONSORED_ADOPTIONS ?? 40)} readAt={read.at}
      />
    </>
  );
}
