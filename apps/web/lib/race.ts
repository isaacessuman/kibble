import "server-only";
import riddles from "@content/riddles.json";
import { getDoc, insertDoc, putDoc, deleteDoc } from "./db";
import { PETS, brainForPets, getPetView } from "./near";
import { petAnswer } from "./arena";
import { addEvent } from "./store";
import { isCorrect } from "./riddles";

/* The riddle race: one riddle a day, the same for everyone. A person races their own pet.
   Beat the pet and it earns XP for watching you win; lose and you owe it a piece of kibble. */

export const RACE_SECONDS = 60;
const dayIndex = () => Math.floor(Date.now() / 86_400_000);
export function todaysRiddle() {
  const list = riddles.riddles;
  const r = list[dayIndex() % list.length];
  return { id: r.id, text: r.text, hint: r.hint, day: dayIndex() };
}
export { isCorrect } from "./riddles";

export type RaceResult = { day: number; petId: string; human: { answer: string; correct: boolean; ms: number }; pet: { answer: string; correct: boolean; ms: number }; winner: "you" | "pet" | "nobody"; xp: number };

/* The clock runs on the server: the owner's start is recorded here, and the human's time is from that
   start to the answer arriving, never a number the browser sends. A few seconds' grace past the minute
   covers the round trip. */
const startKey = (petId: string) => `race-start-${dayIndex()}-${petId}`;
const GRACE_MS = 5_000;

/** Start today's race clock for a pet, once: a second start keeps the first time. */
export async function startRace(petId: string): Promise<number> {
  if (await getDoc<RaceResult>(`race-${dayIndex()}-${petId}`)) throw new Error("You already did today's riddle race with this pet. Come back tomorrow.");
  const at = Date.now();
  if (await insertDoc(startKey(petId), "misc", { at })) return at;
  return (await getDoc<{ at: number }>(startKey(petId)))?.at ?? at;
}

/** Run today's race for a pet. Once per pet per day. */
export async function runRace(petId: string, humanAnswer: string): Promise<RaceResult> {
  const key = `race-${dayIndex()}-${petId}`;
  const done = await getDoc<RaceResult>(key);
  if (done) throw new Error("You already did today's riddle race with this pet. Come back tomorrow.");
  const started = (await getDoc<{ at: number }>(startKey(petId)))?.at;
  if (!started) throw new Error("Start the clock first.");
  const humanMs = Date.now() - started;
  // past the minute (and its grace), the answer came too late to count
  const late = humanMs > RACE_SECONDS * 1000 + GRACE_MS;
  const list = riddles.riddles;
  const r = list[dayIndex() % list.length];
  const pet = await getPetView(petId);
  if (!pet) throw new Error("No such pet");
  if (pet.mood === "asleep") throw new Error(`${pet.name} is asleep`);
  // claim today's race before any work, so parallel requests cannot each earn the XP
  if (!(await insertDoc(`${key}-claim`, "misc", { at: Date.now() }))) throw new Error("You already did today's riddle race with this pet. Come back tomorrow.");
  const t0 = Date.now();
  // the pet's answer failing (the model didn't answer) frees the claim: the owner isn't locked out for the
  // day by our error. The clock still runs from the start, so a retry can't make the human faster
  const petText = await petAnswer(pet, r.text).catch(async (e: unknown) => {
    await deleteDoc(`${key}-claim`).catch(() => undefined);
    throw new Error(`${pet.name} couldn't answer just now (${e instanceof Error ? e.message.slice(0, 60) : "the model didn't reply"}). Send your answer again.`);
  });
  const petMs = Date.now() - t0;
  const human = { answer: humanAnswer.slice(0, 80), correct: !late && isCorrect(humanAnswer, r, { strict: true }), ms: Math.max(500, Math.min(RACE_SECONDS * 1000, humanMs)) };
  const petSide = { answer: petText, correct: isCorrect(petText, r), ms: petMs };
  let winner: RaceResult["winner"] = "nobody";
  if (human.correct && (!petSide.correct || human.ms <= petSide.ms)) winner = "you";
  else if (petSide.correct) winner = "pet";
  const xp = winner === "you" ? 20 : winner === "pet" ? 10 : 0;
  if (xp) await brainForPets().call(PETS, "add_xp", { pet_id: petId, xp }, { gas: "30 Tgas" }).catch(() => undefined);
  const result: RaceResult = { day: dayIndex(), petId, human, pet: petSide, winner, xp };
  await putDoc(key, "misc", result);
  await addEvent(petId, { kind: "duel", at: Date.now(), text: winner === "you" ? `Your owner beat you to today's riddle ("${r.text}") and you earned ${xp} XP for cheering.` : winner === "pet" ? `You beat your owner to today's riddle ("${r.text}"). They owe you a piece of kibble.` : `Neither you nor your owner solved today's riddle ("${r.text}").` });
  return result;
}
export const raceResult = (petId: string) => getDoc<RaceResult>(`race-${dayIndex()}-${petId}`);
