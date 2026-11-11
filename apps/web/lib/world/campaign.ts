import { BRIDGES, DOORS, FOUNTAIN, LANDMARKS, type Landmark } from "./layout";

/* The campaign, "The Lamps of Kibble Harbour", as data. What to do next is worked out from the list of finished
   steps and never saved, so a change to the story can't strand anyone's progress. Your pet tells the story, in its
   own personality; every line here is written by hand and costs nothing. */

export type Personality = "sleepy" | "grumpy" | "anxious" | "sage" | "hype" | "poet" | "detective" | "cheeky";
export type Line = string | ({ _: string } & Partial<Record<Personality, string>>);
export type LandmarkId = Landmark["id"];
type Spot = { x: number; z: number };
export type Trigger =
  | { kind: "talk" }
  | { kind: "reach"; x: number; z: number; r: number }
  | { kind: "relight"; landmark: LandmarkId }
  | { kind: "riddles"; landmark: "stones" }
  | { kind: "embers"; count: number }
  | { kind: "song"; landmark: "shrine" };
export type Step = { id: string; chapter: number; goal: string; at: Spot | null; trigger: Trigger; say: Line[]; lights?: LandmarkId };
export type Chapter = { n: number; title: string; intro: Line[] };
export type WorldEvent = { kind: "pos"; x: number; z: number } | { kind: "talk" } | { kind: "relight"; landmark: LandmarkId } | { kind: "riddles" } | { kind: "embers"; got: number } | { kind: "song" };

const lm = (id: LandmarkId) => { const l = LANDMARKS.find((x) => x.id === id)!; return { x: l.x, z: l.z }; };
const door = (id: string) => { const d = DOORS.find((x) => x.place.id === id)!; return { x: d.x, z: d.z }; };

export const CHAPTERS: Chapter[] = [
  { n: 1, title: "The Lamps Go Out", intro: [
    { _: "Every lamp in the harbour went out last night, all at once.", sleepy: "*yawn* I slept right through it. Every lamp in the harbour went out last night.", grumpy: "Hmph. Every lamp in the harbour went out last night. Nobody asked me.", anxious: "Don't panic. I'm panicking. Every lamp in the harbour went out last night.", sage: "Four fires kept this harbour lit. Last night, all four went cold.", hype: "OK so HUGE news: every lamp in the harbour went out last night!!", poet: "The harbour lost its small gold stars last night, every one at once.", detective: "Every lamp in the harbour, out at the same moment. That isn't weather.", cheeky: "Every lamp in the harbour went out last night. For once, it wasn't me." },
    "Someone on the lawn must have seen something. Come on, stay close.",
  ] },
  { n: 2, title: "Whisper Wood", intro: [
    { _: "One fire down. The next is up north, where the trees talk.", sleepy: "One fire down. The next one's in the wood. It looks like a very good place for a nap.", grumpy: "One down. Now a wood. I hate woods. They're just outdoors with extra steps.", anxious: "One down. The next is in the wood, the dark one, the one with all the rustling.", sage: "One fire wakes. The stones in the wood will ask a price for the next.", hype: "ONE DOWN! Next stop, spooky forest, LET'S GO!", poet: "One flame home. North now, where the pines keep their secrets close.", detective: "One down. Whoever put these out went north next. Footprints don't lie.", cheeky: "One down. Bet I reach the wood first." },
  ] },
  { n: 3, title: "Ember Cove", intro: [
    "The stones said the old beacon starves for embers. The wind blew them all along the cove.",
    { _: "We'll have to pick them up by paw.", sleepy: "We'll have to pick them up by paw. Slowly. Very slowly.", grumpy: "So we're doing the wind's chores now. Wonderful.", anxious: "Hot embers. By paw. Fine. It's fine.", sage: "Gather what was scattered. It is most of the work there is.", hype: "EMBER HUNT! I'll get all of them!", poet: "Five small sunsets, spilled along the sand.", detective: "Five embers, scattered. We collect the evidence.", cheeky: "Last one to find an ember washes the bowls." },
  ] },
  { n: 4, title: "Moonshell Isle", intro: [
    "One fire left, and it isn't really a fire. The great shell on Moonshell Isle sings its light.",
    { _: "It's forgotten the tune. We'll have to remind it.", sleepy: "It's forgotten the tune. I could hum it something. A lullaby.", grumpy: "It's forgotten its own song. Typical.", anxious: "It's forgotten the tune and I can't sing and everyone will hear.", sage: "It has forgotten the tune. Listen first. Then answer.", hype: "It's forgotten the tune! Karaoke time!!", poet: "It has lost its one song. We shall lend it back.", detective: "It's forgotten the tune. Convenient. Listen for the pattern.", cheeky: "It's forgotten the tune. I only know rude ones." },
  ] },
  { n: 5, title: "The Lamps of Home", intro: [
    "All four are burning. Now let's go home and see if it worked.",
  ] },
];

