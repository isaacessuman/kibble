import "server-only";
import { getDoc, putDoc } from "./db";
import { sendTelegram } from "./telegram";
import { getPetView } from "./near";
import type { Market } from "./odds";

/* Price alerts, after Binance's: "tell me when Judge crosses 50%". Set from the Trade page through
   a Telegram deep link (start=a_<market>_<outcome>_<u|d>_<percent>), checked by the hourly check,
   sent once, then removed. At most ten per chat. */

export type Alert = { chat: string; market: string; outcome: number; dir: "u" | "d"; pct: number; at: number };
type Book = { alerts: Alert[] };
const KEY = "misc-odds-alerts";
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.netlify.app";
const read = async () => (await getDoc<Book>(KEY).catch(() => null)) ?? { alerts: [] };

/** Parse a deep-link payload like a_7_3_u_50. */
export function parseAlert(arg: string): Omit<Alert, "chat" | "at"> | null {
  const m = /^a_(\d{1,9})_(\d{1,2})_([ud])_(\d{1,2})$/.exec(arg);
  if (!m) return null;
  const pct = Number(m[4]);
  if (pct < 1 || pct > 99) return null;
  return { market: m[1], outcome: Number(m[2]), dir: m[3] as "u" | "d", pct };
}

export async function addAlert(chat: string, a: Omit<Alert, "chat" | "at">): Promise<string> {
  const book = await read();
  const mine = book.alerts.filter((x) => x.chat === chat);
  if (mine.length >= 10) return "You already have 10 alerts. Send /alerts to see them or /clearalerts to start again.";
  book.alerts = [...book.alerts.filter((x) => !(x.chat === chat && x.market === a.market && x.outcome === a.outcome && x.dir === a.dir)), { ...a, chat, at: Date.now() }];
  await putDoc(KEY, "misc", book);
  return `Alert set: I’ll message you when it goes ${a.dir === "u" ? "above" : "below"} ${a.pct}%. Prices are checked every hour.`;
}

export async function alertsOf(chat: string) { return (await read()).alerts.filter((x) => x.chat === chat); }
export async function clearAlerts(chat: string) { const book = await read(); book.alerts = book.alerts.filter((x) => x.chat !== chat); await putDoc(KEY, "misc", book); }

/** Hourly: send the alerts whose price has been crossed, drop those on closed markets. */
export async function checkAlerts(all: Market[]): Promise<number> {
  const book = await read();
  if (!book.alerts.length) return 0;
  const keep: Alert[] = [];
  let sent = 0;
  for (const a of book.alerts) {
    const m = all.find((x) => x.id === a.market);
    if (!m || m.status !== "open" || !m.open) continue; // closed or gone: the alert ends
    const now = Math.round((m.prices[a.outcome] ?? 0) / 10_000);
    const hit = a.dir === "u" ? now >= a.pct : now <= a.pct;
    if (!hit) { keep.push(a); continue; }
    const id = m.kind.kind === "riddle" ? m.kind.pet : m.outcomes[a.outcome];
    const pet = await getPetView(id).catch(() => null);
    const what = m.kind.kind === "riddle" ? `${a.outcome === 0 ? "Yes" : "No"} on ${pet?.name ?? `#${id}`}’s riddle` : `${pet?.name ?? `#${id}`}`;
    const link = m.kind.kind === "season" ? `${SITE}/trade?m=${m.id}&o=${a.outcome}` : `${SITE}/predict?m=${m.id}&o=${a.outcome}`;
    const ok = await sendTelegram(a.chat, `📈 ${what} is now ${now}%, ${a.dir === "u" ? "above" : "below"} your ${a.pct}% alert.\n${link}`).catch(() => false);
    if (ok) sent++; else keep.push(a);
  }
  await putDoc(KEY, "misc", { alerts: keep });
  return sent;
}
