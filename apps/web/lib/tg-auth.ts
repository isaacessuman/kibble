import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/* Telegram Mini App sign-in. Telegram hands the app `initData`, a query string signed with a key
   derived from the bot's token: secret = HMAC_SHA256("WebAppData", token), hash = HMAC_SHA256(secret,
   the other fields sorted and joined with \n). A matching hash proves Telegram vouched for this user. */

export type TgUser = { id: number; first_name?: string; last_name?: string; username?: string; language_code?: string };

const MAX_AGE_S = 24 * 60 * 60;

export function checkInitData(initData: string, token = process.env.TELEGRAM_BOT_TOKEN ?? "", now = Date.now()): TgUser | null {
  if (!initData || !token) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash") ?? "";
  params.delete("hash");
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const want = createHmac("sha256", secret).update(check).digest("hex");
  if (hash.length !== want.length || !timingSafeEqual(Buffer.from(hash), Buffer.from(want))) return null;
  const authDate = Number(params.get("auth_date") ?? 0);
  if (!authDate || now / 1000 - authDate > MAX_AGE_S) return null;
  try {
    const user = JSON.parse(params.get("user") ?? "null") as TgUser | null;
    return user && typeof user.id === "number" ? user : null;
  } catch {
    return null;
  }
}
