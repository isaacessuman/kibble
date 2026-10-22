import { Nav } from "@/components/kibble";
import { PETS, getLeaderboard, near } from "@/lib/near";
import { fromView } from "@/lib/live";
import { activity, balances, configs, headroom } from "@/lib/admin";
import { AdminClient } from "./admin-client";
import "./admin.css";

export const dynamic = "force-dynamic";

/** The owner's room: what the operator can see and change, and what they cannot. */
export default async function Admin() {
  const [bal, cfg, views, room] = await Promise.all([balances(), configs(), getLeaderboard("oldest", 50).catch(() => []), headroom()]);
  const pets = views.map((v) => fromView(v));
  const owners = await Promise.all(views.map((v) => (near().view(PETS, "nft_token", { token_id: v.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")));
  const acts = await activity(views, 12);
  return (
    <>
      <Nav active="Admin" />
      <AdminClient balances={bal} cfg={cfg} pets={pets.map((p, i) => ({ ...p, owner: owners[i] }))} views={views.map((v) => ({ id: v.id, thoughts: v.thoughts, last_active_at: v.last_active_at, daily_spent: v.daily_spent }))} activity={acts} headroom={room} sponsoredCap={Number(process.env.MAX_SPONSORED_ADOPTIONS ?? 40)} readAt={Date.now()} />
    </>
  );
}
