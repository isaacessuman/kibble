import "server-only";
import { getDoc, putDoc } from "./db";
import { cached, forget } from "./near";
import { loadMemory, type PetMemory } from "./store";
import { FORMS, formFor, isHungerNote, type CareRecord, type Form } from "./care-rules";
import type { Pet } from "./pets";

/* The care log: what a pet's life looked like, one day at a time. Feeds and the owner's own
   messages come from the diary; hungry and asleep come from snapshots the hourly check writes
   (and, for days before snapshots existed, from the hunger notes and dreams in the diary). The
   record shapes what the pet grows into at level 5: see care-rules.ts. */

const DAY = 86_400_000;
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
/** hungry / asleep days from the hourly check, and every day with care (a feed or the owner talking),
    kept here too so the calendar and streak outlive the diary's 40-entry window */
type Snap = { days: Record<string, "hungry" | "asleep">; cared?: Record<string, "fed" | "talked" | "both"> };
const snapKey = (id: string) => `misc-care-${id}`;
const FORMS_DOC = "misc-forms";

/** Note a hungry or asleep pet for today. Asleep outranks hungry; a day only ever gets worse. */
export async function snapshot(petId: string, mood: string, now = Date.now()): Promise<void> {
  if (mood !== "hungry" && mood !== "asleep") return;
  const doc = (await getDoc<Snap>(snapKey(petId)).catch(() => null)) ?? { days: {} };
  const k = dayKey(now);
  if (doc.days[k] === "asleep" || doc.days[k] === mood) return;
  doc.days[k] = mood;
  // keep a year
  const keys = Object.keys(doc.days).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - 366))) delete doc.days[old];
  await putDoc(snapKey(petId), "misc", doc);
}

/** The care record for a pet: every day of its life, newest last, plus the totals. */
export async function careRecord(pet: Pick<Pet, "id" | "ageDays">, memory?: PetMemory, now = Date.now()): Promise<CareRecord> {
  const [m, snap] = await Promise.all([memory ? Promise.resolve(memory) : loadMemory(pet.id), getDoc<Snap>(snapKey(pet.id)).catch(() => null)]);
  // the chain's age, as the page's header shows it: the diary's "born" line can be days off (a pet whose diary
  // started later, or one moved between stores), which made "16 days old" sit beside "first 18 days" (7 Nov scan)
  const born = now - pet.ageDays * DAY;
  const fed = new Set<string>(), talked = new Set<string>(), hungry = new Set<string>(), asleep = new Set<string>();
  for (const e of m.events) {
    if (e.kind === "fed") (isHungerNote(e.text) ? hungry : fed).add(dayKey(e.at));
    if (e.kind === "dream") asleep.add(dayKey(e.at));
  }
  for (const x of m.messages) if (x.role === "user" && !/^\[/.test(x.content)) talked.add(dayKey(x.at));
  for (const [k, v] of Object.entries(snap?.days ?? {})) (v === "asleep" ? asleep : hungry).add(k);
  // care days the diary has rolled past are still in the care log; new ones from the diary are written to it
  const kept = snap?.cared ?? {};
  for (const [k, v] of Object.entries(kept)) {
    if (v !== "talked") fed.add(k);
    if (v !== "fed") talked.add(k);
  }
  const fresh: Record<string, "fed" | "talked" | "both"> = {};
  for (const k of new Set([...fed, ...talked])) {
    const v = fed.has(k) && talked.has(k) ? "both" : fed.has(k) ? "fed" : "talked";
    if (kept[k] !== v) fresh[k] = v;
  }
  if (Object.keys(fresh).length) await putDoc(snapKey(pet.id), "misc", { days: snap?.days ?? {}, cared: { ...kept, ...fresh } }).catch(() => undefined);
  const days: CareRecord["days"] = [];
  for (let t = Date.UTC(new Date(born).getUTCFullYear(), new Date(born).getUTCMonth(), new Date(born).getUTCDate()); t <= now; t += DAY) {
    const k = dayKey(t);
    const care = fed.has(k) || talked.has(k);
    days.push({ day: k, state: fed.has(k) && talked.has(k) ? "both" : fed.has(k) ? "fed" : talked.has(k) ? "talked" : asleep.has(k) ? "asleep" : hungry.has(k) ? "hungry" : "quiet", care, hungry: hungry.has(k), asleep: asleep.has(k) });
  }
  let longest = 0, run = 0;
  for (const d of days) { run = d.care ? run + 1 : 0; longest = Math.max(longest, run); }
  return {
    born,
    age: days.length,
    days,
    daysFed: days.filter((d) => d.state === "fed" || d.state === "both").length,
    daysCared: days.filter((d) => d.care).length,
    longestStreak: longest,
    hungryDays: days.filter((d) => d.hungry && !d.asleep).length,
    asleepDays: days.filter((d) => d.asleep).length,
  };
}

/** Every pet's grown-up form, in one small document (read once a minute, at most). */
export async function formsIndex(): Promise<Record<string, Form>> {
  return cached("forms", 60_000, async () => (await getDoc<Record<string, Form>>(FORMS_DOC).catch(() => null)) ?? {});
}

/** At level 5 a pet grows up once, for good: read its life so far and lock the form in. */
export async function settleForm(pet: Pet, memory?: PetMemory): Promise<Form | null> {
  if (pet.level < 5) return null;
  const index = await formsIndex();
  if (index[pet.id]) return index[pet.id];
  const record = await careRecord(pet, memory);
  const form = formFor(pet, record);
  const fresh = (await getDoc<Record<string, Form>>(FORMS_DOC).catch(() => null)) ?? {};
  if (fresh[pet.id]) return fresh[pet.id];
  await putDoc(FORMS_DOC, "misc", { ...fresh, [pet.id]: form });
  forget("forms");
  return form;
}

/** Attach the grown-up forms to pets read from the contract. */
export async function withForms<T extends Pet>(pets: T[]): Promise<T[]> {
  const index = await formsIndex().catch(() => ({} as Record<string, Form>));
  return pets.map((p) => (index[p.id] && FORMS[index[p.id]] ? { ...p, form: index[p.id] } : p));
}
