import "server-only";
import { getDoc, putDoc } from "./db";
import { PETS, getPetsPage, getTotalPets, near, type PetView } from "./near";
import { loadMemory } from "./store";
import { activeDays } from "./week";
import { THOUGHT_NEAR, shownItem } from "./pets";
import { cutoutFor, outfitSlug } from "./looks";
import { tinted } from "./palette";
import { fromView } from "./live";
import { PRIVATE_TEAM_COUNT, isTeam } from "./team";

/* Kibble in numbers. Two halves:
   - The index: every receipt to pets.kibble.near, read from NearBlocks' public API a few pages an hour by
     the hourly check (its free tier allows 25 rows a page and a handful of calls a minute), kept compact in
     one doc. Counts that live only in history (adoptions, meals, links, looks bought) come from here, so
     anyone can recount them on NearBlocks with the same method filter.
   - The live read: the pets themselves, the four contracts' treasuries and the Odds markets.
   Activity by Kibble's own accounts (lib/team.ts) is counted apart from everyone else's. */

const API = "https://api.nearblocks.io/v1/account";
const KEY = "misc-stats-index";
const PAGES_PER_RUN = 4; // about 30 s with the free tier's pauses: inside a request's minute
const DAY = 86_400_000;
const ODDS = "odds.kibble.near";

/** One call, compact: when, who signed, what, which pet, how much. `rid` (the receipt) from 3 Nov. */
export type Tx = { t: number; from: string; m: string; ok: boolean; d: string; pet?: string; owner?: string; to?: string; sku?: string; fee?: string; hash: string; rid?: string };
type Index = { cursor: string | null; rows: Tx[]; at: number };

type NbAction = { action: string; method?: string | null; deposit?: number | string; args?: string | null };
type NbTxn = { id: string; receipt_id?: string; transaction_hash: string; predecessor_account_id: string; block_timestamp: string; outcomes?: { status?: boolean }; receipt_outcome?: { status?: boolean }; actions?: NbAction[] };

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
      // NearBlocks sometimes returns msg escaped twice, so its JSON won't parse: read the pet's number from it
      const loose = typeof args.msg === "string" ? /pet_id\D{1,6}(\d{1,10})/.exec(args.msg)?.[1] : undefined;
      const pet = (args.pet_id ?? msg.pet_id ?? loose ?? (typeof args.msg === "string" && /^\d+$/.test(args.msg) ? args.msg : undefined)) as string | undefined;
      return {
        t: Math.floor(Number(x.block_timestamp) / 1e6),
        // a meal from another chain arrives from the token contract (wrap.near) on behalf of its sender
        from: a.method === "ft_on_transfer" && typeof args.sender_id === "string" ? args.sender_id : x.predecessor_account_id,
        m: a.method!,
        // this receipt's own outcome: a failed call inside a successful transaction is a failure
        ok: (x.receipt_outcome?.status ?? x.outcomes?.status) !== false,
        d: BigInt(Math.round(Number(a.deposit ?? 0))).toString() === "0" ? "0" : String(a.deposit),
        pet: pet === undefined ? undefined : String(pet),
        owner: typeof args.owner_id === "string" ? args.owner_id : undefined,
        to: typeof args.to === "string" ? args.to : undefined,
        sku: typeof args.sku === "string" ? args.sku : undefined,
        fee: typeof args.expected_fee === "string" ? args.expected_fee : undefined,
        hash: x.transaction_hash,
        rid: x.receipt_id,
      };
    });
}

/* Rows indexed before 3 Nov have no receipt id and are keyed by transaction, method and pet; newer ones by
   receipt and method, so two calls in one transaction both count. */
const oldKey = (r: Tx) => `${r.hash}:${r.m}:${r.pet ?? ""}`;
const ridKey = (r: Tx) => `${r.rid}:${r.m}`;