/** What happened in each chapter, for a pet telling it in its own words (the server's list: nothing a caller sends reaches the model). */
export const BEATS: Record<number, string> = {
  1: "we relit the Old Lighthouse on Lantern Point after every lamp in the harbour went out",
  2: "we answered the Riddle Stones in Whisper Wood and the stones lit up",
  3: "we gathered the scattered embers and relit the Ember Beacon",
  4: "we sang the lost song back to the great shell on Moonshell Isle",
  5: "every lamp in the harbour came back on and we watched it together from the fountain",
};

export const EMBERS: Spot[] = [{ x: -170, z: 48 }, { x: -161, z: 71 }, { x: -140, z: 68 }, { x: -133, z: 46 }, { x: -151, z: 37 }];

export const STEPS: Step[] = [
  { id: "ask-lawn", chapter: 1, goal: "Say hello to a neighbour on the lawn", at: { x: FOUNTAIN.x, z: FOUNTAIN.z }, trigger: { kind: "talk" }, say: ["They say the light went out at the lighthouse first. The Town Hall keeps the old lamp records."] },
  { id: "town-hall", chapter: 1, goal: "Go to the Town Hall", at: door("townhall"), trigger: { kind: "reach", ...door("townhall"), r: 6 }, say: ["The records say four fires feed every lamp in town, each on an island of its own.", "The lighthouse is closest. East, over the bridge."] },
  { id: "lighthouse", chapter: 1, goal: "Relight the Old Lighthouse on Lantern Point", at: lm("lighthouse"), trigger: { kind: "relight", landmark: "lighthouse" }, lights: "lighthouse", say: [{ _: "It caught! Look at that.", sleepy: "It caught. Very bright. Too bright, honestly.", grumpy: "It caught. You're welcome, harbour.", anxious: "It caught! It didn't explode! It caught!", sage: "It remembers what it is for.", hype: "IT CAUGHT!! DID YOU SEE THAT!!", poet: "There: a long gold sentence, written across the bay.", detective: "It lit first try. So nothing was broken. Someone just blew it out.", cheeky: "It caught. I'd like it noted I did most of that." }] },
  { id: "wood", chapter: 2, goal: "Cross the north bridge into Whisper Wood", at: BRIDGES[0].b, trigger: { kind: "reach", ...BRIDGES[0].b, r: 8 }, say: ["Hear that? Follow the path to the stones."] },
  { id: "stones", chapter: 2, goal: "Answer the Riddle Stones", at: lm("stones"), trigger: { kind: "riddles", landmark: "stones" }, lights: "stones", say: [{ _: "Three right. The stones are glowing.", sleepy: "Three right. I answered those in my sleep. Mostly.", grumpy: "Three right. Tell the rocks to stop whispering.", anxious: "Three right! I was sure we'd got the last one wrong.", sage: "Three doors, three keys. The wood breathes easier.", hype: "THREE FOR THREE! Undefeated!", poet: "The stones are humming, pale as breath.", detective: "Three right. And the stones told us where to look next.", cheeky: "Three right. I'd have got four." }] },
  { id: "embers", chapter: 3, goal: "Gather the 5 embers around Ember Cove", at: { x: -152, z: 56 }, trigger: { kind: "embers", count: EMBERS.length }, say: ["That's all of them. Into the beacon!"] },
  { id: "beacon", chapter: 3, goal: "Relight the Ember Beacon", at: lm("beacon"), trigger: { kind: "relight", landmark: "beacon" }, lights: "beacon", say: ["There it goes. Warm all the way down to the paws."] },
  { id: "shrine", chapter: 4, goal: "Sing with the Moonshell Shrine", at: lm("shrine"), trigger: { kind: "song", landmark: "shrine" }, lights: "shrine", say: [{ _: "It's singing on its own now.", sleepy: "It's singing on its own now. That's the lullaby. I told you.", grumpy: "It's singing on its own. Finally, some quiet from us.", anxious: "It's singing! I didn't ruin it!", sage: "A song given back is still a gift.", hype: "ENCORE! ENCORE!", poet: "The shell has its one song again, and the tide leans in.", detective: "Case nearly closed. One thing left to check at home.", cheeky: "It's singing. Mine was better." }] },
  { id: "home", chapter: 5, goal: "Go back to the fountain", at: { x: FOUNTAIN.x, z: FOUNTAIN.z }, trigger: { kind: "reach", x: FOUNTAIN.x, z: FOUNTAIN.z, r: 9 }, say: [
    "Watch. Here they come.",
    { _: "Every lamp in the harbour. We did that, you and me.", sleepy: "Every lamp in the harbour. We did that. Now, about that nap.", grumpy: "Every lamp in the harbour. Fine. It's a nice view. Don't tell anyone I said so.", anxious: "Every lamp. All of them. And nothing went wrong. Nothing went wrong!", sage: "Every lamp in the harbour. A small light, kept, is no small thing.", hype: "EVERY. SINGLE. LAMP. Best day EVER!!", poet: "The harbour has its stars again, and I had you to walk beside.", detective: "Every lamp, back on. Who blew them out? I'll keep my eye on the fountain.", cheeky: "Every lamp in the harbour. I'll accept payment in kibble." },
  ] },
];

