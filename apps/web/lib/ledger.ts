import "server-only";
import { getDoc, putDoc } from "./db";
import { ARENA, PETS } from "./near";

/* Each pet's ledger, from the chain (30 Oct): what it was fed, what it spent, what it won and lost, what went
   into and out of savings, and who has owned it. Read from FastNEAR's transaction API (every transaction that
   touched pets.kibble.near, with every receipt and log): the contract's own events (NEP-171 nft_mint /
   nft_transfer / nft_burn, and Kibble's feed, thought, award, look_bought, save, unsave, retire, breed) and
   the arena's calls into the pets contract (lock_stake_for, unlock, pay_from_locked). Built incrementally into
   one doc; anyone can rebuild it from the transaction hashes each entry carries. */

const FN = "https://tx.main.fastnear.com/v0";
const KEY = "misc-ledger";

export type Entry = { t: number; kind: string; amount?: string; dir: 1 | -1 | 0; who?: string; note: string; hash: string };
export type Owner = { owner: string; since: number; how: string; hash: string };
type Book = { done: string[]; resume: string | null; pets: Record<string, Entry[]>; owners: Record<string, Owner[]>; at: number };

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${FN}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (!r.ok) throw new Error(`fastnear ${path} ${r.status}`);
  return (await r.json()) as T;
}

type FnTx = {
  transaction: { hash: string; signer_id: string };
  receipts: Array<{ receipt: { predecessor_id: string; receiver_id: string; receipt: { Action?: { actions: Array<Record<string, { method_name?: string; args?: string }> | string> } } }; execution_outcome: { outcome: { logs: string[]; status: Record<string, unknown> } } }>;
};

const json = (s: string) => { try { return JSON.parse(s) as Record<string, unknown>; } catch { return null; } };
const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v));

