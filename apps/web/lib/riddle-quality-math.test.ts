import { describe, expect, it } from "vitest";
import bank from "@content/riddles.json";
import {
  CATEGORIES, RULES, addPlays, categoryOf, categoryRecord, emptyStats, inPlay, judgeBank, keywordCategory, measuredDifficulty,
  playsOfDuel, playsOfTournament, retireReasons, type Play,
} from "./riddle-quality-math";

const candle = { id: "r001", answer: "a candle", accepted: ["candle", "a candle", "candles"] };
const byId = (id: string) => (id === "r001" ? candle : undefined);
const pets = { a: { id: "1" }, b: { id: "2" } };
const play = (riddle: string, a: boolean, b: boolean, extra: Partial<Play> = {}): Play => ({ riddle, pets: ["1", "2"], right: [a, b], source: "match", ...extra });

describe("categories", () => {
  it("keyword rules give one category", () => {
    expect(keywordCategory({ text: "What word is spelled wrong in every dictionary?", answer: "wrong" })).toBe("word play");
    expect(keywordCategory({ text: "How many months have 28 days?", answer: "all of them" })).toBe("numbers");
    expect(keywordCategory({ text: "A man pushes his car to a hotel and loses his money. How can that be?", answer: "monopoly" })).toBe("logic");
    expect(keywordCategory({ text: "The more you take, the more you leave behind.", answer: "footsteps" })).toBe("everyday");
    expect(keywordCategory({ text: "I follow you all day but vanish at night.", answer: "a shadow" })).toBe("science");
    expect(keywordCategory({ text: "I fall but never break.", answer: "rain" })).toBe("nature");
    expect(keywordCategory({ text: "What has a face and two hands?", answer: "a clock" })).toBe("objects");
  });
  it("the riddle's own tag wins, then the model review, then the keywords", () => {
    const r = { id: "x1", text: "What has a face and two hands?", answer: "a clock" };
    expect(categoryOf({ ...r, category: "logic" })).toBe("logic");
    expect(categoryOf(r, { x1: { category: "numbers" } })).toBe("numbers");
    expect(categoryOf(r, { x1: { category: "nonsense" } })).toBe("objects");
  });
  it("every riddle in the bank is tagged with one of the seven", () => {
    for (const r of bank.riddles as Array<{ id: string; text: string; answer: string; category?: string }>) expect(CATEGORIES).toContain(categoryOf(r));
  });
});

describe("plays from settled duels and Sundays", () => {
  it("a judged duel counts the judge's word per side and notes where isCorrect disagrees", () => {
    const [p] = playsOfDuel({
      duelId: 7, riddle: { id: "r001" }, answers: { a: "I am a candle.", b: "A lamp, surely." }, pets,
      signed: { riddle: candle, decision: { correct: { a: false, b: true } } },
    }, byId);
    expect(p).toEqual({ riddle: "r001", pets: ["1", "2"], right: [false, true], source: "judge", mismatch: { judgeWrongButMatches: 1, judgeRightButNoMatch: 1 } });
  });
  it("a sudden-death duel counts each round's riddle", () => {
    const plays = playsOfDuel({
      duelId: 8, riddle: { id: "r001" }, answers: { a: "candle", b: "candle" }, pets,
      rounds: [{ riddle: { id: "r001" }, answers: { a: "candle", b: "candle" }, correct: { a: true, b: true } }, { riddle: { id: "r050" }, answers: { a: "x", b: "y" }, correct: { a: true, b: false } }],
    }, byId);
    expect(plays.map((p) => [p.riddle, p.right])).toEqual([["r001", [true, true]], ["r050", [true, false]]]);
  });
  it("an older duel (a winner only) reads each side with isCorrect", () => {
    const [p] = playsOfDuel({ duelId: 9, riddle: { id: "r001" }, answers: { a: "Candles!", b: "the moon" }, pets, referee: { winner: "a" } }, byId);
    expect(p).toMatchObject({ right: [true, false], source: "match" });
    expect(playsOfDuel({ duelId: 10, riddle: { id: "gone" }, answers: { a: "", b: "" }, pets }, byId)).toEqual([]);
  });
  it("a Sunday's matches find their riddle by proof or by text", () => {
    const plays = playsOfTournament({ week: "2026-W43", matches: [
      { a: "1", b: "2", riddle: "Tall when young...", answerA: "a candle", answerB: "a tree" },
      { a: "1", b: "3", riddle: "unknown", answerA: "", answerB: "" },
    ] }, (t) => (t.startsWith("Tall") ? candle : undefined));
    expect(plays).toEqual([{ riddle: "r001", pets: ["1", "2"], right: [true, false], source: "match" }]);
  });
});

