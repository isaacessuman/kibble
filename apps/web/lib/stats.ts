import "server-only";
import { getDoc, putDoc } from "./db";
import { PETS, getPetsPage, getTotalPets, near, type PetView } from "./near";
import { loadMemory } from "./store";
import { activeDays } from "./week";
import { SAVINGS_RATE_ESTIMATE, THOUGHT_NEAR } from "./pets";

/* Kibble in numbers. Two halves:
   - The index: every transaction to pets.kibble.near, read from NearBlocks' public API a few pages an
     hour by the hourly check (its free tier allows 25 rows a page and a handful of calls a minute), kept
     compact in one doc. Counts that live only in history (adoptions, feeds, links, shop sales) come
     from here, so anyone can recount them on NearBlocks.
   - The live read: the pets themselves (savings, thoughts, last seen), the odds book and the config. */

const API = "https://api.nearblocks.io/v1/account";
const KEY = "misc-stats-index";
const PAGES_PER_RUN = 4; // about 30 s with the free tier's pauses: inside a request's minute
const GUEST = /\.(guests|players)\.kibble\.near$/;
const SPONSORS = new Set(["guests.kibble.near", "players.kibble.near"]);
const DAY = 86_400_000;
const BREED_FEE_BPS = 1_000n; // contracts/pets/src/lib.rs BREED_FEE_BPS: 10% of a stud fee goes to the treasury

/** One call, compact: when, who signed, what, which pet, how much. */
export type Tx = { t: number; from: string; m: string; ok: boolean; d: string; pet?: string; owner?: string; to?: string; sku?: string; fee?: string; hash: string };
type Index = { cursor: string | null; rows: Tx[]; at: number };

