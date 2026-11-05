import "server-only";
import { PETS, near } from "./near";
import { addEvent } from "./store";
import { getDoc, putDoc } from "./db";
import { jarOf } from "./savings";

/* Standing orders (Errands, 2 Nov): rules an owner signed once that the pet runs on its own, enforced by
   pets v18 (`orders_of`, `orders_page`, `run_order`). The hourly clock calls `ordersTick`; until v18 is on
   mainnet the views are missing and the step says so. The brain signs run_order with its own key
   (BRAIN_ORDERS_KEY), which can do nothing else. */

export type OrdersView = {
  owner: string; until: string; day_budget: string; per_day_runs: number; sunday_opt_out: boolean;
  jar_top_up: { when_bowl_below: string; amount: string } | null;
  sweep: { when_bowl_above: string; keep: string } | null;
  runs_today: number; spent_today: string; live: boolean; set_at?: string;
};

/** Whether the contract on mainnet has standing orders yet. */
export async function ordersAvailable(): Promise<boolean> {
  try { await near().view(PETS, "orders_paused", {}); return true; } catch { return false; }
}

export const ordersOf = async (petId: string): Promise<OrdersView | null> => (await near().view(PETS, "orders_of", { pet_id: petId }).catch(() => null)) as OrdersView | null;

/** One pass over every pet with rules: the ones whose trigger holds get one run. Returns a note for the clock. */
export async function ordersTick(now = Date.now(), budgetMs = 40_000): Promise<string> {
  if (!(await ordersAvailable())) return "orders: not on this contract yet (pets v18)";
  const key = process.env.BRAIN_ORDERS_KEY;
  if (!key) return "orders: BRAIN_ORDERS_KEY is not set";
  const { Near, InMemoryKeyStore } = await import("near-kit");
  const { signerNetwork, signerRetry } = await import("./rpc-net");
  const brain = process.env.BRAIN_ACCOUNT ?? "brain.kibble.near";
  const signer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [brain]: key }), defaultSignerId: brain });
  // every page of orders, not only the first 200 (5 Nov scan: pets from #200 up never ran)
  const page: Array<[string, OrdersView]> = [];
  // the view walks token numbers (500 a call), so pages run up to past the newest pet: supply plus a margin for retired ones
  const supply = Number((await near().view(PETS, "nft_total_supply", {}).catch(() => "0")) as string);
  for (let from = 0; from < supply + 500 && from < 20_000; from += 500) {
    page.push(...((await near().view(PETS, "orders_page", { from_index: from, limit: 500 }).catch(() => [])) as Array<[string, OrdersView]>));
  }
  let ran = 0, skipped = 0, failed = 0;
  for (const [petId, o] of page) {
    if (Date.now() - now > budgetMs) break;
    if (!o.live || o.runs_today >= o.per_day_runs) { skipped++; continue; }
    const view = (await near().view(PETS, "get_pet", { pet_id: petId }).catch(() => null)) as { balance?: string; name?: string } | null;
    if (!view?.balance) { skipped++; continue; }
    const bowl = BigInt(view.balance);
    const kind = o.jar_top_up && bowl < BigInt(o.jar_top_up.when_bowl_below) ? "jar_top_up" : o.sweep && bowl > BigInt(o.sweep.when_bowl_above) ? "sweep" : null;
    if (!kind) { skipped++; continue; }
    // the contract's own refusals, checked here first so the brain's gas isn't spent on a call that panics
    if (BigInt(o.spent_today ?? "0") >= BigInt(o.day_budget)) { skipped++; continue; }
    if (kind === "jar_top_up") { const jar = await jarOf(petId).catch(() => null); if (!jar || BigInt(jar.principal) === 0n || BigInt(jar.withdrawing) > 0n) { skipped++; continue; } }
    const failKey = `misc-orderfail-${petId}`;
    const failed_at = (await getDoc<{ at: number }>(failKey).catch(() => null))?.at ?? 0;
    if (now - failed_at < 6 * 60 * 60_000) { skipped++; continue; }
    try {
      const out = (await signer.call(PETS, "run_order", { pet_id: petId, kind }, { gas: "150 Tgas" })) as { transaction?: { hash?: string }; status?: { SuccessValue?: string } } | undefined;
      const hash = out?.transaction?.hash ?? "";
      // false: the orders were void or expired (a sale, the 90 days), nothing moved
      if (out?.status?.SuccessValue && Buffer.from(out.status.SuccessValue, "base64").toString("utf8") === "false") { skipped++; continue; }
      const amount = kind === "jar_top_up" ? o.jar_top_up!.amount : "";
      await addEvent(petId, { kind: "order", at: Date.now(), text: kind === "jar_top_up" ? `My owner's standing order: the bowl ran low, so I asked the jar for up to ${Number(BigInt(amount) / 10n ** 18n) / 1e6} NEAR to top it up myself. It arrives in about two days.` : "My owner's standing order: the bowl was over the line, so I put the spare kibble in the jar myself.", ref: `errand-${hash}` }).catch(() => undefined);
      ran++;
    } catch { failed++; await putDoc(failKey, "misc", { at: now }).catch(() => undefined); }
  }
  return `orders: ran ${ran}, skipped ${skipped}, failed ${failed}`;
}
