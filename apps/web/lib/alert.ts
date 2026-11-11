import { getDoc, putDoc } from "./db";

/** A warning to the operator on Telegram: KIBBLE_ALERT_CHAT, or the support chat when that isn't set
    (11 Nov scan: the gas warning went to KIBBLE_ALERT_CHAT alone, which was never set, so it never fired).
    At most once per `key` every `everyMs`, so a job that fails each run doesn't flood the chat. */
export async function alertOperator(key: string, text: string, everyMs = 12 * 3_600_000, now = Date.now()): Promise<boolean> {
  const chat = process.env.KIBBLE_ALERT_CHAT || process.env.STARS_SUPPORT_CHAT;
  if (!chat) return false;
  const doc = `misc-alert-${key}`;
  const last = await getDoc<{ at: number }>(doc).catch(() => null);
  if (last && now - last.at < everyMs) return false;
  const { sendTelegram } = await import("./telegram");
  const sent = await sendTelegram(chat, `⚠️ Kibble: ${text}`).catch(() => false);
  if (sent) await putDoc(doc, "misc", { at: now }).catch(() => undefined);
  return !!sent;
}