type NbAction = { action: string; method?: string | null; deposit?: number | string; args?: string | null };
type NbTxn = { id: string; transaction_hash: string; predecessor_account_id: string; block_timestamp: string; outcomes?: { status?: boolean }; actions?: NbAction[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseArgs(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function compact(x: NbTxn): Tx[] {
  return (x.actions ?? [])
    .filter((a) => a.action === "FUNCTION_CALL" && a.method)
    .map((a) => {
      const args = parseArgs(a.args);
      // a cross-chain feed arrives as ft_on_transfer, with the pet's number in msg
      const msg = typeof args.msg === "string" ? parseArgs(args.msg) : {};
      const pet = (args.pet_id ?? msg.pet_id ?? (typeof args.msg === "string" && /^\d+$/.test(args.msg) ? args.msg : undefined)) as string | undefined;
      return {
        t: Math.floor(Number(x.block_timestamp) / 1e6),
        from: x.predecessor_account_id,
        m: a.method!,
        ok: x.outcomes?.status !== false,
        d: BigInt(Math.round(Number(a.deposit ?? 0))).toString() === "0" ? "0" : String(a.deposit),
        pet: pet === undefined ? undefined : String(pet),
        owner: typeof args.owner_id === "string" ? args.owner_id : undefined,
        to: typeof args.to === "string" ? args.to : undefined,
        sku: typeof args.sku === "string" ? args.sku : undefined,
        fee: typeof args.expected_fee === "string" ? args.expected_fee : undefined,
        hash: x.transaction_hash,
      };
    });
}

/** The hourly step: read the next pages of history (oldest first) and keep them. */
export async function indexChain(pages = PAGES_PER_RUN): Promise<{ added: number; total: number; caughtUp: boolean }> {
  const idx = (await getDoc<Index>(KEY).catch(() => null)) ?? { cursor: null, rows: [], at: 0 };
  const seen = new Set(idx.rows.map((r) => `${r.hash}:${r.m}:${r.pet ?? ""}`));
  let added = 0, caughtUp = false;
  for (let i = 0; i < pages; i++) {
    const url = `${API}/${PETS}/txns?per_page=25&order=asc${idx.cursor ? `&cursor=${idx.cursor}` : ""}`;
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 429) break; // the free tier's limit: carry on next hour
    if (!r.ok) throw new Error(`nearblocks ${r.status}`);
    const body = (await r.json()) as { cursor?: string; txns?: NbTxn[] };
    for (const row of (body.txns ?? []).flatMap(compact)) {
      const k = `${row.hash}:${row.m}:${row.pet ?? ""}`;
      if (seen.has(k)) continue;
      seen.add(k);
      idx.rows.push(row);
      added++;
    }
    // no cursor back means this was the newest page; keep the old cursor so the next run rereads it
    if (!body.cursor) {
      caughtUp = true;
      break;
    }
    idx.cursor = body.cursor;
    // kept after every page, so a run cut off (a request lasts about a minute) loses at most one page
    idx.at = Date.now();
    await putDoc(KEY, "misc", idx);
    if (i < pages - 1) await sleep(8_000);
  }
  idx.at = Date.now();
  await putDoc(KEY, "misc", idx);
  return { added, total: idx.rows.length, caughtUp };
}

export type Stats = {
  at: number;
  indexedTo: number | null;
  pets: { alive: number; adopted: number; born: number; active7d: number; guests: number };
  thoughts: number;
  /** every bowl together, in yocto */
  kibble?: string;
  feeds: { total: number; crossChain: number; feeders: number };
  bets: { trades: number; volume: number; markets: number };
  shop: { sales: number; near: number };
  jar: { saved: number; earned: number; selfFunding: number; pets: number; rate: number; measured: boolean };
  funnel: { adopted: number; cameBack: number; saved: number; crossChain: number; linked: number };
  money: { feeding: number; shop: number; breeding: number; adoption: number; markets: number; thoughts: number; sponsored: number; storage: number };
  thoughtNear: number;
};

const toNear = (y: string | bigint) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;
const yoctoOf = (d: string) => {
  try {
    return BigInt(d.includes("e") ? BigInt(Math.round(Number(d))).toString() : d.split(".")[0]);
  } catch {
    return 0n;
  }
};

async function allPets(): Promise<PetView[]> {
  // a failed read throws rather than reading as "no pets": the hourly step then keeps the last good numbers
  const total = await getTotalPets();
  const out: PetView[] = [];
  for (let from = 0; from < Math.min(total + 20, 500); from += 100) {
    const page = await getPetsPage(from, 100);
    out.push(...page);
    if (page.length < 100) break;
  }
  return out;
}

async function ownersOf(ids: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  // a failed read throws (the kept numbers stay) rather than count every pet as ownerless
  const tokens = (await near().view(PETS, "nft_tokens", { from_index: "0", limit: 500 })) as Array<{ token_id: string; owner_id: string }>;
  for (const t of tokens) m.set(t.token_id, t.owner_id);
  for (const id of ids) if (!m.has(id)) m.set(id, "");
  return m;
}

/** Everything the stats page shows, from the index plus a live read. */
export async function computeStats(now = Date.now()): Promise<Stats> {
  const [idx, views, config, odds, catalogue, book, rate] = await Promise.all([
    getDoc<Index>(KEY).catch(() => null),
    allPets(),
    near().view(PETS, "get_config", {}).catch(() => null) as Promise<{ mint_fee: string; feed_fee_bps: number } | null>,
    // as with the pets: a failed read throws, so no zero volume is saved over the real one
    near().view("odds.kibble.near", "markets", { from_index: 0, limit: 500 }) as Promise<Array<{ trades?: string | number; volume?: string }>>,
    near().view(PETS, "looks", {}).catch(() => []) as Promise<Array<[string, { price: string }]>>,
    near().view("odds.kibble.near", "book", {}).catch(() => null) as Promise<{ treasury: string } | null>,
    import("./savings").then((m) => m.savingsRate()).catch(() => null),
  ]);
  const rows = (idx?.rows ?? []).filter((r) => r.ok);
  const owners = await ownersOf(views.map((v) => v.id));
  const price = new Map<string, bigint>();
  for (const [sku, look] of catalogue) price.set(sku, yoctoOf(String(look.price)));

  // who adopted as a guest: mints sponsored for a guest account, then the pets those accounts hold or linked away
  const guestMints = rows.filter((r) => r.m === "mint" && ((r.owner && GUEST.test(r.owner)) || SPONSORS.has(r.from)));
  const guestAccounts = new Set(guestMints.map((r) => r.owner).filter((o): o is string => !!o));
  const guestPets = new Set<string>();
  for (const [id, o] of owners) if (GUEST.test(o)) guestPets.add(id);
  const links = rows.filter((r) => r.m === "link_owner" && r.pet);
  for (const l of links) if (GUEST.test(l.from)) {
    guestPets.add(l.pet!);
    guestAccounts.add(l.from);
  }
  const adoptedAt = new Map<string, number>();
  for (const v of views) if (guestPets.has(v.id)) adoptedAt.set(v.id, Math.floor(v.born_at / 1e6));

  // came back: a day after adoption with the owner talking, someone feeding, or the guest account signing anything
  let cameBack = 0;
  for (const id of guestPets) {
    const born = adoptedAt.get(id);
    if (born === undefined) continue;
    const firstDay = Math.floor(born / DAY);
    const signer = owners.get(id) ?? "";
    let back = rows.some((r) => Math.floor(r.t / DAY) > firstDay && ((r.pet === id && (r.m === "feed" || r.m === "ft_on_transfer" || r.m === "save")) || (signer && r.from === signer)));
    if (!back) {
      const mem = await loadMemory(id).catch(() => null);
      if (mem) for (const d of activeDays(mem)) if (d > firstDay) back = true;
    }
    if (back) cameBack++;
  }
  const savedPets = new Set(views.filter((v) => BigInt(v.savings ?? "0") > 0n).map((v) => v.id));
  for (const r of rows) if (r.m === "save" && r.pet) savedPets.add(r.pet);
  const crossPets = new Set(rows.filter((r) => r.m === "ft_on_transfer" && r.pet).map((r) => r.pet!));
  const linkedPets = new Set(links.filter((l) => GUEST.test(l.from) && l.to && !GUEST.test(l.to)).map((l) => l.pet!));
  const inGuests = (s: Set<string>) => [...s].filter((id) => guestPets.has(id)).length;

  // money, all time, from history: feeding fees on every meal, shop sales, breeding and adoption fees
  const bps = BigInt(config?.feed_fee_bps ?? 0);
  const mintFee = yoctoOf(config?.mint_fee ?? "0");
  let fed = 0n, shop = 0n, breeding = 0n, adoption = 0n, sponsored = 0n, sales = 0;
  for (const r of rows) {
    const d = yoctoOf(r.d);
    if (r.m === "feed") fed += d;
    else if (r.m === "buy_look" || r.m === "buy_look_for") {
      sales++;
      shop += r.m === "buy_look" ? d : price.get(r.sku ?? "") ?? 0n;
    } else if (r.m === "breed") breeding += mintFee + (yoctoOf(r.fee ?? "0") * BREED_FEE_BPS) / 10_000n;
    else if (r.m === "mint") {
      if (SPONSORS.has(r.from)) sponsored += d;
      else adoption += mintFee;
    }
  }
  const feeding = (fed * bps) / 10_000n;
  const thoughts = views.reduce((n, v) => n + (v.thoughts ?? 0), 0);
  const feedRows = rows.filter((r) => r.m === "feed" || r.m === "ft_on_transfer");
  const feeders = new Set(rows.filter((r) => r.m === "feed").map((r) => r.from));
  const trades = odds.reduce((n, m) => n + Number(m.trades ?? 0), 0);
  const volume = odds.reduce((n, m) => n + toNear(m.volume ?? "0"), 0);
  const saved = views.reduce((n, v) => n + toNear(v.savings ?? "0"), 0);
  const earned = views.reduce((n, v) => n + toNear(v.savings_earned ?? "0"), 0);
  // the same rate the savings jar shows: last week's measured yield after Kibble's 10%, or the 4.5% estimate
  const r = rate?.rate && rate.rate > 0 ? rate.rate : SAVINGS_RATE_ESTIMATE;
  const selfFunding = views.filter((v) => (toNear(v.savings ?? "0") * r) / 365 / THOUGHT_NEAR >= 1).length;
  const acct = await fetch("https://rpc.mainnet.fastnear.com", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "final", account_id: PETS } }) })
    .then((x) => x.json() as Promise<{ result?: { storage_usage: number } }>)
    .catch(() => null);
  const bytes = acct?.result?.storage_usage ?? 0;

  return {
    at: now,
    indexedTo: rows.length ? rows[rows.length - 1].t : null,
    pets: {
      alive: views.length,
      adopted: rows.filter((x) => x.m === "mint").length || views.length,
      born: views.filter((v) => v.parents).length,
      active7d: views.filter((v) => Math.max(v.last_fed_at, v.last_active_at) / 1e6 > now - 7 * DAY).length,
      guests: guestPets.size,
    },
    thoughts,
    kibble: views.reduce((n, v) => n + BigInt(v.balance ?? "0"), 0n).toString(),
    feeds: { total: feedRows.length, crossChain: rows.filter((x) => x.m === "ft_on_transfer").length, feeders: feeders.size },
    bets: { trades, volume, markets: odds.length },
    shop: { sales, near: toNear(shop) },
    jar: { saved, earned, selfFunding, pets: views.filter((v) => BigInt(v.savings ?? "0") > 0n).length, rate: r, measured: !!rate?.measured },
    funnel: { adopted: guestPets.size, cameBack, saved: inGuests(savedPets), crossChain: inGuests(crossPets), linked: inGuests(linkedPets) },
    money: {
      feeding: toNear(feeding),
      shop: toNear(shop),
      breeding: toNear(breeding),
      adoption: toNear(adoption),
      markets: toNear(book?.treasury ?? "0"),
      thoughts: thoughts * THOUGHT_NEAR,
      sponsored: toNear(sponsored),
      storage: bytes / 100_000,
    },
    thoughtNear: THOUGHT_NEAR,
  };
}