/** The hourly step: read the next pages of history (oldest first) and keep them. */
export async function indexChain(pages = PAGES_PER_RUN): Promise<{ added: number; total: number; caughtUp: boolean }> {
  const idx = (await getDoc<Index>(KEY).catch(() => null)) ?? { cursor: null, rows: [], at: 0 };
  const seenOld = new Set(idx.rows.filter((r) => !r.rid).map(oldKey));
  const seenRid = new Set(idx.rows.filter((r) => r.rid).map(ridKey));
  let added = 0, caughtUp = false;
  for (let i = 0; i < pages; i++) {
    const url = `${API}/${PETS}/txns?per_page=25&order=asc${idx.cursor ? `&cursor=${idx.cursor}` : ""}`;
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 429) break; // the free tier's limit: carry on next hour
    if (!r.ok) throw new Error(`nearblocks ${r.status}`);
    const body = (await r.json()) as { cursor?: string; txns?: NbTxn[] };
    for (const row of (body.txns ?? []).flatMap(compact)) {
      if ((row.rid && seenRid.has(ridKey(row))) || seenOld.has(oldKey(row))) continue;
      if (row.rid) seenRid.add(ridKey(row));
      else seenOld.add(oldKey(row));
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

export type Tile = { key: string; value: string; label: string; note: string; week: number[]; change: string; link: string; linkLabel: string };
export type Way = "kibble" | "wallet" | "sponsored" | "born";
export type Outcome = "moved" | "back" | "asleep" | "quiet";
/** One line per pet for the "every way in" diagram: how it arrived and what has happened since. No account names. */
export type PetPath = { way: Way; outcome: Outcome; team: boolean };
export type Treasury = { account: string; label: string; held: number; filled: string; spent: string; extra?: string };
export type Podium = { title: string; unit: string; pets: Array<{ id: string; name: string; img: string; n: number }> };

export type Stats = {
  v: 4;
  at: number;
  indexedTo: number | null;
  rows: number;
  /** the team's own wallets counted as Kibble's but not named in lib/team.ts */
  privateTeam: number;
  pets: { alive: number; born: number; outside: number };
  thoughts: number;
  /** every bowl together, in yocto (the home page) */
  kibble?: string;
  tiles: Tile[];
  paths: PetPath[];
  treasuries: Treasury[];
  storage: number;
  podiums: Podium[];
  thoughtNear: number;
};

const toNear = (y: string | bigint) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;

async function allPets(): Promise<PetView[]> {
  // a failed read throws rather than reading as "no pets": the hourly step then keeps the last good numbers
  const total = await getTotalPets();
  const out: PetView[] = [];
  for (let from = 0; from < total + 20; from += 100) {
    const page = await getPetsPage(from, 100);
    out.push(...page);
    if (page.length < 100) break;
  }
  return out;
}

async function ownersOf(total: number): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  // a failed read throws (the kept numbers stay) rather than count every pet as ownerless
  for (let from = 0; from < total + 20; from += 100) {
    const tokens = (await near().view(PETS, "nft_tokens", { from_index: String(from), limit: 100 })) as Array<{ token_id: string; owner_id: string }>;
    for (const t of tokens) m.set(t.token_id, t.owner_id);
    if (tokens.length < 100) break;
  }
  return m;
}

type OddsMarket = { id: string; trades?: string | number; volume?: string };
type Trade = { at: string; near: string };
/** Every Odds market, a hundred at a time (the contract caps a page at 100), and each one's trades. */
async function oddsActivity(): Promise<{ markets: number; trades: number; volume: number; byDay: Map<number, number> }> {
  const list: OddsMarket[] = [];
  for (let from = 0; ; from += 100) {
    const page = (await near().view(ODDS, "markets", { from_index: from, limit: 100 })) as OddsMarket[];
    list.push(...page);
    if (page.length < 100) break;
  }
  const byDay = new Map<number, number>();
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).filter((m) => Number(m.trades ?? 0) > 0).map(async (m) => {
      const ts = ((await near().view(ODDS, "trades", { market_id: m.id }).catch(() => [])) as Trade[]) ?? [];
      for (const t of ts) {
        const day = Math.floor(Number(t.at) / 1e6 / DAY);
        byDay.set(day, (byDay.get(day) ?? 0) + toNear(t.near ?? "0"));
      }
    }));
  }
  return { markets: list.length, trades: list.reduce((n, m) => n + Number(m.trades ?? 0), 0), volume: list.reduce((n, m) => n + toNear(m.volume ?? "0"), 0), byDay };
}

