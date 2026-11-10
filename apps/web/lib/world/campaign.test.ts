import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHAPTERS, EMBERS, RIDDLES, STEPS, chapterOf, clean, current, finished, fire, isLit, speak, type WorldEvent, type Step } from "./campaign";
import { heightAt, insideBox, placeNear, walkable } from "./layout";
import { DASH, LAP } from "./arcade";

const eventFor = (s: Step): WorldEvent => {
  const t = s.trigger;
  if (t.kind === "reach") return { kind: "pos", x: t.x, z: t.z };
  if (t.kind === "embers") return { kind: "embers", got: t.count };
  if (t.kind === "relight") return { kind: "relight", landmark: t.landmark };
  return { kind: t.kind } as WorldEvent;
};

describe("the free games", () => {
  it("puts every piece of kibble and every lap stop on open land", () => {
    expect(DASH.length).toBeGreaterThan(14);
    for (const p of [...DASH, ...LAP]) { expect(walkable(p.x, p.z), `${p.x},${p.z}`).toBe(true); expect(insideBox(p.x, p.z), `${p.x},${p.z}`).toBe(false); }
  });
  it("names a chat only by a place the town's memory accepts", () => {
    expect(placeNear(0, -8)).toBe("the lawn");
    expect(placeNear(200, 150)).toBe("the path");
  });
});

describe("the campaign", () => {
  it("plays from start to finish in order and opens each chapter once", () => {
    let done: string[] = [];
    const opened: number[] = [];
    for (const s of STEPS) {
      expect(current(done)?.id).toBe(s.id);
      const r = fire(done, eventFor(s));
      expect(r.finished?.id).toBe(s.id);
      if (r.opens) opened.push(r.opens.n);
      done = r.done;
    }
    expect(finished(done)).toBe(true);
    expect(opened).toEqual([2, 3, 4, 5]);
    expect(isLit(done).sort()).toEqual(["beacon", "lighthouse", "shrine", "stones"]);
  });
  it("ignores anything but the step in hand", () => {
    expect(fire([], { kind: "relight", landmark: "lighthouse" }).finished).toBe(null);
    expect(fire(["ask-lawn"], { kind: "pos", x: 0, z: 0 }).finished).toBe(null);
    expect(fire(["ask-lawn", "town-hall", "lighthouse", "wood", "stones"], { kind: "embers", got: 4 }).finished).toBe(null);
  });
  it("survives saved progress it doesn't recognise", () => {
    expect(clean(["ask-lawn", "gone", 7])).toEqual(["ask-lawn"]);
    expect(clean("nonsense")).toEqual([]);
  });
  it("has somewhere walkable for every goal and ember", () => {
    for (const s of STEPS) if (s.at) expect(heightAt(s.at.x, s.at.z), s.id).toBeGreaterThan(0.1);
    for (const e of EMBERS) expect(walkable(e.x, e.z), `${e.x},${e.z}`).toBe(true);
  });
  it("speaks in the pet's own voice and falls back for anyone else", () => {
    const line = chapterOf(1).intro[0];
    expect(speak(line, "Grumpy")).toContain("Hmph");
    expect(speak(line, "constructor")).toBe(typeof line === "string" ? line : line._);
    expect(CHAPTERS).toHaveLength(5);
  });
  it("keeps its riddles out of the arena's pools", () => {
    const pool = ["riddles.json", "riddles-batch-2026-bulk1.json"].map((f) => readFileSync(new URL(`../../../../content/${f}`, import.meta.url), "utf8")).join("").toLowerCase();
    for (const r of RIDDLES) expect(pool.includes(r.q.toLowerCase().slice(0, 28))).toBe(false);
    for (const r of RIDDLES) expect(r.a).toBeLessThan(r.options.length);
  });
});