const STATS = "misc-stats";

/** The hourly step: more history, then the numbers worked out once and kept for the page. */
export async function refreshStats(now = Date.now()) {
  const index = await indexChain().catch((e: unknown) => ({ error: e instanceof Error ? e.message.slice(0, 80) : "failed" }));
  const stats = await computeStats(now);
  // never save an empty town over a real one: an empty read is a failed read while pets are alive
  const kept = await getDoc<Stats>(STATS).catch(() => null);
  if (stats.pets.alive === 0 && (kept?.pets.alive ?? 0) > 0) return { index, pets: 0, guests: 0, skipped: "empty read" };
  await putDoc(STATS, "misc", stats);
  return { index, pets: stats.pets.alive, guests: stats.funnel.adopted };
}

/** What the page shows: the last kept numbers, or worked out now if there are none yet. */
let lastTry = 0;
export async function readStats(): Promise<Stats> {
  const kept = await getDoc<Stats>(STATS).catch(() => null);
  if (kept && Date.now() - kept.at < 3 * 60 * 60 * 1000) return kept;
  // stale: work them out again, but not on every request while the chain is flaky (one try per ten minutes
  // per instance); a stale copy is still shown meanwhile, and a failed try falls back to it
  if (kept && Date.now() - lastTry < 10 * 60_000) return kept;
  lastTry = Date.now();
  try {
    const fresh = await computeStats();
    await putDoc(STATS, "misc", fresh).catch(() => undefined);
    return fresh;
  } catch (e) {
    if (kept) return kept;
    throw e;
  }
}

/** Who fed a pet since `since` (ms), from the chain index: the accounts that called `feed` for it.
    Lags the chain by up to an hour (the index is read hourly). */
export async function feedersOf(petId: string, since: number): Promise<{ feeders: string[]; meals: number }> {
  const idx = await getDoc<Index>(KEY).catch(() => null);
  const rows = (idx?.rows ?? []).filter((r) => r.ok && r.pet === petId && r.t >= since && (r.m === "feed" || r.m === "ft_on_transfer"));
  return { feeders: [...new Set(rows.filter((r) => r.m === "feed").map((r) => r.from))], meals: rows.length };
}
