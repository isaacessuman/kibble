import { describe, expect, it } from "vitest";
import { collectionAllowed, mediaUrl } from "./visitors-pure";

describe("visitors", () => {
  it("allows listed collections and patterns, never Kibble's own pets", () => {
    expect(collectionAllowed("asac.near")).toBe(true);
    expect(collectionAllowed("cool.mintbase1.near")).toBe(true);
    expect(collectionAllowed("mintbase1.near")).toBe(false);
    expect(collectionAllowed("officialevents.near")).toBe(false);
    expect(collectionAllowed("pets.kibble.near")).toBe(false);
  });
  it("resolves media through base_uri and ipfs", () => {
    expect(mediaUrl("https://x/y.png", null)).toBe("https://x/y.png");
    expect(mediaUrl("ipfs://abc", null)).toBe("https://ipfs.io/ipfs/abc");
    expect(mediaUrl("1.png", "https://cdn/")).toBe("https://cdn/1.png");
    expect(mediaUrl("bafybeieesydwstyluyuqxkalk47xjwyphwlprzl74hotlytozlgmprj44q", null)).toMatch(/^https:\/\/ipfs\.io\/ipfs\//);
    expect(mediaUrl(null, "https://cdn/")).toBeNull();
  });
});
