import { describe, expect, it } from "vitest";
import { ago, freshEvents, townEvents } from "./events";

const NOW = 1_800_000_000_000;
const duel = (id: number, at: number, winner: "a" | "b" | "draw") => ({ duelId: id, settledAt: at, tx: `tx${id}`, referee: { winner }, pets: { a: { id: "3", name: "Judge" }, b: { id: "14", name: "Paa Kofi" } } });

describe("the town's chain events", () => {
  it("says who won, links to the duel and its transaction, and puts it at the arena", () => {
    const [e] = townEvents([duel(111, NOW - 60_000, "b")], [], NOW);
    expect(e).toMatchObject({ id: "duel:111", text: "Paa Kofi beat Judge in a riddle duel", href: "/duel/111", tx: "tx111", place: "arena", palette: "gold" });
    expect(townEvents([duel(5, NOW - 1, "draw")], [], NOW)[0].text).toBe("Judge and Paa Kofi drew a riddle duel");
  });

  it("reads a pet's birth in nanoseconds, keeps only the last day, newest first", () => {
    const born = [{ id: "20", name: "Mochi", born_at: (NOW - 30_000) * 1e6 }, { id: "2", name: "Old", born_at: (NOW - 2 * 86_400_000) * 1e6 }];
    const ev = townEvents([duel(1, NOW - 120_000, "a")], born, NOW);
    expect(ev.map((e) => e.id)).toEqual(["pet:20", "duel:1"]);
    expect(ev[0]).toMatchObject({ place: "shelter", href: "/pet/20", text: "Mochi was adopted and joined the town" });
  });

  it("celebrates each event once, and on opening only the last few minutes", () => {
    const ev = townEvents([duel(1, NOW - 60_000, "a"), duel(2, NOW - 3_600_000, "a")], [], NOW), seen = new Set<string>();
    expect(freshEvents(ev, seen, true, NOW).map((e) => e.id)).toEqual(["duel:1"]);
    expect(freshEvents(ev, seen, false, NOW)).toEqual([]);
    const more = townEvents([duel(3, NOW, "b"), duel(1, NOW - 60_000, "a")], [], NOW);
    expect(freshEvents(more, seen, false, NOW).map((e) => e.id)).toEqual(["duel:3"]);
  });

  it("says how long ago", () => {
    expect(ago(NOW - 10_000, NOW)).toBe("just now");
    expect(ago(NOW - 4 * 60_000, NOW)).toBe("4 min ago");
    expect(ago(NOW - 2 * 3_600_000, NOW)).toBe("2 h ago");
  });
});