/** The entries one transaction adds, per pet, and the changes of hands. Exported for tests. */
export function entriesOf(tx: FnTx, t: number): { entries: Array<[string, Entry]>; owners: Array<[string, Owner]> } {
  const hash = tx.transaction.hash;
  const entries: Array<[string, Entry]> = [];
  const owners: Array<[string, Owner]> = [];
  const add = (pet: unknown, e: Omit<Entry, "t" | "hash">) => { if (pet !== undefined && pet !== null) entries.push([String(pet), { ...e, t, hash }]); };
  for (const r of tx.receipts) {
    const failed = "Failure" in (r.execution_outcome.outcome.status ?? {});
    // only what the pets contract itself did: other contracts' logs can name our account (NFT airdrops)
    if (failed || r.receipt.receiver_id !== PETS) continue;
    const calls = (r.receipt.receipt.Action?.actions ?? []).flatMap((a) => {
      const fc = typeof a === "string" ? undefined : a.FunctionCall;
      return fc?.method_name ? [{ method: fc.method_name, args: json(Buffer.from(fc.args ?? "", "base64").toString("utf8")) ?? {} }] : [];
    });
    const seen = new Set<string>();
    for (const log of r.execution_outcome.outcome.logs) {
      if (!log.startsWith("EVENT_JSON:")) continue;
      const ev = json(log.slice(11));
      if (!ev || (ev.standard !== "nep171" && ev.standard !== "kibble")) continue;
      const d = ev.data as Record<string, unknown> & Array<Record<string, unknown>>;
      seen.add(String(ev.event));
      switch (ev.event) {
        case "mint":
          // the first mints logged only Kibble's own event; their owner is the call's owner_id, or its caller
          if (!r.execution_outcome.outcome.logs.some((l) => l.includes('"event":"nft_mint"'))) {
            const call = calls.find((c) => c.method === "mint" || c.method === "adopt");
            owners.push([String(d.id), { owner: String(call?.args.owner_id ?? r.receipt.predecessor_id), since: t, how: "adopted", hash }]);
          }
          break;
        case "nft_mint":
          for (const m of d as Array<Record<string, unknown>>) for (const id of (m.token_ids as string[]) ?? []) owners.push([id, { owner: String(m.owner_id), since: t, how: "adopted", hash }]);
          break;
        case "nft_transfer":
          for (const m of d as Array<Record<string, unknown>>) for (const id of (m.token_ids as string[]) ?? []) owners.push([id, { owner: String(m.new_owner_id), since: t, how: str(m.memo) ?? `from ${m.old_owner_id}`, hash }]);
          break;
        case "nft_burn":
          for (const m of d as Array<Record<string, unknown>>) for (const id of (m.token_ids as string[]) ?? []) add(id, { kind: "retired", dir: 0, note: "Retired" });
          break;
        case "feed":
          add(d.pet_id, { kind: "fed", amount: str(d.amount), dir: 1, who: str(d.from), note: d.via && d.via !== "near" ? `Fed via ${d.via}` : "Fed" });
          break;
        case "thought":
          add(d.pet_id, { kind: "thought", amount: str(d.cost), dir: -1, note: d.thinker && d.thinker !== d.pet_id ? `Paid for a thought by pet #${d.thinker}` : "A proven thought" });
          break;
        case "award":
          add(d.pet_id, { kind: "prize", amount: str(d.amount), dir: 1, note: `Prize: ${str(d.reason) ?? ""}`.trim() });
          break;
        case "look_bought":
          if (d.from_bowl) add(d.pet_id, { kind: "look", amount: str(d.price), dir: -1, note: `Bought ${d.sku}` });
          break;
        case "save":
          add(d.pet_id, { kind: "saved", amount: str(d.amount), dir: -1, note: "Into the savings jar" });
          break;
        case "unsave":
          add(d.pet_id, { kind: "unsaved", amount: str(d.amount), dir: d.to === "bowl" ? 1 : 0, note: d.to === "bowl" ? "Out of savings, into the bowl" : `Out of savings, to ${d.to}` });
          break;
        case "retire":
          add(d.pet_id, { kind: "retired", amount: str(d.refund), dir: -1, note: "Retired: the bowl went to its owner" });
          break;
        case "breed": {
          const fee = BigInt(str(d.fee) ?? "0");
          const child = (d.child ?? {}) as Record<string, unknown>;
          if (child.id !== undefined) owners.push([String(child.id), { owner: r.receipt.predecessor_id, since: t, how: `born to pets #${d.pet} and #${d.stud}`, hash }]);
          // paid from the owner's wallet with the breed call, not from this pet's bowl: a note, not a debit
          add(d.pet, { kind: "breed", amount: fee.toString(), dir: 0, note: `Stud fee to pet #${d.stud}, paid by your owner's wallet` });
          add(d.stud, { kind: "stud", amount: (fee - fee / 10n).toString(), dir: 1, note: `Stud fee from pet #${d.pet} (less Kibble's 10%)` });
          break;
        }
      }
    }
    // thoughts charged before the contract logged a "thought" event: the call's own pet and cost
    for (const c of calls) if (c.method === "charge_inference" && !seen.has("thought")) add(c.args.pet_id, { kind: "thought", amount: str(c.args.cost), dir: -1, note: "A thought" });
    // the arena's calls into the pets contract: duel and job stakes, and who they went to
    if (r.receipt.predecessor_id !== ARENA) continue;
    for (const { method, args } of calls) {
      if (method === "lock_stake_for") add(args.pet_id, { kind: "stake", amount: str(args.amount), dir: 0, note: "Stake held for a duel or job" });
      else if (method === "unlock") add(args.pet_id, { kind: "stake-back", amount: str(args.amount), dir: 0, note: "Stake released" });
      else if (method === "pay_from_locked") {
        const to = (args.to ?? {}) as Record<string, unknown>;
        add(args.from_pet, { kind: "paid", amount: str(args.amount), dir: -1, note: to.kind === "pet" ? (to.reason === "duel_win" ? `Lost a duel to pet #${to.pet_id}` : `Paid to pet #${to.pet_id} for a job`) : to.kind === "treasury" ? "Referee's fee for a duel" : `Paid to ${to.account_id ?? to.kind} for a job` });
        if (to.kind === "pet") add(to.pet_id, { kind: "won", amount: str(args.amount), dir: 1, who: `pet #${args.from_pet}`, note: to.reason === "duel_win" ? `Won a duel against pet #${args.from_pet}` : `Paid by pet #${args.from_pet} for a job` });
      }
    }
  }
  return { entries, owners };
}

