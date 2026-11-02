import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// an in-memory store with the same insert-once and lease rules as lib/db.ts
const docs = new Map<string, unknown>();
vi.mock("./db", () => ({
  getDoc: async (k: string) => (docs.has(k) ? structuredClone(docs.get(k)) : null),
  putDoc: async (k: string, _kind: string, d: unknown) => { docs.set(k, structuredClone(d)); },
  insertDoc: async (k: string, _kind: string, d: unknown) => { if (docs.has(k)) return false; docs.set(k, d); return true; },
  bumpDoc: async () => 1,
  takeLease: async (k: string) => { const cur = docs.get(k) as { until?: number } | undefined; if (cur && (cur.until ?? 0) > Date.now()) return false; docs.set(k, { until: Date.now() + 90_000, owner: "me" }); return "me"; },
  releaseLease: async (k: string) => { docs.set(k, { until: 0 }); },
  listPrefix: async (prefix: string) => [...docs.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, data]) => ({ key, data: structuredClone(data) })),
}));

const swap = { status: "SUCCESS", swapDetails: { amountOut: "0" } as Record<string, unknown> };
/** a status per deposit address, else `swap` */
const statusBy = new Map<string, string>();
vi.mock("./intents", async (orig) => ({ ...(await orig<typeof import("./intents")>()), status: async (dep: string) => ({ ...structuredClone(swap), ...(statusBy.has(dep) ? { status: statusBy.get(dep) } : {}) }) }));

const taken = new Set<string>();
const minted: Array<{ to: string; name: string }> = [];
/** guest accounts on "chain": which pets key each holds; `foreign` ones were made by someone else */
const accounts = new Map<string, string>();
const foreign = new Set<string>();
vi.mock("./near", () => ({
  NAME_TAKEN: "Another pet already has that name: pick a different one",
  PETS: "pets.kibble.near",
  adoptionPrice: async () => ({ mintFee: 3n * 10n ** 23n, minFood: 2n * 10n ** 23n }),
  nameFree: async (n: string) => !taken.has(n),
  accessKeyState: async (acct: string, key: string) => (accounts.get(acct) === key ? "yes" : "no"),
  near: () => ({ view: async (_c: string, _m: string, a: { account_id: string }) => minted.map((m, i) => ({ ...m, i })).filter((m) => m.to === a.account_id).map((m) => ({ id: String(m.i), name: m.name, born_at: Date.now() * 1e6 })) }),
}));
const pet = (name: string) => ({ id: String(minted.length - 1), name, born_at: Date.now() * 1e6 });
vi.mock("./guest", () => ({
  SPONSOR: "guests.kibble.near",
  mintOnly: vi.fn(async (to: string, name: string) => { await new Promise((r) => setTimeout(r, 5)); minted.push({ to, name }); return { accountId: to, pet: pet(name), createTx: "", mintTx: "m" }; }),
  adoptPaidGuest: vi.fn(async (to: string, name: string, petsKey: string) => {
    if (foreign.has(to)) throw new Error("That nickname is taken");
    await new Promise((r) => setTimeout(r, 5)); accounts.set(to, petsKey); minted.push({ to, name }); return { accountId: to, pet: pet(name), createTx: "c", mintTx: "m" };
  }),
  unwrapWnear: vi.fn(async () => null),
}));

import { quoteBody } from "./intents";
import { GAS_RESERVE, GUEST_FUND, adoptKey, adoptionDelivery, adoptionNeed, settleAdoption, sweepAdoptions, type AdoptQuote } from "./intents-adopt";
import { unwrapWnear } from "./guest";

const SECRET = "11".repeat(32);
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");
const price = { mintFee: 3n * 10n ** 23n, minFood: 2n * 10n ** 23n };

describe("the adoption quote", () => {
  it("pays the sponsor a plain transfer: no customRecipientMsg at all, an exact amount out, Kibble's 2%", () => {
    const b = quoteBody({ originAsset: "nep141:sol.omft.near", amount: "123", refundTo: "So1", dry: true, to: adoptionDelivery() });
    expect(b.recipient).toBe("guests.kibble.near");
    expect("customRecipientMsg" in b).toBe(false);
    expect(JSON.stringify(b)).not.toContain("customRecipientMsg");
    expect(b.swapType).toBe("EXACT_OUTPUT");
    expect(b.amount).toBe("123");
    expect(b.destinationAsset).toBe("nep141:wrap.near");
    expect(b.appFees).toEqual([{ recipient: "kibble.near", fee: 200 }]);
  });
  it("leaves feeding as it was: the pet's message, an exact input", () => {
    const b = quoteBody({ originAsset: "x", amount: "1", refundTo: "r", dry: true, to: { recipient: "pets.kibble.near", msg: { pet_id: "7" }, feeBps: 200 } });
    expect(b.customRecipientMsg).toBe('{"pet_id":"7"}');
    expect(b.swapType).toBe("EXACT_INPUT");
  });
  it("asks for the whole cost out: mint fee, first bowl, a guest account's fund and the gas", () => {
    expect(adoptionNeed(price, true)).toBe(5n * 10n ** 23n + GUEST_FUND + GAS_RESERVE);
    expect(adoptionNeed(price, false)).toBe(5n * 10n ** 23n + GAS_RESERVE);
    expect(adoptionNeed(price, true)).toBe(620_000_000_000_000_000_000_000n);
  });
});

