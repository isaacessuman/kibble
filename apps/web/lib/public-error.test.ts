import { describe, expect, it } from "vitest";
import { publicError } from "./public-error";

describe("publicError", () => {
  it("passes the app's own sentences and hides internals", () => {
    expect(publicError(new Error("No such pet"), "x")).toBe("No such pet");
    expect(publicError(new Error("Too many requests for now. Give it a few minutes."), "x")).toBe("Too many requests for now. Give it a few minutes.");
    expect(publicError(new Error("fetch failed"), "Try again")).toBe("Try again");
    expect(publicError(new Error("store read 503: {\"message\":\"x\"}"), "Try again")).toBe("Try again");
    expect(publicError(new Error("Cannot read properties of undefined (reading 'x')"), "Try again")).toBe("Try again");
    expect(publicError(new Error("Smart contract panicked: Only the owner"), "Try again")).toBe("Try again");
    expect(publicError("nope", "Try again")).toBe("nope");
    expect(publicError(undefined, "Try again")).toBe("Try again");
  });
});
