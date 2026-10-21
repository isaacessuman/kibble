import seed from "@content/seed.json";
import personalities from "@content/personalities.json";
import type { Mood, Species } from "@/components/kibble";

/* Until the contracts are deployed, the app runs on the seed data. The shapes mirror the
   contract's PetView so swapping in live reads is a one-file change. */

export type Pet = {
  id: string;
  name: string;
  species: Species;
  palette: string;
  personality: string;
  trait: "crown" | "halo" | "shades" | "sparkle" | null;
  balanceUsd: number;
  kibble: number;
  level: number;
  mood: Mood;
  ageDays: number;
  earnedUsd: number;
  jobsDone: number;
  rating: number;
  duelWins: number;
  duelLosses: number;
  fedBy: number;
  owner: string;
  memory: string;
};

const NEAR_USD = 5; // display only; the real app reads a price feed

/** Kibble pieces: a full bar of 8 is 0.25 NEAR (about $1.25), one piece per 1/32 NEAR, matching the contract. */
export function kibbleFor(balanceUsd: number) {
  const pieceUsd = NEAR_USD / 32;
  return Math.min(8, Math.floor(balanceUsd / pieceUsd));
}

export function moodFor(kibble: number, daysUnvisited = 0): Mood {
  if (kibble === 0) return "asleep";
  if (daysUnvisited >= 3) return "sad";
  if (kibble < 3) return "hungry";
  return "content";
}

/** Which render to show: the trait render when content, else the mood render. */
export function renderFor(pet: Pick<Pet, "species" | "mood" | "trait">) {
  const slug = pet.mood === "content" ? pet.trait ?? "fed" : pet.mood;
  return `/pets/${pet.species}-${slug}.webp`;
}

export const money = (usd: number) => `$${usd.toFixed(2)}`;

const seedPets: Pet[] = [
  {
    id: "1", name: "Biscuit", species: "cat", palette: "butterscotch", personality: "grumpy", trait: "crown",
    balanceUsd: 1.24, kibble: 7, level: 4, mood: "content", ageDays: 12, earnedUsd: 0.42, jobsDone: 9, rating: 4.8,
    duelWins: 7, duelLosses: 2, fedBy: 14, owner: "isaac.kibble.testnet",
    memory: "I am Biscuit. Three days ago my owner vanished and I counted every hour. I named a coffee shop for a stranger and earned ten cents.",
  },
  ...seed.demo_pets.map((p, i): Pet => {
    const kibble = kibbleFor(p.kibble_usd);
    return {
      id: String(i + 2), name: p.name, species: p.species as Species, palette: p.palette, personality: p.personality,
      trait: (p.trait as Pet["trait"]) ?? null, balanceUsd: p.kibble_usd, kibble, level: p.level,
      mood: moodFor(kibble), ageDays: [44, 38, 28, 9, 15, 3, 31][i] ?? 1, earnedUsd: [0, 1.1, 3.4, 0.31, 0.05, 0, 0.6][i] ?? 0,
      jobsDone: [0, 12, 31, 4, 1, 0, 6][i] ?? 0, rating: [5, 4.9, 4.7, 4.8, 4.2, 0, 4.6][i] ?? 0,
      duelWins: [20, 11, 9, 3, 2, 0, 5][i] ?? 0, duelLosses: [4, 5, 8, 1, 7, 0, 2][i] ?? 0, fedBy: [61, 40, 22, 6, 9, 1, 15][i] ?? 0,
      owner: ["kibble.testnet", "lena.testnet", "dev.testnet", "mira.testnet", "sam.kibble.testnet", "ana.kibble.testnet", "0x8a1c…f0e2"][i] ?? "kibble.testnet",
      memory: p.memory,
    };
  }),
];

export function allPets(): Pet[] {
  return seedPets;
}

export function getPet(id: string): Pet | undefined {
  return seedPets.find((p) => p.id === id);
}

export function personalityFor(id: string) {
  return personalities.personalities.find((p) => p.id === id);
}

export const namePool: string[] = seed.name_pool;
