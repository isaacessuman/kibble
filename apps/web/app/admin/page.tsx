import { Nav } from "@/components/kibble";
import { PETS, getLeaderboard, near } from "@/lib/near";
import { fromView } from "@/lib/live";
import { activity, arenaState, balances, clock, configs, contracts, headroom, keys, oddsState, savingsBook } from "@/lib/admin";
import { markets } from "@/lib/odds";
import { subscriptions } from "@/lib/telegram";
import { AdminClient } from "./admin-client";
import "./admin.css";

export const dynamic = "force-dynamic";

/** The owner's room, as a control room (option A, Isaac 24 Oct): everything the operator can see and
    change across the three contracts, the service accounts and the town clock. All of it is read from
    the chain or the diary; every change is a transaction the admin signs. */
export default async function Admin() {
  const [bal, cfg, views, room, cs, ks, arena, savings, odds, clk, mk, chats] = await Promise.all([
    balances(), configs(), getLeaderboard("oldest", 50).catch(() => []), headroom(), contracts(), keys(), arenaState(), savingsBook(), oddsState(), clock(),
    markets(false).catch(() => []), subscriptions().then((s) => s.length).catch(() => 0),
  ]);
  const pets = views.map((v) => fromView(v));
  const owners = await Promise.all(views.map((v) => (near().view(PETS, "nft_token", { token_id: v.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")));
  const acts = await activity(views, 14);
  const live = mk.filter((m) => m.status === "open");
  return (
    <>
      <Nav active="Admin" />
      <AdminClient
        balances={bal} cfg={cfg} headroom={room} contracts={cs} keys={ks} arena={arena} savings={savings} odds={odds} clock={clk} markets={live} telegramChats={chats}
        pets={pets.map((p, i) => ({ ...p, owner: owners[i] }))}
        views={views.map((v) => ({ id: v.id, thoughts: v.thoughts, last_active_at: v.last_active_at, daily_spent: v.daily_spent }))}
        activity={acts} sponsoredCap={Number(process.env.MAX_SPONSORED_ADOPTIONS ?? 40)} readAt={Date.now()}
      />
    </>
  );
}
