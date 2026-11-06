import "server-only";
/* Fight films (Isaac, 6 Nov): every combat duel gets a cinematic replay (up to FILMS_PER_DAY a UTC day). After the arena fights it,
   the duel's record is planned into five key frames and four shots (lib/film-plan.ts); the frames are drawn by
   Meshy's image model from each pet's battle design (public/pets/battle), the shots by Kling 3.0 Pro on the
   Higgsfield API (each shot starts on one frame and ends on the next), and every file is copied into our own
   storage. The duel page plays the shots with the HUD, hit-stops and call-outs (components/fight-film.tsx).
   The record alone decides the duel; a film only shows it.

   A film is a small state machine in the store (`film-<duel>`), advanced one step per call of `filmStep` (the
   duel clock, every two minutes): no request waits on a render. Off unless FIGHT_FILMS=1 and both keys are set;
   at most FILMS_PER_DAY films are started a UTC day, and each frame or shot is tried at most twice. */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDoc, insertDoc, putDoc } from "./db";
import { filmPlan, type FilmPlan } from "./film-plan";
import { fight, type Fighter } from "./fight";

const MESHY = "https://api.meshy.ai/openapi";
const HIGGS = "https://api.higgsfield.ai";
const KLING = "kling-video/v3.0/pro/image-to-video";
const BUCKET = "films";
const TRIES = 2;
// about $1.70 of Higgsfield per film: 3 a day keeps 11–20 Nov inside the $45 funded (Isaac, 6 Nov)
export const FILMS_PER_DAY = Number(process.env.FILMS_PER_DAY ?? 3);

export type Film = {
  duelId: number;
  status: "frames" | "shots" | "done" | "failed";
  createdAt: number;
  updatedAt: number;
  plan: FilmPlan;
  names: [string, string];
  species: [string, string];
  frames: Array<{ task?: string; url?: string; tries: number }>;
  shots: Array<{ request?: string; url?: string; tries: number }>;
  error?: string;
};

const filmKey = (duelId: number) => `film-${duelId}`;
/** The films still being made, so the clock reads a handful of docs rather than scanning the store. */
const ACTIVE = "misc-films-active";
async function setActive(duelId: number, on: boolean) {
  const have = (await getDoc<number[]>(ACTIVE).catch(() => null)) ?? [];
  const next = on ? [...new Set([...have, duelId])] : have.filter((d) => d !== duelId);
  await putDoc(ACTIVE, "misc", next.slice(-20));
}
export const readFilm = (duelId: number) => getDoc<Film>(filmKey(duelId));
export const filmsOn = () => process.env.FIGHT_FILMS === "1" && !!process.env.MESHY_API_KEY && !!process.env.HIGGSFIELD_API_KEY;

/** Queue a film for a fought combat duel, if films are on and today's allowance isn't used. Idempotent. */
export async function queueFilm(input: { duelId: number; names: [string, string]; fighters: [Fighter, Fighter]; seed: string; rules: number }, now = Date.now()): Promise<string> {
  if (!filmsOn()) return "films are off";
  if (await readFilm(input.duelId)) return "already queued";
  const day = new Date(now).toISOString().slice(0, 10);
  let slot = -1;
  for (let i = 0; i < FILMS_PER_DAY; i++) if (await insertDoc(`misc-film-day-${day}-${i}`, "misc", { duelId: input.duelId, at: now }).catch(() => false)) { slot = i; break; }
  if (slot < 0) return "today's film is already made";
  const bout = fight(input.fighters[0], input.fighters[1], input.seed, input.rules);
  const plan = filmPlan({ name: input.names[0], fighter: input.fighters[0] }, { name: input.names[1], fighter: input.fighters[1] }, bout);
  const film: Film = {
    duelId: input.duelId, status: "frames", createdAt: now, updatedAt: now, plan, names: input.names,
    species: [input.fighters[0].species, input.fighters[1].species],
    frames: plan.frames.map(() => ({ tries: 0 })), shots: plan.shots.map(() => ({ tries: 0 })),
  };
  if (!(await insertDoc(filmKey(input.duelId), "misc", film).catch(() => false))) return "already queued";
  await setActive(input.duelId, true);
  return `film queued for duel #${input.duelId}`;
}

