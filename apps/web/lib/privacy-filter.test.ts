import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { applySpans, scrubPatterns, shouldHide } = await import("./privacy-filter");

// a real reply from NEAR AI's /v1/privacy/classify (30 Oct 2026), game words included
const text = "My owner Sarah Mensah (sarah@x.com, +233 24 555 0199) lives at 12 Ring Road, Accra. Mochi says thunder is the answer, ask kibble.near.";
const spans = [
  { category: "private_person", text: " Sarah Mensah", start: 8, end: 21 },
  { category: "private_email", text: "sarah@x.com", start: 23, end: 34 },
  { category: "private_phone", text: " +233 24 555 0199", start: 35, end: 52 },
  { category: "private_address", text: "12 Ring Road, Accra", start: 63, end: 82 },
  { category: "private_address", text: " Moch", start: 83, end: 88 },
  { category: "private_person", text: " kibble.near", start: 121, end: 133 },
];

describe("privacy filter", () => {
  it("hides names, emails, phones and street addresses, and keeps the game's words", () => {
    expect(applySpans(text, spans, new Set(["mochi"]))).toBe(
      "My owner [a name] ([an email], [a phone number]) lives at [an address]. Mochi says thunder is the answer, ask kibble.near.",
    );
  });
  it("keeps pet names and NEAR accounts flagged as people, and addresses with no street in them", () => {
    const keep = new Set(["biscuit"]);
    expect(shouldHide({ category: "private_person", text: " Biscuit", start: 0, end: 8 }, keep)).toBe(false);
    expect(shouldHide({ category: "private_person", text: "isaac.near", start: 0, end: 10 }, keep)).toBe(false);
    expect(shouldHide({ category: "private_address", text: "thunder", start: 0, end: 7 }, keep)).toBe(false);
    expect(shouldHide({ category: "private_person", text: "Ama", start: 0, end: 3 }, keep)).toBe(true);
  });
  it("finds the span when offsets drift after an emoji", () => {
    expect(applySpans("🐶 Hi Kofi Boateng", [{ category: "private_person", text: " Kofi Boateng", start: 4, end: 17 }], new Set())).toBe("🐶 Hi [a name]");
  });
  it("still catches emails and phone numbers by pattern, but not small numbers", () => {
    expect(scrubPatterns("mail me at a.b@c.io or call 024 555 0199; I won 3 duels and have 0.012 NEAR")).toBe(
      "mail me at [an email] or call [a phone number]; I won 3 duels and have 0.012 NEAR",
    );
  });
});
