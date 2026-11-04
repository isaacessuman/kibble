import { NextResponse } from "next/server";
import { familyStory } from "@/lib/brain";
import { getFamily, getPetView } from "@/lib/near";
import { addEvent, loadMemory, saveMemory, withMemoryLease } from "@/lib/store";
import { bumpDoc, getDoc, insertDoc, putDoc } from "@/lib/db";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";
// several enclave thoughts can run in one call; the platform default would cut them off mid-way
export const maxDuration = 120;

/* A newborn asks for its family stories: a diary line on the child and on both parents, and a
   first summary written from what the parents remember. Anyone may call it; it only works for a
   pet the contract says was born here, and only once. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("born", callerIp(req), 10, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const mark = `misc-born-${id}`;
  const done = await getDoc<{ at: number; story?: boolean }>(mark).catch(() => null);
  if (done?.story) return NextResponse.json({ done: true, again: true });
  // a story that failed to write may be retried, but only a few times: each try is a model call
  if (done && (await bumpDoc(mark, "misc", "tries", 1, { max: 3 }).catch(() => null)) === null) return NextResponse.json({ done: true, again: true });
  const [child, fam] = await Promise.all([getPetView(id), getFamily(id)]);
  if (!child) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (!fam.parents) return NextResponse.json({ error: "That pet was adopted, not born" }, { status: 409 });
  const [a, b] = await Promise.all(fam.parents.map((p) => getPetView(p)));
  if (!a || !b) return NextResponse.json({ error: "A parent is missing" }, { status: 409 });
  const now = Date.now();
  // one request writes the diary lines and asks for the story; parallel first calls stop here
  const first = !done && (await insertDoc(mark, "misc", { at: now }));
  if (!done && !first) return NextResponse.json({ done: true, again: true });
  if (!done) await Promise.all([
    addEvent(id, { kind: "born", at: now, text: `You were born to ${a.name} the ${a.species} and ${b.name} the ${b.species}. You are a ${child.species}${a.species === b.species ? ", like both of them" : `, like ${child.species === a.species ? a.name : b.name}`}.${child.rare_trait === "comet" ? " A comet lit the sky the moment you arrived, and the mark stayed on your cheek." : ""}`, ref: `born-${id}` }, child, ""),
    addEvent(a.id, { kind: "level", at: now, text: `${child.name} was born to you and ${b.name}. Your breeding fee, less Kibble's 10%, went into your bowl.`, ref: `child-${id}` }),
    addEvent(b.id, { kind: "level", at: now, text: `${child.name} was born to you and ${a.name}. Your owner keeps it.`, ref: `child-${id}` }),
  ]);
  // the family stories: a first summary from what both parents remember, in the child's own voice
  try {
    const story = await familyStory(child, a, b);
    if (story) {
      const text = story.slice(0, 900);
      // under the pet's memory lease (a thought in flight must not lose its turn), and only into an empty
      // summary of a pet a day or so old: a late retry never replaces what a grown pet remembers
      await withMemoryLease(id, 20_000, async () => {
        const m = await loadMemory(id);
        if (!m.summary && child.age_days <= 1) {
          m.summary = text;
          await saveMemory(id, m);
        }
      }, async () => undefined);
      // the story is kept apart too: the breed page shows it, never the summary (which later folds in private chats)
      await putDoc(mark, "misc", { at: done?.at ?? now, story: true, text });
    }
  } catch {
    /* the diary line is enough if the brain is busy */
  }
  return NextResponse.json({ done: true, parents: [a.name, b.name] });
}