// ---------------------------------------------------------------- providers

async function meshy<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${MESHY}${path}`, { method, headers: { Authorization: `Bearer ${process.env.MESHY_API_KEY}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  if (!r.ok) throw new Error(`meshy ${r.status} ${(await r.text()).slice(0, 160)}`);
  return (await r.json()) as T;
}
async function higgs<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${HIGGS}${path}`, { method, headers: { Authorization: `Key ${process.env.HIGGSFIELD_API_KEY}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  if (!r.ok) throw new Error(`higgsfield ${r.status} ${(await r.text()).slice(0, 160)}`);
  return (await r.json()) as T;
}
/** The first https URL in a provider's answer whose path ends in one of `exts` (their shapes vary by model). */
export function firstUrl(x: unknown, exts: string[]): string | undefined {
  if (typeof x === "string") return /^https:\/\//.test(x) && exts.some((e) => x.split("?")[0].toLowerCase().endsWith(e)) ? x : undefined;
  if (Array.isArray(x)) for (const v of x) { const u = firstUrl(v, exts); if (u) return u; }
  else if (x && typeof x === "object") for (const v of Object.values(x)) { const u = firstUrl(v, exts); if (u) return u; }
  return undefined;
}
const requestId = (x: Record<string, unknown>): string | undefined => (x.request_id ?? x.id ?? (x.request as Record<string, unknown> | undefined)?.id) as string | undefined;
const statusOf = (x: Record<string, unknown>) => String(x.status ?? "").toLowerCase();

/** Copy a provider's file into our public storage (their links expire within days). */
async function keep(url: string, name: string, type: string): Promise<string> {
  const B = process.env.SUPABASE_URL?.replace(/\/$/, ""), K = process.env.SUPABASE_SERVICE_KEY ?? "";
  if (!B || !K) throw new Error("file storage is not configured");
  const auth = { apikey: K, Authorization: `Bearer ${K}` };
  await fetch(`${B}/storage/v1/bucket`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }) }).catch(() => undefined);
  const file = await fetch(url, { cache: "no-store" });
  if (!file.ok) throw new Error(`download ${file.status}`);
  const up = await fetch(`${B}/storage/v1/object/${BUCKET}/${name}`, { method: "POST", headers: { ...auth, "Content-Type": type, "x-upsert": "true", "cache-control": "31536000" }, body: Buffer.from(await file.arrayBuffer()) });
  if (!up.ok) throw new Error(`storage ${up.status}`);
  return `${B}/storage/v1/object/public/${BUCKET}/${name}`;
}

// ---------------------------------------------------------------- the state machine

/** A pet's battle design for the image model: the file itself when the app has it on disk (local runs, where the
    site may not have it yet), else its public address. */
async function designRef(species: string): Promise<string> {
  const safe = /^[a-z]+$/.test(species) ? species : "blob";
  // the app's folder or the repo's (next start may run from either)
  for (const dir of [process.cwd(), join(process.cwd(), "apps", "web")]) {
    try {
      const b = await readFile(join(dir, "public", "pets", "battle", `${safe}.webp`));
      return `data:image/webp;base64,${b.toString("base64")}`;
    } catch { /* try the next */ }
  }
  return `${site()}/pets/battle/${safe}.webp`;
}
const site = () => (process.env.URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? "https://playkibble.com").replace(/\/$/, "");

/** Advance every unfinished film by one step (at most a few calls each). Returns what happened. */
export async function filmStep(now = Date.now()): Promise<string[]> {
  if (!filmsOn()) return ["films are off"];
  const notes: string[] = [];
  const ids = (await getDoc<number[]>(ACTIVE).catch(() => null)) ?? [];
  for (const id of ids.slice(0, 3)) {
    const f = await readFilm(id);
    if (!f || f.status === "done" || f.status === "failed") { await setActive(id, false); continue; }
    try {
      notes.push(await advance(f, now));
    } catch (e) {
      notes.push(`film #${f.duelId}: ${e instanceof Error ? e.message.slice(0, 120) : "failed"}`);
    }
  }
  return notes.length ? notes : ["no film in progress"];
}

