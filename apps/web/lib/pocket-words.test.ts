import { describe, expect, it } from "vitest";
import { pocketOutstanding, pocketRefusal } from "./pocket-words";

describe("pocket refusals in plain words", () => {
  it("names a request built before a change of hands", () => {
    const e = new Error('Smart contract panicked: The pet changed hands since this request was built; read pocket_of and build it again');
    expect(pocketRefusal(e)).toMatch(/changed hands.*Send it again/);
  });
  it("names a listed pet", () => {
    expect(pocketRefusal({ kind: { ExecutionError: "Smart contract panicked: Take the pet off the market before spending from its pocket" } })).toMatch(/Take it off the market/);
  });
  it("leaves other errors to the wallet's own words", () => {
    expect(pocketRefusal(new Error("User rejected the request"))).toBeNull();
  });
});

describe("outstanding pocket signatures", () => {
  it("is unknown on v10", () => {
    expect(pocketOutstanding({ epoch: null, nextNonce: null, inheritedBelow: null, baseNonce: 4 })).toBeNull();
  });
  it("splits an earlier owner's from this owner's", () => {
    expect(pocketOutstanding({ epoch: 1, nextNonce: 7, inheritedBelow: 5, baseNonce: 3 })).toEqual({ inherited: 2, own: 2 });
    expect(pocketOutstanding({ epoch: 1, nextNonce: 7, inheritedBelow: 5, baseNonce: 6 })).toEqual({ inherited: 0, own: 1 });
  });
  it("is clear once Base has caught up", () => {
    expect(pocketOutstanding({ epoch: 0, nextNonce: 3, inheritedBelow: 0, baseNonce: 3 })).toEqual({ inherited: 0, own: 0 });
  });
});
