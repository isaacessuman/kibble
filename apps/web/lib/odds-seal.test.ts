import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { riddlePreimage3, riddleSeal3 } from "./odds";

describe("riddleSeal3", () => {
  const r = { id: "r-12", text: "What has keys — but opens no locks?", answer: "piano", accepted: ["piano", "a piano"] };
  it("length-prefixes every field in bytes", () => {
    expect(riddlePreimage3(r, "00ff")).toBe("riddle3:4:r-1237:What has keys — but opens no locks?5:piano2:5:piano7:a piano4:00ff");
  });
  it("matches the contract's test vector", () => {
    // the same vector is checked against contracts/odds/src/referee.rs in the_v3_commitment_matches_the_app
    expect(riddleSeal3(r, "00ff")).toBe("617e3e0b1220560a9e5af22cfd724bec8e29ef9c719322cb10304d99959b8607");
  });
});