async function advance(f: Film, now: number): Promise<string> {
  const save = async () => { f.updatedAt = now; await putDoc(filmKey(f.duelId), "misc", f); if (f.status === "done" || f.status === "failed") await setActive(f.duelId, false); };
  const fail = async (why: string) => { f.status = "failed"; f.error = why; await save(); return `film #${f.duelId} failed: ${why}`; };
  if (f.status === "frames") {
    const designs = await Promise.all(f.species.map(designRef));
    // the face-off first; every other frame is drawn with it as the scene reference, so the arena stays the same
    const order = [0, 1, 2, 3, 4];
    for (const i of order) {
      const fr = f.frames[i];
      if (fr.url) continue;
      if (i > 0 && !f.frames[0].url) break;
      if (!fr.task) {
        if (fr.tries >= TRIES) return fail(`frame ${i} could not be drawn`);
        fr.tries += 1;
        const refs = i === 0 ? designs : [...designs, f.frames[0].url!];
        const prompt = i === 0 ? f.plan.frames[i] : `${f.plan.frames[i]} The third reference image is the scene: keep its arena, lighting and camera exactly.`;
        const t = await meshy<{ result: string }>("POST", "/v1/image-to-image", { ai_model: "nano-banana-pro", prompt, reference_image_urls: refs, aspect_ratio: "16:9" });
        fr.task = t.result;
        await save();
        if (i === 0) return `film #${f.duelId}: drawing the face-off`;
        continue;
      }
      const t = await meshy<Record<string, unknown>>("GET", `/v1/image-to-image/${fr.task}`);
      const st = statusOf(t);
      if (st === "succeeded") {
        const url = firstUrl(t.image_urls ?? t, [".png", ".jpg", ".jpeg", ".webp"]);
        if (!url) return fail(`frame ${i} came back without an image`);
        fr.url = await keep(url, `duel-${f.duelId}/frame-${i}.png`, "image/png");
        await save();
      } else if (st === "failed" || st === "canceled" || st === "expired") {
        fr.task = undefined;
        await save();
      } else if (i === 0) {
        return `film #${f.duelId}: face-off still drawing`;
      }
    }
    if (f.frames.every((x) => x.url)) {
      f.status = "shots";
      await save();
      return `film #${f.duelId}: frames ready`;
    }
    return `film #${f.duelId}: frames ${f.frames.filter((x) => x.url).length}/5`;
  }
  // shots: each from one frame to the next
  for (let i = 0; i < f.shots.length; i++) {
    const sh = f.shots[i];
    if (sh.url) continue;
    if (!sh.request) {
      if (sh.tries >= TRIES) return fail(`shot ${i + 1} could not be rendered`);
      sh.tries += 1;
      const r = await higgs<Record<string, unknown>>("POST", `/${KLING}`, { image_url: f.frames[i].url, last_image_url: f.frames[i + 1].url, prompt: f.plan.shots[i], duration: 5, sound: "on", cfg_scale: 0.5 });
      sh.request = requestId(r);
      if (!sh.request) return fail(`shot ${i + 1}: no request id (${JSON.stringify(r).slice(0, 120)})`);
      await save();
      continue;
    }
    const s = await higgs<Record<string, unknown>>("GET", `/requests/${sh.request}/status`);
    const st = statusOf(s);
    if (st === "completed" || st === "succeeded") {
      const url = firstUrl(s, [".mp4", ".mov", ".webm"]);
      if (!url) return fail(`shot ${i + 1} came back without a video`);
      sh.url = await keep(url, `duel-${f.duelId}/shot-${i + 1}.mp4`, "video/mp4");
      await save();
    } else if (st === "failed" || st === "canceled" || st === "nsfw" || st === "error") {
      sh.request = undefined;
      await save();
    }
  }
  if (f.shots.every((x) => x.url)) {
    f.status = "done";
    await save();
    return `film #${f.duelId}: done`;
  }
  return `film #${f.duelId}: shots ${f.shots.filter((x) => x.url).length}/4`;
}