/** A pet's cut-out (no background), dressed and in its colour, for the podiums. */
const podiumImg = (v: PetView) => { const p = fromView(v); return tinted(cutoutFor(p.species, outfitSlug(p.looks ?? {}, shownItem(p.outfit))), p.species, p.palette); };

const view = <T,>(account: string, method: string) => near().view(account, method, {}) as Promise<T>;

/** An account's storage in bytes (view_account), from the first RPC that answers. */
async function storageOf(account: string): Promise<number | null> {
  for (const url of [process.env.NEAR_RPC_URL, "https://rpc.mainnet.fastnear.com", "https://rpc.mainnet.near.org"].filter((u): u is string => !!u)) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "final", account_id: account } }), signal: AbortSignal.timeout(8_000) });
      const j = (await r.json()) as { result?: { storage_usage?: number } };
      if (typeof j.result?.storage_usage === "number") return j.result.storage_usage;
    } catch {
      /* the next endpoint */
    }
  }
  return null;
}

/** Everything the stats page shows, from the index plus a live read. */
export async function computeStats(now = Date.now()): Promise<Stats> {
  const [idx, views, odds, petsTreasury, arenaFees, book, market, acct] = await Promise.all([
    getDoc<Index>(KEY),
    allPets(),
    oddsActivity(),
    view<string>(PETS, "treasury_balance").catch(() => null),
    view<string>("arena.kibble.near", "fees_balance").catch(() => null),
    view<{ pool: string; treasury: string; reserved: string }>(ODDS, "book").catch(() => null),
    view<{ fees: string; sales: number; volume: string }>("market.kibble.near", "stats").catch(() => null),
    storageOf(PETS),
  ]);
  if (!idx?.rows?.length) throw new Error("the chain index is empty or out of reach");
  const rows = idx.rows.filter((r) => r.ok);
  const owners = await ownersOf(views.length);
  const today = Math.floor(now / DAY);
  const days = Array.from({ length: 7 }, (_, i) => today - 6 + i);
  const series = (pick: (r: Tx) => boolean) => days.map((d) => rows.filter((r) => Math.floor(r.t / DAY) === d && pick(r)).length);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const api = (method: string) => `${API}/${PETS}/txns?method=${method}&per_page=25`;

  const isMint = (r: Tx) => r.m === "mint" || r.m === "breed";
  const isMeal = (r: Tx) => r.m === "feed" || r.m === "ft_on_transfer";
  const isLook = (r: Tx) => r.m === "buy_look" || r.m === "buy_look_for";
  const thoughts = views.reduce((n, v) => n + (v.thoughts ?? 0), 0);
  const born = views.filter((v) => v.parents).length;
  const outsidePets = [...owners.values()].filter((o) => !isTeam(o)).length; // owned outside Kibble now
  const meals = rows.filter(isMeal);
  // a meal swapped in from another chain is sent by intents.near (or relayed by wrap.near): who paid on
  // the other chain isn't known here, so it counts as neither Kibble's nor outside
  const outsideMeals = meals.filter((r) => !isTeam(r.from) && r.from !== "intents.near" && r.from !== "wrap.near").length;
  const looks = rows.filter(isLook);
  const wk = { pets: series(isMint), thoughts: series((r) => r.m === "charge_inference"), meals: series(isMeal), looks: series(isLook), born: series((r) => r.m === "breed") };
  const oddsWeek = days.map((d) => Math.round((odds.byDay.get(d) ?? 0) * 1000) / 1000);
  const plus = (n: number, unit = "") => (n > 0 ? `+${n}${unit} this week` : "none this week");

  const tiles: Tile[] = [
    { key: "pets", value: String(views.length), label: "pets alive", note: `${outsidePets} owned outside Kibble`, week: wk.pets, change: plus(sum(wk.pets)), link: api("mint"), linkLabel: "every mint" },
    { key: "thoughts", value: thoughts.toLocaleString("en-US"), label: "thoughts paid for", note: "each charged from a pet's own bowl; signed receipts on chain since 28 Oct", week: wk.thoughts, change: plus(sum(wk.thoughts)), link: api("charge_inference"), linkLabel: "every charge" },
    { key: "meals", value: String(meals.length), label: "meals", note: `${outsideMeals} signed by accounts outside Kibble`, week: wk.meals, change: plus(sum(wk.meals)), link: api("feed"), linkLabel: "every feed" },
    { key: "odds", value: `${odds.volume.toFixed(2)} Ⓝ`, label: "Kibble Odds volume", note: `${odds.trades} bets and sales on duels, Sundays and riddles`, week: oddsWeek, change: sum(oddsWeek) > 0 ? `+${sum(oddsWeek).toFixed(2)} Ⓝ this week` : "none this week", link: "https://nearblocks.io/address/odds.kibble.near", linkLabel: "the Odds contract" },
    { key: "looks", value: String(looks.length), label: "looks bought", note: "from a bowl or a wallet, by the owner's own signature", week: wk.looks, change: plus(sum(wk.looks)), link: api("buy_look"), linkLabel: "every purchase" },
    { key: "born", value: String(born), label: "pets born", note: "by breeding, traits rolled on chain", week: wk.born, change: plus(sum(wk.born)), link: api("breed"), linkLabel: "every birth" },
  ];

  // every way in: match each pet to the mint or breed that made it (same block), then what happened since
  const made = rows.filter(isMint);
  const paths: PetPath[] = [];
  for (const v of views) {
    const at = Math.floor(v.born_at / 1e6);
    const row = made.reduce<Tx | null>((best, r) => (Math.abs(r.t - at) < 5_000 && (!best || Math.abs(r.t - at) < Math.abs(best.t - at)) ? r : best), null);
    const owner = owners.get(v.id) ?? "";
    const firstOwner = row?.owner ?? row?.from ?? owner;
    // made by Kibble's own accounts (the house, tests), through the shelter (a code, Telegram Stars or
    // another chain: the sponsor signs), with the adopter's own wallet, or born by breeding
    const way: Way = v.parents ? "born" : row?.from === "guests.kibble.near" && !isTeam(row.owner) ? "sponsored" : isTeam(firstOwner) || isTeam(row?.from) ? "kibble" : "wallet";
    // whose pet it is for these counts: who it was made for (a pet later sold to Kibble stays its adopter's)
    const team = way === "kibble" || (way === "born" ? isTeam(owner) : isTeam(firstOwner));
    const firstDay = Math.floor(at / DAY);
    let outcome: Outcome;
    if (rows.some((r) => r.m === "link_owner" && r.pet === v.id)) outcome = "moved";
    else {
      let back = !!owner && rows.some((r) => r.from === owner && Math.floor(r.t / DAY) > firstDay && r.pet === v.id);
      if (!back) {
        const mem = await loadMemory(v.id).catch(() => null);
        if (mem) for (const d of activeDays(mem)) if (d > firstDay) back = true;
      }
      outcome = back ? "back" : fromView(v).mood === "asleep" ? "asleep" : "quiet";
    }
    paths.push({ way, outcome, team });
  }

  const madeOutside = paths.filter((p) => !p.team).length;
  const tilePets = tiles.find((t) => t.key === "pets");
  if (tilePets) tilePets.note = `${madeOutside} made for someone outside Kibble`;

  const treasuries: Treasury[] = [
    { account: "pets.kibble.near", label: "Pets", held: petsTreasury ? toNear(petsTreasury) : NaN, filled: "mint fees, 2% of every meal, every thought's price, 10% of the loser's stake in every duel, looks, breeding's cut, the savings fee", spent: "Sunday prizes and treasury awards, withdrawals by kibble.near", extra: acct ? `plus ${(acct / 100_000).toFixed(2)} NEAR locked for the pets' storage (it comes back if data is deleted)` : undefined },
    { account: "arena.kibble.near", label: "Arena", held: arenaFees ? toNear(arenaFees) : NaN, filled: "10% of the old jobs board's bounties, a cut of errand tips, and 5% of sales on the arena's old fixed-price listings", spent: "withdrawals by kibble.near" },
    { account: ODDS, label: "Kibble Odds", held: book ? toNear(book.treasury) : NaN, filled: "Kibble's share of trading fees (half the house half)", spent: "referral rewards, withdrawals by kibble.near", extra: book ? `the backers' pool, not Kibble's: ${(toNear(book.pool) + toNear(book.reserved)).toFixed(2)} NEAR, ${toNear(book.reserved).toFixed(2)} of it set aside for open markets` : undefined },
    { account: "market.kibble.near", label: "Market", held: market ? toNear(market.fees) : NaN, filled: "5% of a sale's price above the kibble inside (at least 1%)", spent: "withdrawals by kibble.near", extra: market ? `${market.sales} sale${market.sales === 1 ? "" : "s"}, ${toNear(market.volume).toFixed(2)} NEAR in all` : undefined },
  ];

  const mealsBy = new Map<string, number>();
  for (const r of meals) if (r.pet) mealsBy.set(r.pet, (mealsBy.get(r.pet) ?? 0) + 1);
  const top = (score: (v: PetView) => number) => views.map((v) => ({ v, n: score(v) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || Number(a.v.id) - Number(b.v.id)).slice(0, 3).map(({ v, n }) => ({ id: v.id, name: v.name, img: podiumImg(v), n }));
  const podiums: Podium[] = [
    { title: "Most thoughts", unit: "thoughts", pets: top((v) => v.thoughts ?? 0) },
    { title: "Most meals", unit: "meals", pets: top((v) => mealsBy.get(v.id) ?? 0) },
    { title: "Most duel wins", unit: "wins", pets: top((v) => v.duel_wins ?? 0) },
  ];

  return {
    v: 4,
    at: now,
    indexedTo: idx.rows.length ? idx.rows[idx.rows.length - 1].t : null,
    rows: idx.rows.length,
    privateTeam: PRIVATE_TEAM_COUNT,
    pets: { alive: views.length, born, outside: outsidePets },
    thoughts,
    kibble: views.reduce((n, v) => n + BigInt(v.balance ?? "0"), 0n).toString(),
    tiles,
    paths,
    treasuries,
    storage: (acct ?? 0) / 100_000,
    podiums,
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
  if (stats.pets.alive === 0 && (kept?.pets.alive ?? 0) > 0) return { index, pets: 0, skipped: "empty read" };
  await putDoc(STATS, "misc", stats);
  return { index, pets: stats.pets.alive };
}

/** What the page shows: the last kept numbers, or worked out now if there are none yet (or they are of the
    old shape). Never zeros made up from a failed read: a failure with nothing kept throws, and the page says
    it couldn't count right now. */
let lastTry = 0;
export async function readStats(): Promise<Stats> {
  const got = await getDoc<Stats>(STATS).catch(() => null);
  const kept = got && got.v === 4 ? got : null;
  if (kept && Date.now() - kept.at < 3 * 60 * 60 * 1000) return kept;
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
