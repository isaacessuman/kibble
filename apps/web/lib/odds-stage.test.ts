import { describe, expect, it } from "vitest";
import { stageOf, resultDueBy, STAGES } from "./odds-stage";

const base = { kind: "riddle" as const, status: "open" as const, open: true, close_at: 1_000_000, sealed: false };
describe("stageOf", () => {
  it("open before the close, with the close as what's next", () => { const s = stageOf(base, 10); expect(s.key).toBe("open"); expect(s.at).toBe(0); expect(s.next?.at).toBe(1_000_000); });
  it("paused on a note sits on the open bead", () => { expect(stageOf({ ...base, paused_until: 500 }, 10)).toMatchObject({ key: "paused", at: 0 }); expect(stageOf({ ...base, paused_until: 5 }, 10).key).toBe("open"); });
  it("closed waits for the draw; a duel waits for the seal within two hours", () => {
    expect(stageOf(base, 2_000_000)).toMatchObject({ key: "closed", at: 1, next: { at: resultDueBy(base) } });
    expect(stageOf({ ...base, kind: "duel" }, 2_000_000).next?.at).toBe(1_000_000 + 7_200_000);
  });
  it("drawn once sealed, result due a day later (a week for Sundays)", () => {
    expect(stageOf({ ...base, sealed: true }, 2_000_000)).toMatchObject({ key: "drawn", at: 2, next: { at: 1_000_000 + 86_400_000 } });
    expect(stageOf({ ...base, drawn: true }, 2_000_000).key).toBe("drawn");
    expect(stageOf({ ...base, kind: "tournament", drawn: false }, 2_000_000).key).toBe("closed");
    expect(stageOf({ ...base, kind: "season" }, 2_000_000)).toMatchObject({ key: "closed", label: "Closed: the Sundays play out" });
    expect(stageOf({ ...base, kind: "duel" }, 1_000_000 + 7_300_000)).toMatchObject({ key: "closed", label: "No seal in time: this market voids", next: { at: 1_000_000 + 86_400_000 } });
    expect(resultDueBy({ kind: "tournament", close_at: 0 })).toBe(7 * 86_400_000);
  });
  it("a proposal opens the dispute window; a flag hands it to the admin with a 3-day clock from the proposal", () => {
    expect(stageOf({ ...base, proposal: { at: 3_000_000, flagged_by: null }, final_at: 3_100_000 }, 3_000_500)).toMatchObject({ key: "dispute", at: 4, next: { at: 3_100_000 } });
    expect(stageOf({ ...base, proposal: { at: 3_000_000, flagged_by: "x.near" } }, 3_000_500)).toMatchObject({ key: "disputed", at: 4, next: { at: 3_000_000 + 3 * 86_400_000 } });
  });
  it("resolved is final, void is void, both on the last bead", () => {
    expect(stageOf({ ...base, status: "resolved" }, 9)).toMatchObject({ key: "final", at: 5 });
    expect(stageOf({ ...base, status: "void" }, 9)).toMatchObject({ key: "void", at: 5 });
    expect(STAGES.length).toBe(6);
  });
});
