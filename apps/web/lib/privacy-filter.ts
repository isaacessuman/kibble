import "server-only";

/* Diary snapshots are public (NEARFS, inside a NEAR transaction), and a pet's summary is written from its
   owner's chats. Before a summary or another free text reaches the diary, NEAR AI's privacy filter
   (openai/privacy-filter, run in NEAR AI Cloud) finds personal details, and we replace the ones that matter:
   emails, phone numbers, street addresses, and people's names. The filter also flags game words (a pet's
   name, "thunder" as an address, "kibble.near" as a person), so those are kept: names of pets in the town,
   NEAR accounts, and "addresses" with no number or street word in them. If the filter can't be reached,
   emails and phone numbers are still caught by pattern and the text is otherwise left as it was. */

const BASE = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";
export const PRIVACY_MODEL = "openai/privacy-filter";

export type Span = { category: string; text: string; start: number; end: number; score?: number };

const LABEL: Record<string, string> = {
  private_email: "[an email]",
  private_phone: "[a phone number]",
  private_address: "[an address]",
  private_person: "[a name]",
};

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\w.])\+?\d[\d\s().-]{7,}\d(?![\w.])/g;
const STREET = /\d|\b(street|st|road|rd|avenue|ave|lane|ln|close|drive|dr|boulevard|blvd|way|apartment|apt|flat|suite|po box|house)\b/i;
const ACCOUNT = /\.(near|tg|testnet)\b|^0x[0-9a-f]+$/i;

/** Whether the filter's span is one to hide, given the words of the game that must stay. */
export function shouldHide(span: Span, keep: Set<string>): boolean {
  const t = span.text.trim();
  if (!LABEL[span.category] || !t) return false;
  if (ACCOUNT.test(t)) return false;
  if (span.category === "private_address") return STREET.test(t);
  if (span.category === "private_person") return !t.split(/\s+/).every((w) => keep.has(w.replace(/[^\p{L}\p{N}'-]/gu, "").toLowerCase()));
  return true;
}

/** Emails and phone numbers by pattern: the floor when the filter is down. */
export const scrubPatterns = (text: string): string => text.replace(EMAIL, LABEL.private_email).replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 8 ? LABEL.private_phone : m));

/** Replace the hidden spans, right to left so offsets stay true, then the patterns. */
export function applySpans(text: string, spans: Span[], keep: Set<string>): string {
  let out = text;
  for (const s of [...spans].sort((a, b) => b.start - a.start)) {
    if (!shouldHide(s, keep)) continue;
    // spans carry the space before a word; offsets are code points, so find the text if they drift (emoji)
    const word = s.text.trim();
    const at = out.slice(s.start, s.end) === s.text ? s.start + s.text.indexOf(word) : out.indexOf(word);
    if (at < 0) continue;
    out = out.slice(0, at) + LABEL[s.category] + out.slice(at + word.length);
  }
  return scrubPatterns(out);
}

async function classify(texts: string[]): Promise<Span[][] | null> {
  const key = process.env.NEAR_AI_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch(`${BASE}/privacy/classify`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: PRIVACY_MODEL, input: texts }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { data?: { index?: number; spans?: Span[] }[] };
    if (!j.data || j.data.length !== texts.length) return null;
    return j.data.map((d) => d.spans ?? []);
  } catch {
    return null;
  }
}

/** The texts with personal details replaced. `keep` holds names of the game (pets) that are never hidden. */
export async function scrubPersonal(texts: string[], keep: Iterable<string> = []): Promise<string[]> {
  const words = new Set([...keep].flatMap((k) => k.toLowerCase().split(/\s+/)).filter(Boolean));
  const todo = texts.map((t, i) => [t, i] as const).filter(([t]) => t.trim());
  const spans = todo.length ? await classify(todo.map(([t]) => t)) : [];
  const out = [...texts];
  todo.forEach(([t, i], n) => (out[i] = spans ? applySpans(t, spans[n], words) : scrubPatterns(t)));
  return out;
}

let names: { at: number; set: Set<string> } | null = null;
/** Names of the town's pets (refreshed hourly): the filter often takes them for people. */
export async function petNames(): Promise<Set<string>> {
  if (names && Date.now() - names.at < 3_600_000) return names.set;
  const { getPetsPage } = await import("./near");
  const set = new Set<string>(["judge", "kibble", "biscuit", "mochi"]);
  for (let from = 0; from < 2000; from += 200) {
    const page = await getPetsPage(from, 200).catch(() => []);
    for (const p of page) set.add(p.name.toLowerCase());
    if (page.length < 200) break;
  }
  names = { at: Date.now(), set };
  return set;
}
