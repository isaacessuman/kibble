import { describe, expect, it } from "vitest";
import { PLACES, NODES, EDGES, blocked, clear, routeTo, spawn, toGround, dist } from "./town-map";

describe("the harbour map", () => {
  it("every walk node stands on open ground", () => { for (const [id, n] of Object.entries(NODES)) expect(blocked(n.x, n.y), id).toBe(false); });
  it("every edge is clear of buildings and water", () => { for (const [a, b] of EDGES) expect(clear(NODES[a], NODES[b]), `${a}→${b}`).toBe(true); });
  it("every door is a node and is reached from the lawn along clear legs", () => {
    for (const p of PLACES) {
      expect(blocked(p.door.x, p.door.y), p.id).toBe(false);
      const route = routeTo(NODES.lawn, p.door, p.id);
      let from = NODES.lawn;
      for (const pt of route) { expect(clear(from, pt), `${p.id}: ${from.x},${from.y}→${pt.x},${pt.y}`).toBe(true); from = pt; }
      expect(dist(from, p.door), p.id).toBeLessThan(1);
    }
  });
  it("spawns and snapped positions are never inside a wall", () => {
    for (let i = 0; i < 60; i++) for (const mood of ["content", "hungry", "asleep"] as const) { const s = spawn({ id: String(i * 7 + 3), abandoned: false, mood }, i); expect(blocked(s.x, s.y), `${mood} ${i}`).toBe(false); }
    for (let i = 0; i < 12; i++) { const s = spawn({ id: String(i), abandoned: true, mood: "asleep" }, i); expect(blocked(s.x, s.y)).toBe(false); }
    expect(blocked(toGround({ x: 1340, y: 440 }).x, toGround({ x: 1340, y: 440 }).y)).toBe(false);
    expect(blocked(toGround({ x: 700, y: 700 }).x, toGround({ x: 700, y: 700 }).y)).toBe(false);
  });
});