/** Read new transactions since the last pass and fold them in. Returns how many it added. */
export async function refreshLedger(maxTx = 400): Promise<{ added: number; total: number }> {
  const book = (await getDoc<Book>(KEY).catch(() => null)) ?? { done: [], resume: null, pets: {}, owners: {}, at: 0 };
  const done = new Set(book.done);
  // FastNEAR lists the account's transactions oldest first; resume where the last pass stopped
  const fresh: Array<{ hash: string; t: number }> = [];
  let resume = book.resume;
  for (;;) {
    const page = await post<{ account_txs: Array<{ transaction_hash: string; tx_block_timestamp: string }>; resume_token?: string }>("/account", { account_id: PETS, desc: false, limit: 200, ...(resume ? { resume_token: resume } : {}) });
    for (const x of page.account_txs) if (!done.has(x.transaction_hash)) fresh.push({ hash: x.transaction_hash, t: Math.floor(Number(x.tx_block_timestamp) / 1e6) });
    if (!page.resume_token || !page.account_txs.length || fresh.length >= maxTx) break;
    resume = page.resume_token;
  }
  const todo = fresh.slice(0, maxTx);
  for (let i = 0; i < todo.length; i += 20) {
    const batch = todo.slice(i, i + 20);
    const { transactions } = await post<{ transactions: FnTx[] }>("/transactions", { tx_hashes: batch.map((b) => b.hash) });
    for (const tx of transactions ?? []) {
      const t = batch.find((b) => b.hash === tx.transaction.hash)?.t ?? Date.now();
      const { entries, owners } = entriesOf(tx, t);
      for (const [pet, e] of entries) (book.pets[pet] ??= []).push(e);
      for (const [pet, o] of owners) (book.owners[pet] ??= []).push(o);
      done.add(tx.transaction.hash);
    }
  }
  for (const list of Object.values(book.pets)) list.sort((a, b) => a.t - b.t);
  for (const list of Object.values(book.owners)) list.sort((a, b) => a.since - b.since);
  book.done = [...done];
  // only move the cursor once everything before it is folded in
  if (todo.length === fresh.length) book.resume = resume;
  book.at = Date.now();
  await putDoc(KEY, "misc", book);
  return { added: todo.length, total: done.size };
}

export type PetLedger = { pet: string; entries: Entry[]; owners: Owner[]; totals: { fed: string; won: string; spent: string; saved: string }; at: number };

/** One pet's ledger, newest first, with totals in yocto. */
export async function ledgerOf(petId: string): Promise<PetLedger> {
  const book = (await getDoc<Book>(KEY).catch(() => null)) ?? { done: [], resume: null, pets: {}, owners: {}, at: 0 };
  const entries = book.pets[petId] ?? [];
  const sum = (f: (e: Entry) => boolean) => entries.filter(f).reduce((n, e) => n + BigInt(e.amount ?? "0"), 0n).toString();
  return {
    pet: petId,
    entries: [...entries].reverse(),
    owners: book.owners[petId] ?? [],
    totals: {
      fed: sum((e) => e.kind === "fed"),
      won: sum((e) => e.kind === "won" || e.kind === "prize" || e.kind === "stud"),
      // what left the bowl for thoughts, looks, stakes and fees: savings and the retire refund went to the owner, not out
      spent: sum((e) => e.dir === -1 && e.kind !== "saved" && e.kind !== "retired"),
      saved: sum((e) => e.kind === "saved"),
    },
    at: book.at,
  };
}
