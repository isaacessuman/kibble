import "server-only";
import riddles from "@content/riddles.json";
import { getDoc, insertDoc, putDoc } from "./db";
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

/** Run today's race for a pet. Once per pet per day. */
export async function runRace(petId: string, humanAnswer: string, humanMs: number): Promise<RaceResult> {
  const key = `race-${dayIndex()}-${petId}`;
  const done = await getDoc<RaceResult>(key);
  if (done) throw new Error("You already raced this pet today. Come back tomorrow.");
  const list = riddles.riddles;
  const r = list[dayIndex() % list.length];
  const pet = await getPetView(petId);
  if (!pet) throw new Error("No such pet");
  if (pet.mood === "asleep") throw new Error(`${pet.name} is asleep`);
  // claim today's race before any work, so parallel requests cannot each earn the XP
  if (!(await insertDoc(`${key}-claim`, "misc", { at: Date.now() }))) throw new Error("You already raced this pet today. Come back tomorrow.");
  const t0 = Date.now();
  const petText = await petAnswer(pet, r.text);
  const petMs = Date.now() - t0;
  const human = { answer: humanAnswer.slice(0, 80), correct: isCorrect(humanAnswer, r, { strict: true }), ms: Math.max(500, Math.min(RACE_SECONDS * 1000, humanMs)) };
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