describe("retire and file", () => {
  it("retires a riddle both pets solve in 90% of at least 6 draws, not before", () => {
    const s = addPlays(emptyStats(), Array.from({ length: 5 }, () => play("r001", true, true)));
    expect(retireReasons(s.riddles.r001)).toEqual([]);
    addPlays(s, [play("r001", true, true)]);
    expect(retireReasons(s.riddles.r001)[0]).toMatch(/both pets right in 6 of 6/);
    // 9 of 10 is still 90%; 8 of 10 is not
    const t = addPlays(emptyStats(), [...Array.from({ length: 9 }, () => play("r002", true, true)), play("r002", true, false)]);
    expect(retireReasons(t.riddles.r002).length).toBe(1);
    const u = addPlays(emptyStats(), [...Array.from({ length: 8 }, () => play("r003", true, true)), play("r003", true, false), play("r003", false, true)]);
    expect(retireReasons(u.riddles.r003)).toEqual([]);
  });
  it("retires a riddle the judge and the accepted answers disagree on more than once, and one the second model finds ambiguous", () => {
    const once = addPlays(emptyStats(), [play("r004", true, false, { source: "judge", mismatch: { judgeWrongButMatches: 1, judgeRightButNoMatch: 0 } })]);
    expect(retireReasons(once.riddles.r004)).toEqual([]);
    addPlays(once, [play("r004", true, true, { source: "judge", mismatch: { judgeWrongButMatches: 0, judgeRightButNoMatch: 1 } })]);
    expect(retireReasons(once.riddles.r004)[0]).toMatch(/^ambiguous: the judge and the accepted answers disagreed 2 times/);
    expect(retireReasons(undefined, { ambiguous: true, alternatives: ["a lamp"], model: "m" })).toEqual(["ambiguous: m found another fair answer (a lamp)"]);
  });
  it("files a riddle by its solve rate once it has enough draws, else keeps its authored difficulty", () => {
    expect([0.9, 0.75, 0.6, 0.4, 0.2].map(measuredDifficulty)).toEqual([1, 1, 2, 2, 3]);
    const few = addPlays(emptyStats(), Array.from({ length: RULES.minDrawsToFile - 1 }, () => play("r010", false, false)));
    expect(judgeBank([{ id: "r010", difficulty: 1 }], few).difficulty).toEqual({});
    const enough = addPlays(emptyStats(), Array.from({ length: RULES.minDrawsToFile }, (_, i) => play("r010", i % 2 === 0, false)));
    const q = judgeBank([{ id: "r010", difficulty: 1 }], enough);
    expect(q.solveRate.r010).toBe(0.25);
    expect(q.difficulty).toEqual({ r010: 3 });
  });
  it("never shrinks a pool below its minimum: the least-bad retired riddles stay", () => {
    const small = Array.from({ length: RULES.minPool + 1 }, (_, i) => ({ id: `e${i}`, difficulty: 1 }));
    const s = addPlays(emptyStats(), small.slice(0, 3).flatMap((r) => Array.from({ length: 6 }, () => play(r.id, true, true))));
    const q = judgeBank(small, s, { e3: { ambiguous: true } });
    // four would go; the pool of 13 keeps 12, so only one is retired, and an ambiguous one goes first
    expect(Object.keys(q.retired)).toEqual(["e3"]);
  });
  it("inPlay leaves the retired out and refiles the rest", () => {
    const b = [{ id: "a", difficulty: 1 }, { id: "b", difficulty: 1 }, { id: "c", difficulty: 2 }];
    expect(inPlay(b, { retired: { a: { reasons: ["x"], draws: 6 } }, difficulty: { b: 3 } })).toEqual([{ id: "b", difficulty: 3 }, { id: "c", difficulty: 2 }]);
    expect(inPlay(b, null)).toBe(b);
  });
});

describe("a pet's record by category", () => {
  it("adds up its real results per category, with no boost", () => {
    const s = addPlays(emptyStats(), [play("w1", true, false), play("w1", true, true), play("l1", false, true), play("o1", true, false)]);
    const cat = (id: string) => ({ w1: "word play", l1: "logic", o1: "objects" } as const)[id as "w1"];
    const rec = categoryRecord(s.pets["1"], cat);
    expect(rec["word play"]).toEqual({ right: 2, total: 2 });
    expect(rec.logic).toEqual({ right: 0, total: 1 });
    expect(rec.objects).toEqual({ right: 1, total: 1 });
    expect(rec.numbers).toEqual({ right: 0, total: 0 });
    expect(categoryRecord(s.pets["2"], cat)["word play"]).toEqual({ right: 1, total: 2 });
  });
});

describe("pools keep their floor when riddles move", () => {
  const hit = (n: number, right: number) => ({ draws: n, rightA: right, rightB: right, bothRight: right, noneRight: n - right, judged: n, judgeWrongButMatches: 0, judgeRightButNoMatch: 0 });
  it("keeps an easy pool's own riddles when moving them would leave it short", () => {
    // 14 easy riddles that every pet solves... and 13 measured as hard: only 2 may leave the easy pool
    const bank = Array.from({ length: 14 }, (_, i) => ({ id: `e${i}`, difficulty: 1 })).concat(Array.from({ length: 14 }, (_, i) => ({ id: `h${i}`, difficulty: 3 })));
    const stats = { ...emptyStats(), riddles: Object.fromEntries(bank.map((r) => [r.id, r.id.startsWith("e") && Number(r.id.slice(1)) < 13 ? hit(20, 0) : hit(20, 10)])) } as Parameters<typeof judgeBank>[1];
    const q = judgeBank(bank, stats);
    const easy = bank.filter((r) => (q.difficulty[r.id] ?? r.difficulty) === 1 && !q.retired[r.id]).length;
    expect(easy).toBeGreaterThanOrEqual(RULES.minPool);
  });
  it("holds a smaller group (the duel bank) to the floor too", () => {
    const bank = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, difficulty: 1 }));
    const group = new Set(bank.slice(0, 13).map((r) => r.id));
    const stats = { ...emptyStats(), riddles: Object.fromEntries(bank.map((r) => [r.id, hit(20, 0)])) } as Parameters<typeof judgeBank>[1];
    const q = judgeBank(bank, stats, {}, Date.now(), [group]);
    const inGroup = bank.filter((r) => group.has(r.id) && (q.difficulty[r.id] ?? r.difficulty) === 1 && !q.retired[r.id]).length;
    expect(inGroup).toBeGreaterThanOrEqual(RULES.minPool);
  });
});
