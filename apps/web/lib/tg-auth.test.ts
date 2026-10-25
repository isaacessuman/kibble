import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { checkInitData } from "./tg-auth";

const TOKEN = "123456:TEST-token";
function sign(fields: Record<string, string>, token = TOKEN) {
  const check = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

describe("checkInitData", () => {
  const now = 1_800_000_000_000;
  const fields = { auth_date: String(now / 1000 - 60), query_id: "AAE", user: JSON.stringify({ id: 42, first_name: "Ama" }) };
  it("accepts data Telegram signed", () => expect(checkInitData(sign(fields), TOKEN, now)?.id).toBe(42));
  it("refuses a different bot's signature", () => expect(checkInitData(sign(fields, "999:other"), TOKEN, now)).toBeNull());
  it("refuses an edited user", () => expect(checkInitData(sign(fields).replace("Ama", "Eve"), TOKEN, now)).toBeNull());
  it("refuses data older than a day", () => expect(checkInitData(sign({ ...fields, auth_date: String(now / 1000 - 90_000) }), TOKEN, now)).toBeNull());
});
