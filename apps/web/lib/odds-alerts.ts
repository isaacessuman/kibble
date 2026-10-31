import "server-only";
import { chatOf, chatOrNew, saveChat, sendTelegram, subscriptions, type ChatAlert } from "./telegram";
import { getPetView } from "./near";
import type { Market } from "./odds";

/* Price alerts, after Binance's: "tell me when Judge crosses 50%". Set from the Trade page through
   a Telegram deep link (start=a_<market>_<outcome>_<u|d>_<percent>), checked by the hourly check,
   sent once, then removed. At most ten per chat, kept on the chat's own record. */

export type Alert = ChatAlert & { chat: string };
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";

/** Parse a deep-link payload like a_7_3_u_50. */
export function parseAlert(arg: string): Omit<ChatAlert, "at"> | null {
  const m = /^a_(\d{1,9})_(\d{1,2})_([ud])_(\d{1,2})$/.exec(arg);
  if (!m) return null;
  const pct = Number(m[4]);
  if (pct < 1 || pct > 99) return null;
  return { market: m[1], outcome: Number(m[2]), dir: m[3] as "u" | "d", pct };
}

export async function addAlert(chat: string, a: Omit<ChatAlert, "at">): Promise<string> {
  const cur = await chatOrNew(chat);
  if (!cur) return "The alert list is full right now. Try again another day.";
  const mine = cur.alerts ?? [];
  if (mine.length >= 10) return "You already have 10 alerts. Send /alerts to see them or /clearalerts to start again.";
  cur.alerts = [...mine.filter((x) => !(x.market === a.market && x.outcome === a.outcome && x.dir === a.dir)), { ...a, at: Date.now() }];
  await saveChat(chat, cur);
  return `Alert set: I’ll message you when it goes ${a.dir === "u" ? "above" : "below"} ${a.pct}%. Prices are checked every hour.`;
}

export async function alertsOf(chat: string): Promise<ChatAlert[]> { return (await chatOf(chat))?.alerts ?? []; }
export async function clearAlerts(chat: string) { const cur = await chatOf(chat); if (cur) await saveChat(chat, { ...cur, alerts: [] }); }

/** Hourly: send the alerts whose price has been crossed, drop those on closed markets. Each chat's
    record is re-read just before it is written, so an alert set meanwhile is kept. */
export async function checkAlerts(all: Market[]): Promise<number> {
  let sent = 0;
  for (const [chat, rec] of await subscriptions()) {
    if (!rec.alerts?.length) continue;
    const done = new Set<number>();
    for (const a of rec.alerts) {
      const m = all.find((x) => x.id === a.market);
      if (!m || m.status !== "open" || !m.open) { done.add(a.at); continue; } // closed or gone: the alert ends
      const now = Math.round((m.prices[a.outcome] ?? 0) / 10_000);
      const hit = a.dir === "u" ? now >= a.pct : now <= a.pct;
      if (!hit) continue;
      const id = m.kind.kind === "riddle" ? m.kind.pet : m.outcomes[a.outcome];
      const draw = m.kind.kind === "duel" && id === "draw";
      const pet = draw ? null : await getPetView(id).catch(() => null);
      const what = m.kind.kind === "riddle" ? `${a.outcome === 0 ? "Yes" : "No"} on ${pet?.name ?? `#${id}`}’s riddle` : draw ? "A draw" : `${pet?.name ?? `#${id}`}`;
      const link = m.kind.kind === "season" ? `${SITE}/trade?m=${m.id}&o=${a.outcome}` : `${SITE}/predict?m=${m.id}&o=${a.outcome}`;
      if (await sendTelegram(chat, `📈 ${what} is now ${now}%, ${a.dir === "u" ? "above" : "below"} your ${a.pct}% alert.\n${link}`).catch(() => false)) {
        done.add(a.at);
        sent++;
      }
    }
    if (!done.size) continue;
    const fresh = await chatOf(chat);
    if (fresh) await saveChat(chat, { ...fresh, alerts: (fresh.alerts ?? []).filter((x) => !done.has(x.at)) });
  }
  return sent;
}
