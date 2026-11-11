import { afterEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const sent: Array<[string, string]> = [];
vi.mock("./db", () => ({ getDoc: async (k: string) => store.get(k) ?? null, putDoc: async (k: string, _kind: string, v: unknown) => { store.set(k, v); } }));
vi.mock("./telegram", () => ({ sendTelegram: async (chat: string, text: string) => { sent.push([chat, text]); return true; } }));

import { alertOperator } from "./alert";

describe("alertOperator", () => {
  afterEach(() => { store.clear(); sent.length = 0; vi.unstubAllEnvs(); });

  it("falls back to the support chat when no alert chat is set", async () => {
    vi.stubEnv("KIBBLE_ALERT_CHAT", "");
    vi.stubEnv("STARS_SUPPORT_CHAT", "support");
    expect(await alertOperator("gas", "low", 1000, 0)).toBe(true);
    expect(sent).toEqual([["support", "⚠️ Kibble: low"]]);
  });

  it("sends once per key and window, then again after it", async () => {
    vi.stubEnv("KIBBLE_ALERT_CHAT", "ops");
    expect(await alertOperator("pin", "a", 1000, 0)).toBe(true);
    expect(await alertOperator("pin", "b", 1000, 500)).toBe(false);
    expect(await alertOperator("other", "c", 1000, 500)).toBe(true);
    expect(await alertOperator("pin", "d", 1000, 1500)).toBe(true);
    expect(sent.map(([c, t]) => `${c}:${t}`)).toEqual(["ops:⚠️ Kibble: a", "ops:⚠️ Kibble: c", "ops:⚠️ Kibble: d"]);
  });

  it("does nothing with no chat at all", async () => {
    vi.stubEnv("KIBBLE_ALERT_CHAT", "");
    vi.stubEnv("STARS_SUPPORT_CHAT", "");
    expect(await alertOperator("gas", "low")).toBe(false);
    expect(sent).toEqual([]);
  });
});
