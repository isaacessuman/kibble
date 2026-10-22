// One verified thought for a Kibble pet, from the command line.
// Needs NEAR_AI_API_KEY and BRAIN_PETS_KEY in the environment (the brain's restricted key for pets.kibble.near).
//   node examples/think.mjs 2 "Hello, who are you?"
import { InMemoryKeyStore, Near } from "near-kit";
import { think } from "../dist/index.js";

const [petId = "2", text = "Hello"] = process.argv.slice(2);
const PETS = "pets.kibble.near";
const BRAIN = "brain.kibble.near";
const cloud = { apiKey: process.env.NEAR_AI_API_KEY };
const reader = new Near({ network: "mainnet" });
const brain = new Near({ network: "mainnet", keyStore: new InMemoryKeyStore({ [BRAIN]: process.env.BRAIN_PETS_KEY }), defaultSignerId: BRAIN });

const pet = await reader.view(PETS, "get_pet", { pet_id: petId });
const blocks = Object.fromEntries(await reader.view(PETS, "prompts", {}));
const memory = { summary: "", messages: [], events: [], tricks: [] }; // bring your own store
const out = await think({
  cloud,
  model: pet.level >= 10 ? "qwen/qwen3.5-397b-a17b" : pet.level >= 5 ? "Qwen/Qwen3.6-35B-A3B-FP8" : "Qwen/Qwen3.8-27B",
  pet: { name: pet.name, species: pet.species, personality_id: pet.personality_id, kibble: pet.kibble, balanceText: `${Number(BigInt(pet.balance) / 10n ** 18n) / 1e6} NEAR`, mood: pet.mood, age_days: pet.age_days, level: pet.level },
  memory,
  text,
  blocks,
  commit: async ({ memoryRoot, promptRoot }) => {
    await brain.call(PETS, "charge_inference", { pet_id: petId, cost: "800000000000000000000", memory_root: memoryRoot, prompt_root: promptRoot }, { gas: "30 Tgas" });
  },
});
console.log(out.reply);
console.log({ verified: out.signature.verified, enclave: out.signature.signing_address, promptRoot: out.promptRoot.slice(0, 16), memoryRoot: out.memoryRoot.slice(0, 16) });
