import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./near", () => ({ PETS: "pets.kibble.near", getPetView: async () => null, near: () => ({ view: async () => null }) }));
vi.mock("./store", () => ({ loadMemory: async () => ({ events: [], messages: [] }) }));
vi.mock("./db", () => ({ getDoc: async () => null, putDoc: async () => undefined, insertDoc: async () => true }));
vi.mock("./brain", () => ({ writeLetter: async () => null }));
vi.mock("./stats", () => ({ feedersOf: async () => ({ feeders: [] }) }));
vi.mock("./care", () => ({ careRecord: async () => null }));
const { letterFacts } = await import("./letter");

const day = 86_400_000;
const care = (pattern: string, longest = 0) => ({ days: [...pattern].map((c, i) => ({ day: `d${i}`, state: "both" as const, care: c === "x", hungry: false, asleep: false })), daysCared: [...pattern].filter((c) => c === "x").length, longestStreak: longest, age: pattern.length });
const pet = { level: 2, duel_wins: 0, duel_losses: 0, jobs_done: 0, age_days: 9, thoughts: 12 };

describe("the hype letter rests on true facts (2 Nov)", () => {
  it("counts the current streak back from today, or from yesterday before today's feed, and marks a personal best", () => {
    expect(letterFacts(pet, { events: [] }, care("x.xxx", 3))[0]).toBe("fed or talked to me 3 days in a row (my longest ever)");
    // the 09:00 letter: today untouched yet, the streak still stands
    expect(letterFacts(pet, { events: [] }, care("xxxx.", 4))[0]).toBe("fed or talked to me 4 days in a row (my longest ever)");
    // two quiet days break it
    expect(letterFacts(pet, { events: [] }, care("xxx..", 3))).not.toContain("fed or talked to me 3 days in a row (my longest ever)");
  });
  it("counts only real jobs and real level-ups, never meetings, walks or tricks", () => {
    const now = Date.now();
    const f = letterFacts(pet, { events: [
      { kind: "job", at: now - day, text: "You met Dozer at the lawn." },
      { kind: "job", at: now - day, text: "You did a naming job for a stranger and earned 0.05 NEAR." },
      { kind: "level", at: now - day, text: "Your owner taught you a trick: Spin." },
    ] }, null);
    expect(f).toEqual(["found me a job I finished this week"]);
  });
  it("names this week's duels, jobs and level-ups, never older ones as this week's", () => {
    const now = Date.now();
    const f = letterFacts({ ...pet, level: 4 }, { events: [
      { kind: "duel", at: now - day, text: "You won a riddle duel and ate the pot: 0.1 NEAR." },
      { kind: "duel", at: now - 9 * day, text: "You won a riddle duel and ate the pot: 0.1 NEAR." },
      { kind: "job", at: now - 2 * day, text: "You did a poem job and earned 0.05 NEAR." },
      { kind: "level", at: now - 3 * day, text: "You reached level 4." },
    ] }, null);
    expect(f).toEqual(["sent me into a duel I won this week", "found me a job I finished this week", "got me to level 4 this week"]);
  });
  it("a lost duel is still something the owner did; a pet with nothing is told so", () => {
    expect(letterFacts(pet, { events: [{ kind: "duel", at: Date.now(), text: "You lost a riddle duel and your stake went to the winner." }] }, null)[0]).toMatch(/lost, and I want another go/);
    expect(letterFacts({ ...pet, age_days: 0 }, { events: [] }, null)).toEqual(["adopted me (today is the whole story so far)"]);
    expect(letterFacts(pet, { events: [] }, null)).toEqual(["kept me alive 9 days"]);
  });
  it("never more than four facts", () => {
    const f = letterFacts({ level: 6, duel_wins: 5, jobs_done: 4, duel_losses: 1, age_days: 40, thoughts: 300 }, { events: [{ kind: "level", at: Date.now(), text: "Level 6." }] }, care("xxxxxxxx", 8));
    expect(f.length).toBe(4);
  });
});
