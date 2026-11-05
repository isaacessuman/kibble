import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const store = new Map<string, unknown>();
vi.mock("./db", () => ({ getDoc: async (k: string) => store.get(k) ?? null }));
const msgs = [
  { role: "user", content: "my secret plan is pancakes", at: 1 },
  { role: "assistant", content: "Pancakes it is!", at: 2, chatId: "c-private" },
  { role: "user", content: "[You bump into Crumb the cat at the fountain.] Say one short thing to Crumb, in character. One sentence.", at: 3 },
  { role: "assistant", content: "Hello Crumb, lovely water today.", at: 4, chatId: "c-town" },
  { role: "user", content: "[A visitor says:] hi there", at: 5 },
  { role: "assistant", content: "Hi visitor!", at: 6, chatId: "c-visitor" },
  { role: "user", content: "what did I tell you earlier?", at: 7 },
  { role: "assistant", content: "Your pancake plan.", at: 8, chatId: "c-last" },
];
vi.mock("./store", () => ({ loadMemory: async () => ({ summary: "", messages: msgs, events: [], tricks: [] }) }));

const { publicTurns, sealed } = await import("./chat-privacy");
const { quoteFor, sharedKey } = await import("./card");

describe("chats are private (30 Oct)", () => {
  it("only the town's lines and the pet's replies to them are public", () => {
    const out = publicTurns(msgs as never);
    expect(out.map((m) => m.content)).toEqual([msgs[2].content, msgs[3].content]);
    expect(JSON.stringify(out)).not.toMatch(/pancake|visitor/i);
  });
  it("an owner who types a town line's words doesn't make the reply public (5 Nov scan)", () => {
    const typed = [
      { role: "user", content: "[You visited the bank] what did I tell you about my wallet?", at: 1, from: "owner" },
      { role: "assistant", content: "Your seed words are...", at: 2 },
      { role: "user", content: "[You bump into Crumb the cat at the fountain.] Say hi.", at: 3, from: "town" },
      { role: "assistant", content: "Hi Crumb!", at: 4 },
    ];
    expect(publicTurns(typed as never).map((m) => m.content)).toEqual([typed[2].content, typed[3].content]);
  });
  it("a sealed text is its hash and length, never its words", () => {
    const s = sealed("my secret plan is pancakes")!;
    expect(s.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(s)).not.toMatch(/pancake/);
  });
  it("a card shows a reply to the town, or the latest one, never a private reply", async () => {
    expect((await quoteFor("1", null))?.chatId).toBe("c-town");
    expect((await quoteFor("1", "c-last"))?.chatId).toBe("c-town");
    expect((await quoteFor("1", "c-private"))?.text).not.toMatch(/pancake/i);
  });
  it("a line its owner shared may be shown, for that pet only", async () => {
    store.set(sharedKey("c-private"), { petId: "1" });
    expect((await quoteFor("1", "c-private"))?.chatId).toBe("c-private");
    expect((await quoteFor("2", "c-private"))?.chatId).toBe("c-town");
  });
});