describe("settling an adoption deposit", () => {
  const DEP = "0xdeposit";
  const need = adoptionNeed(price, true);
  beforeEach(async () => {
    docs.clear(); taken.clear(); minted.length = 0; accounts.clear(); foreign.clear(); statusBy.clear(); vi.mocked(unwrapWnear).mockReset();
    swap.status = "SUCCESS"; swap.swapDetails = { amountOut: need.toString() };
    const rec: AdoptQuote = { name: "Biscuit", nick: "biscuit", accountId: "biscuit.guests.kibble.near", petsKey: "ed25519:a", arenaKey: "ed25519:b", claim: await sha(SECRET), at: Date.now(), need: need.toString() };
    docs.set(adoptKey(DEP), rec);
  });

  it("mints once per deposit, however many polls arrive together, and unwraps once", async () => {
    const all = await Promise.all([1, 2, 3, 4].map(() => settleAdoption(DEP, SECRET)));
    expect(minted).toEqual([{ to: "biscuit.guests.kibble.near", name: "Biscuit" }]);
    expect(vi.mocked(unwrapWnear)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(unwrapWnear)).toHaveBeenCalledWith(need);
    expect(all.filter((s) => s.adopt?.result).length).toBeGreaterThanOrEqual(1);
    // later polls get the kept pet, not a second mint
    const again = await settleAdoption(DEP, SECRET);
    expect(again.adopt?.result?.pet.name).toBe("Biscuit");
    expect(minted.length).toBe(1);
  });

  it("finishes nothing for a stranger without the claim secret, or before the swap lands", async () => {
    expect((await settleAdoption(DEP, "22".repeat(32))).adopt?.result).toBeUndefined();
    swap.status = "PROCESSING";
    expect((await settleAdoption(DEP, SECRET)).adopt).toBeUndefined();
    expect(minted.length).toBe(0);
  });

  it("keeps a payment whose name was taken as paid and unminted, then finishes with a new name", async () => {
    taken.add("Biscuit");
    const first = await settleAdoption(DEP, SECRET);
    expect(first.adopt?.needName).toBe(true);
    expect(minted.length).toBe(0);
    expect((docs.get(adoptKey(DEP)) as AdoptQuote).state).toBe("paid-unminted");
    const second = await settleAdoption(DEP, SECRET, "Crumpet");
    expect(second.adopt?.result?.pet.name).toBe("Crumpet");
    expect(minted).toEqual([{ to: "biscuit.guests.kibble.near", name: "Crumpet" }]);
    expect(vi.mocked(unwrapWnear)).toHaveBeenCalledTimes(1);
    expect((docs.get(adoptKey(DEP)) as AdoptQuote).state).toBe("done");
  });

  it("mints to the buyer's own NEAR account when one was given", async () => {
    const rec = docs.get(adoptKey(DEP)) as AdoptQuote;
    docs.set(adoptKey(DEP), { ...rec, accountId: undefined, petsKey: undefined, arenaKey: undefined, ownerAccount: "alice.near" });
    const s = await settleAdoption(DEP, SECRET);
    expect(s.adopt?.result?.accountId).toBe("alice.near");
    expect(minted).toEqual([{ to: "alice.near", name: "Biscuit" }]);
  });

  it("mints nothing when less arrived than the adoption costs, and keeps it as the buyer's credit", async () => {
    swap.swapDetails = { amountOut: (need - 1n).toString() };
    const s = await settleAdoption(DEP, SECRET);
    expect(s.adopt?.credit).toBe(true);
    expect(s.adopt?.error).toMatch(/kept as your credit/);
    expect(minted.length).toBe(0);
    const rec = docs.get(adoptKey(DEP)) as AdoptQuote;
    expect(rec.state).toBe("short");
    expect(rec.credit).toBe((need - 1n).toString());
    expect(rec.claim).toBeTruthy(); // the record and its claim are kept, never dropped
    // asked again, still no mint
    await settleAdoption(DEP, SECRET);
    expect(minted.length).toBe(0);
  });

  it("retries an unwrap that failed on a later poll, and only until one goes through", async () => {
    vi.mocked(unwrapWnear).mockRejectedValueOnce(new Error("rpc timeout"));
    taken.add("Biscuit"); // stop short of the mint, so each poll is another try
    await settleAdoption(DEP, SECRET);
    await settleAdoption(DEP, SECRET);
    await settleAdoption(DEP, SECRET);
    expect(vi.mocked(unwrapWnear)).toHaveBeenCalledTimes(2);
  });

  it("gives an unwrap up after three failures, and still mints", async () => {
    vi.mocked(unwrapWnear).mockRejectedValue(new Error("not enough wNEAR"));
    taken.add("Biscuit");
    for (let i = 0; i < 5; i++) await settleAdoption(DEP, SECRET);
    expect(vi.mocked(unwrapWnear)).toHaveBeenCalledTimes(3);
    expect(docs.get(`intents-adopt-unwrap-${DEP}`)).toMatchObject({ ok: false, tries: 3 });
    taken.clear();
    expect((await settleAdoption(DEP, SECRET)).adopt?.result?.pet.name).toBe("Biscuit");
  });

  it("asks again, and marks nothing short, when SUCCESS comes without the amount", async () => {
    swap.swapDetails = {};
    const s = await settleAdoption(DEP, SECRET);
    expect(s.adopt).toEqual({ pending: true });
    expect((docs.get(adoptKey(DEP)) as AdoptQuote).state).toBeUndefined();
    expect(vi.mocked(unwrapWnear)).not.toHaveBeenCalled();
    swap.swapDetails = { amountOut: need.toString() };
    expect((await settleAdoption(DEP, SECRET)).adopt?.result?.pet.name).toBe("Biscuit");
  });

  it("moves to a fresh account name when another adoption took the nickname after the quote", async () => {
    foreign.add("biscuit.guests.kibble.near");
    const s = await settleAdoption(DEP, SECRET);
    expect(s.adopt?.result?.accountId).toMatch(/^biscuit-[a-z0-9]{4}\.guests\.kibble\.near$/);
    expect(minted.length).toBe(1);
    expect((docs.get(adoptKey(DEP)) as AdoptQuote).accountId).toBe(s.adopt?.result?.accountId);
  });

  it("never closes a second deposit with the pet the first one paid for", async () => {
    const rec = docs.get(adoptKey(DEP)) as AdoptQuote;
    const own = { ...rec, accountId: undefined, petsKey: undefined, arenaKey: undefined, ownerAccount: "alice.near" };
    docs.set(adoptKey(DEP), own);
    docs.set(adoptKey("0xsecond"), { ...own });
    expect((await settleAdoption(DEP, SECRET)).adopt?.result?.pet.name).toBe("Biscuit");
    // the same name for alice again: the first pet is not this deposit's, so it asks for a new name
    taken.add("Biscuit");
    const second = await settleAdoption("0xsecond", SECRET);
    expect(second.adopt?.result).toBeUndefined();
    expect(second.adopt?.needName).toBe(true);
    expect((await settleAdoption("0xsecond", SECRET, "Crumpet")).adopt?.result?.pet.name).toBe("Crumpet");
    expect(minted.map((m) => m.name)).toEqual(["Biscuit", "Crumpet"]);
  });

  it("does not take a guest account that holds another deposit's key", async () => {
    minted.push({ to: "biscuit.guests.kibble.near", name: "Other" });
    accounts.set("biscuit.guests.kibble.near", "ed25519:someone-else");
    foreign.add("biscuit.guests.kibble.near");
    const s = await settleAdoption(DEP, SECRET);
    expect(s.adopt?.result?.pet.name).toBe("Biscuit");
    expect(s.adopt?.result?.accountId).not.toBe("biscuit.guests.kibble.near");
  });

  it("waits while another poll holds the lease, and mints nothing itself", async () => {
    docs.set(`intents-adopt-lock-${DEP}`, { until: Date.now() + 60_000, owner: "other" });
    const s = await settleAdoption(DEP, SECRET);
    expect(s.adopt?.pending).toBe(true);
    expect(minted.length).toBe(0);
  });
});