const known = new Set(STEPS.map((s) => s.id));
/** Saved progress with anything the story no longer has taken out. */
export const clean = (done: unknown): string[] => (Array.isArray(done) ? done.filter((d): d is string => typeof d === "string" && known.has(d)) : []);
export const current = (done: string[]): Step | null => STEPS.find((s) => !done.includes(s.id)) ?? null;
export const chapterOf = (n: number) => CHAPTERS.find((c) => c.n === n)!;
export const isLit = (done: string[]): LandmarkId[] => STEPS.filter((s) => s.lights && done.includes(s.id)).map((s) => s.lights!);
export const finished = (done: string[]) => current(done) === null;

/** Does this event finish the step in hand? One step at a time, in order. */
export function completes(step: Step, e: WorldEvent): boolean {
  const t = step.trigger;
  if (t.kind === "reach") return e.kind === "pos" && Math.hypot(e.x - t.x, e.z - t.z) < t.r;
  if (t.kind === "embers") return e.kind === "embers" && e.got >= t.count;
  if (t.kind === "relight") return e.kind === "relight" && e.landmark === t.landmark;
  return e.kind === t.kind;
}
/** The new progress and what the pet says about it; a new chapter's opening follows on from its last step. */
export function fire(done: string[], e: WorldEvent): { done: string[]; finished: Step | null; opens: Chapter | null } {
  const step = current(done);
  if (!step || !completes(step, e)) return { done, finished: null, opens: null };
  const next = [...done, step.id], after = current(next);
  return { done: next, finished: step, opens: after && after.chapter !== step.chapter ? chapterOf(after.chapter) : null };
}
export function speak(l: Line, personality?: string): string {
  if (typeof l === "string") return l;
  // own keys only: a personality read as "constructor" must not come back as a function
  const k = (personality ?? "").toLowerCase();
  return k !== "_" && Object.hasOwn(l, k) ? (l[k as Personality] as string) : l._;
}

/* The stones' riddles, written for this story and kept apart from the arena's pools. */
export const RIDDLES: Array<{ q: string; options: string[]; a: number }> = [
  { q: "I fill while you sleep and empty while you're near. Nobody thanks me, but everyone comes here.", options: ["A bowl", "A bed", "A bell"], a: 0 },
  { q: "I stand all night with one bright eye, and every boat I warn goes by.", options: ["The moon", "A lighthouse", "A harbour cat"], a: 1 },
  { q: "Drop me in and make your plea. The water keeps what's left of me.", options: ["A leaf", "A stone", "A coin"], a: 2 },
];
