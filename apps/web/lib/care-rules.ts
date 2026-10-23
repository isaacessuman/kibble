/* The rules of growing up, kept free of server code so the pet page and the tests share them.
   At level 5 a pet becomes one of four forms, read from its whole life:
   - Champion: five or more duel wins, and more wins than losses;
   - Social: fed by five or more different people;
   - Cherished: two or fewer hungry or asleep days;
   - Scrappy: everyone else, the ones who had lean days and pulled through. */

export type Form = "cherished" | "champion" | "social" | "scrappy";
export type CareDay = { day: string; state: "both" | "fed" | "talked" | "hungry" | "asleep" | "quiet"; care: boolean; hungry: boolean; asleep: boolean };
export type CareRecord = { born: number; age: number; days: CareDay[]; daysFed: number; daysCared: number; longestStreak: number; hungryDays: number; asleepDays: number };

export const FORMS: Record<Form, { name: string; rule: string; color: string; line: string }> = {
  cherished: { name: "Cherished", rule: "Fed on time, almost never hungry.", color: "#a3245a", line: "You grew up Cherished: your owner almost never let you go hungry, and you are warm and trusting because of it." },
  champion: { name: "Champion", rule: "Won five or more riddle duels, more wins than losses.", color: "#8a5a00", line: "You grew up a Champion: you won your riddle duels, and you carry yourself like it." },
  social: { name: "Social", rule: "Fed by five or more different people.", color: "#156f50", line: "You grew up Social: half the town has fed you, and you know everyone by name." },
  scrappy: { name: "Scrappy", rule: "Had lean days and pulled through.", color: "#2f4c9a", line: "You grew up Scrappy: you had lean, hungry days and pulled through them, and you do not give up easily." },
};

export const CHERISHED_MAX_MISSES = 2;

export function formFor(pet: { duelWins: number; duelLosses: number; fedBy: number }, record: Pick<CareRecord, "hungryDays" | "asleepDays">): Form {
  if (pet.duelWins >= 5 && pet.duelWins > pet.duelLosses) return "champion";
  if (pet.fedBy >= 5) return "social";
  if (record.hungryDays + record.asleepDays <= CHERISHED_MAX_MISSES) return "cherished";
  return "scrappy";
}

/** The daily round's notes to the town board live in the diary as "fed" events; they are hunger, not food. */
export const isHungerNote = (text: string) => /^Your bowl was getting low|^It had been quiet for days/.test(text);