describe("refusals and retries (forensic pass, 2 Nov)", () => {
  const DEP = "0xdeposit";
  const need = adoptionNeed(price, false);
  beforeEach(async () => {
    docs.clear(); taken.clear(); minted.length = 0; accounts.clear(); foreign.clear(); statusBy.clear(); vi.mocked(unwrapWnear).mockReset();
    swap.status = "SUCCESS"; swap.swapDetails = { amountOut: need.toString() };
    docs.set(adoptKey(DEP), { name: "Biscuit", ownerAccount: "pets.kibble.near", claim: await sha(SECRET), at: Date.now(), need: need.toString() } satisfies AdoptQuote);
  });
  it("a mint the chain refuses is tried once, then kept as credit, never retried by page or sweep", async () => {
    const { mintOnly } = await import("./guest");
    vi.mocked(mintOnly).mockImplementationOnce(async () => { throw new Error("Smart contract panicked: That account cannot own a pet"); });
    const r = await settleAdoption(DEP, SECRET);
    expect(r.adopt?.credit).toBe(true);
    expect((docs.get(adoptKey(DEP)) as AdoptQuote).state).toBe("short");
    await settleAdoption(DEP, SECRET);
    await sweepAdoptions();
    expect(vi.mocked(mintOnly)).toHaveBeenCalledTimes(1);
    expect(minted.length).toBe(0);
  });
  it("a passing failure is retried, but the sweep stops after three tries", async () => {
    const { mintOnly } = await import("./guest");
    vi.mocked(mintOnly).mockImplementation(async () => { throw new Error("RPC timed out"); });
    for (let i = 0; i < 5; i++) await sweepAdoptions();
    expect(vi.mocked(mintOnly)).toHaveBeenCalledTimes(3);
    expect((docs.get(adoptKey(DEP)) as AdoptQuote).tries).toBe(3);
    // the buyer's own page may still try by hand
    await settleAdoption(DEP, SECRET);
    expect(vi.mocked(mintOnly)).toHaveBeenCalledTimes(4);
    vi.mocked(mintOnly).mockReset();
    vi.mocked(mintOnly).mockImplementation(async (to: string, name: string) => { minted.push({ to, name }); return { accountId: to, pet: { id: "0", name, born_at: Date.now() * 1e6 } as never, createTx: "", mintTx: "m" }; });
  });
  it("the nickname race keeps the fresh account on the record when the mint then fails", async () => {
    docs.set(adoptKey(DEP), { name: "Biscuit", nick: "biscuit", accountId: "biscuit.guests.kibble.near", petsKey: "ed25519:a", arenaKey: "ed25519:b", claim: await sha(SECRET), at: Date.now(), need: adoptionNeed(price, true).toString() });
    swap.swapDetails = { amountOut: adoptionNeed(price, true).toString() };
    foreign.add("biscuit.guests.kibble.near");
    const { adoptPaidGuest } = await import("./guest");
    const real = vi.mocked(adoptPaidGuest).getMockImplementation()!;
    vi.mocked(adoptPaidGuest).mockImplementation(async (to, name, petsKey, arenaKey) => { if (foreign.has(to)) throw new Error("That nickname is taken"); throw new Error("RPC timed out"); });
    await settleAdoption(DEP, SECRET);
    const rec = docs.get(adoptKey(DEP)) as AdoptQuote;
    expect(rec.state).toBe("paid-unminted");
    expect(rec.accountId).toMatch(/^biscuit-[a-z0-9]{4}\.guests\.kibble\.near$/);
    vi.mocked(adoptPaidGuest).mockImplementation(real);
  });
  it("the sweep takes paid-unminted records before fresh quotes, and counts only what it settles", async () => {
    docs.clear();
    for (let i = 0; i < 30; i++) { statusBy.set(`0xnew${i}`, "PENDING_DEPOSIT"); docs.set(adoptKey(`0xnew${i}`), { name: `N${i}`, ownerAccount: "alice.near", claim: "c", at: Date.now() - i, need: need.toString() }); }
    docs.set(adoptKey("0xpaid"), { name: "Paid", ownerAccount: "alice.near", claim: "c", at: Date.now() - 3_600_000, need: need.toString(), state: "paid-unminted", error: "RPC timed out", tries: 1 });
    const out = await sweepAdoptions();
    expect(out.minted).toBe(1);
    expect(minted).toEqual([{ to: "alice.near", name: "Paid" }]);
  });
});

