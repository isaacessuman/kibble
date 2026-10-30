import { beforeEach, describe, expect, it, vi } from "vitest";

/* Rate limits come before anything that costs a chain view, a store read or a parse: with the limiter
   saying no, these routes answer 429 without asking the chain who owns what. */

vi.mock("server-only", () => ({}));
const calls = vi.hoisted(() => ({ requireOwner: 0, getPetView: 0, adminKey: 0, limited: true }));
vi.mock("@/lib/ratelimit", () => ({
  callerIp: () => "203.0.113.9",
  validPetId: (id: unknown) => typeof id === "string" && /^\d{1,10}$/.test(id),
  rateLimit: async () => {
    if (calls.limited) throw new Error("Too many requests for now. Give it a few minutes.");
  },
}));
vi.mock("@/lib/auth", () => ({
  requireOwner: async () => {
    calls.requireOwner++;
    return { accountId: "a.near", kind: "account", petId: "*" };
  },
  readToken: () => ({ accountId: "a.near", kind: "account", petId: "*" }),
  spendMessage: async () => ({ session: {}, left: -1 }),
  refundMessage: async () => undefined,
}));
vi.mock("@/lib/near", () => ({
  PETS: "pets.kibble.near",
  forget: () => undefined,
  near: () => ({ view: async () => null, getBalance: async () => "0" }),
  getPetView: async () => {
    calls.getPetView++;
    return { id: "1", name: "Bun", level: 1, kibble: 0, mood: "content" };
  },
}));
vi.mock("@/lib/admin-key", () => ({
  adminKeyProblem: async () => {
    calls.adminKey++;
    return null;
  },
}));
vi.mock("@/lib/nep413", () => ({ nep413Ok: async () => false }));
vi.mock("@/lib/admin-message", () => ({ ADMIN_RECIPIENT: "x", adminMessage: () => "m", codesMessage: () => "m" }));
vi.mock("@/lib/codes", () => ({ issueCodes: async () => [], listCodes: async () => [], revokeCode: async () => undefined }));
vi.mock("@/lib/db", () => ({ bumpDoc: async () => 1, deleteDoc: async () => undefined, getDoc: async () => null, insertDoc: async () => true, putDoc: async () => undefined }));
vi.mock("@/lib/meet", () => ({ meet: async () => ({}), meetPlace: () => "the lawn" }));
vi.mock("@/lib/race", () => ({ RACE_SECONDS: 30, raceResult: async () => null, runRace: async () => ({}), startRace: async () => 0, todaysRiddle: () => ({ id: "r", text: "t", hint: "h" }) }));
vi.mock("@/lib/brain", () => ({ think: async () => ({ reply: "hi" }) }));
vi.mock("@/lib/store", () => ({ addEvent: async () => undefined }));
vi.mock("@/lib/arena", () => ({ autoAccept: async () => false, duelMarket: async () => null, duelRiddle: async () => ({}), duelSigners: async () => null, getDuel: async () => null, hasHousePet: () => false, runDuel: async () => ({}) }));
vi.mock("@/lib/guest", () => ({ SPONSOR: "guests.kibble.near", codePetKey: (id: string) => `code-${id}`, sponsorRefill: async () => ({}) }));
vi.mock("@/lib/intents", () => ({ quote: async () => ({}) }));

const post = (body: unknown) => new Request("http://x/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "1" }) };
const nonce = Buffer.alloc(32, 1).toString("base64");

beforeEach(() => {
  calls.requireOwner = 0;
  calls.getPetView = 0;
  calls.adminKey = 0;
  calls.limited = true;
});

describe("rate limits come first", () => {
  it("meet, talk, race, refill and duel/run refuse before the owner check", async () => {
    const meet = await import("./meet/route");
    const talk = await import("./talk/route");
    const race = await import("./race/route");
    const refill = await import("./pet/[id]/refill/route");
    const duel = await import("./duel/run/route");
    expect((await meet.POST(post({ token: "t", petA: "1", petB: "2" }))).status).toBe(429);
    expect((await talk.POST(post({ token: "t", petA: "1", petB: "2" }))).status).toBe(429);
    expect((await race.POST(post({ token: "t", petId: "1", start: true }))).status).toBe(429);
    expect((await refill.POST(post({ token: "t" }), params)).status).toBe(429);
    expect((await duel.POST(post({ duelId: 3, owner: { pet: "1", token: "t", answer: "x" } }))).status).toBe(429);
    expect(calls.requireOwner).toBe(0);
  });
  it("the same routes reach the owner check once under the limit", async () => {
    calls.limited = false;
    const meet = await import("./meet/route");
    await meet.POST(post({ token: "t", petA: "1", petB: "2" }));
    expect(calls.requireOwner).toBe(1);
  });
  it("feed/quote refuses before looking the pet up", async () => {
    const quote = await import("./feed/quote/route");
    expect((await quote.POST(post({ petId: "1", originAsset: "nep141:x", amount: "10", refundTo: "a.near" }))).status).toBe(429);
    expect(calls.getPetView).toBe(0);
  });
  it("admin open and run refuse before the access-key RPC", async () => {
    const run = await import("./admin/run/route");
    const codes = await import("./admin/codes/route");
    const signed = { accountId: "kibble.near", publicKey: "ed25519:x", signature: "s" };
    expect((await run.POST(post({ job: "hourly", at: Date.now(), nonce, signed }))).status).toBe(429);
    expect((await codes.POST(post({ op: "open", at: Date.now(), nonce, signed }))).status).toBe(429);
    expect(calls.adminKey).toBe(0);
  });
  it("voice refuses before parsing the upload", async () => {
    const voice = await import("./voice/route");
    const req = new Request("http://x/api/voice", { method: "POST", body: "x" });
    const parse = vi.spyOn(req, "formData");
    expect((await voice.POST(req)).status).toBe(429);
    expect(parse).not.toHaveBeenCalled();
  });
  it("voice refuses an oversized upload from its header alone", async () => {
    calls.limited = false;
    const voice = await import("./voice/route");
    const req = new Request("http://x/api/voice", { method: "POST", body: "x", headers: { "content-length": "5000000" } });
    const parse = vi.spyOn(req, "formData");
    expect((await voice.POST(req)).status).toBe(413);
    expect(parse).not.toHaveBeenCalled();
  });
  it("tg/home treats a non-array ids as none instead of throwing", async () => {
    calls.limited = false;
    vi.doMock("@/lib/telegram", () => ({ chatOf: async () => null }));
    vi.doMock("@/lib/tg-auth", () => ({ checkInitData: () => null }));
    vi.doMock("@/lib/odds", () => ({ markets: async () => [] }));
    vi.doMock("@/lib/letter", () => ({ today: () => "2026-10-30" }));
    vi.doMock("@/lib/live", () => ({ fromView: (v: unknown) => v }));
    vi.doMock("@/lib/pets", () => ({ renderFor: () => "", shownItem: () => null }));
    vi.doMock("@/lib/looks", () => ({ cutoutFor: () => "", outfitSlug: () => "" }));
    vi.doMock("@/lib/streak", () => ({ streakOfPet: async () => null }));
    vi.doMock("@/lib/palette", () => ({ tinted: () => "" }));
    const home = await import("./tg/home/route");
    const r = await home.POST(post({ ids: "x" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ pets: [] });
  });
});