describe("the town clock's sweep", () => {
  const need = adoptionNeed(price, true);
  const rec = async (over: Partial<AdoptQuote> = {}): Promise<AdoptQuote> => ({ name: "Biscuit", nick: "biscuit", accountId: "biscuit.guests.kibble.near", petsKey: "ed25519:a", arenaKey: "ed25519:b", claim: await sha(SECRET), at: Date.now(), need: need.toString(), ...over });
  beforeEach(() => {
    docs.clear(); taken.clear(); minted.length = 0; accounts.clear(); foreign.clear(); statusBy.clear(); vi.mocked(unwrapWnear).mockReset();
    swap.status = "SUCCESS"; swap.swapDetails = { amountOut: need.toString() };
  });

  it("finishes a paid adoption whose page never came back, without the claim, and tells only counts", async () => {
    docs.set(adoptKey("0xa"), await rec());
    const out = await sweepAdoptions();
    expect(out).toEqual({ checked: 1, minted: 1, closed: 0, waiting: 0 });
    expect(minted).toEqual([{ to: "biscuit.guests.kibble.near", name: "Biscuit" }]);
    expect(JSON.stringify(out)).not.toMatch(/ed25519|claim|Biscuit/);
    // the buyer's page, coming back with its claim, gets that pet: no second mint
    const back = await settleAdoption("0xa", SECRET);
    expect(back.adopt?.result?.pet.name).toBe("Biscuit");
    expect(minted.length).toBe(1);
    // and the next sweep leaves it alone
    expect((await sweepAdoptions()).checked).toBe(0);
  });

  it("mints once when a sweep and the buyer's poll arrive together", async () => {
    docs.set(adoptKey("0xa"), await rec());
    await Promise.all([sweepAdoptions(), settleAdoption("0xa", SECRET), sweepAdoptions(), settleAdoption("0xa", SECRET)]);
    expect(minted.length).toBe(1);
    expect(vi.mocked(unwrapWnear)).toHaveBeenCalledTimes(1);
    expect((docs.get(adoptKey("0xa")) as AdoptQuote).state).toBe("done");
  });

  it("never touches a done, short or closed record, a name waiting for its buyer, or one past 48 hours", async () => {
    docs.set(adoptKey("0xdone"), await rec({ state: "done", result: { accountId: "x", pet: { id: "9" } as never, createTx: "", mintTx: "" } }));
    docs.set(adoptKey("0xshort"), await rec({ state: "short", credit: "1" }));
    docs.set(adoptKey("0xclosed"), await rec({ state: "closed" }));
    docs.set(adoptKey("0xname"), await rec({ state: "paid-unminted", error: "Another pet already has that name: pick a different one" }));
    docs.set(adoptKey("0xold"), await rec({ at: Date.now() - 49 * 60 * 60_000 }));
    // the prefix's other documents are not quotes
    docs.set("intents-adopt-lock-0xa", { until: 0 });
    docs.set("intents-adopt-unwrap-0xa", { ok: true, amount: "1" });
    docs.set("intents-adopt-pet-7", { depositAddress: "0xa" });
    const before = JSON.stringify([...docs.entries()]);
    expect(await sweepAdoptions()).toEqual({ checked: 0, minted: 0, closed: 0, waiting: 0 });
    expect(JSON.stringify([...docs.entries()])).toBe(before);
    expect(minted.length).toBe(0);
  });

  it("closes a refunded quote and one never paid inside its hours, and waits on one still swapping", async () => {
    docs.set(adoptKey("0xrefund"), await rec());
    docs.set(adoptKey("0xunpaid"), await rec({ at: Date.now() - 3 * 60 * 60_000 }));
    docs.set(adoptKey("0xfresh"), await rec());
    docs.set(adoptKey("0xswap"), await rec());
    statusBy.set("0xrefund", "REFUNDED"); statusBy.set("0xunpaid", "PENDING_DEPOSIT"); statusBy.set("0xfresh", "PENDING_DEPOSIT"); statusBy.set("0xswap", "PROCESSING");
    expect(await sweepAdoptions()).toEqual({ checked: 4, minted: 0, closed: 2, waiting: 2 });
    expect((docs.get(adoptKey("0xrefund")) as AdoptQuote).state).toBe("closed");
    expect((docs.get(adoptKey("0xunpaid")) as AdoptQuote).state).toBe("closed");
    expect((docs.get(adoptKey("0xfresh")) as AdoptQuote).state).toBeUndefined();
    expect(minted.length).toBe(0);
  });

  it("leaves a name taken since the quote for the buyer to rename, the payment kept", async () => {
    taken.add("Biscuit");
    docs.set(adoptKey("0xa"), await rec());
    expect((await sweepAdoptions()).minted).toBe(0);
    expect((docs.get(adoptKey("0xa")) as AdoptQuote).state).toBe("paid-unminted");
    expect((await sweepAdoptions()).checked).toBe(0); // not asked again every two minutes
    expect((await settleAdoption("0xa", SECRET, "Crumpet")).adopt?.result?.pet.name).toBe("Crumpet");
  });
});
