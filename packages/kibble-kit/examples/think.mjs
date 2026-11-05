// One verified thought for a Kibble pet, from the command line, charged the way the pets contract requires
// since 4 Nov: only after the enclave's signature checks out, at the price the contract sets for the pet's
// level, with the receipt, the chat id, the request hash (prompt_root) and the signature's parts, which the
// contract checks itself with ecrecover.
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
// the model for each brain size is on chain as a prompt block ("model:small" | "model:medium" | "model:large")
const tier = pet.level >= 10 ? "large" : pet.level >= 5 ? "medium" : "small";
const model = blocks[`model:${tier}`];
if (!model) throw new Error(`No model:${tier} block on chain`);
const memory = { summary: "", messages: [], events: [], tricks: [] }; // bring your own store
const out = await think({
  cloud,
  model,
  pet: { name: pet.name, species: pet.species, personality_id: pet.personality_id, kibble: pet.kibble, balanceText: `${Number(BigInt(pet.balance) / 10n ** 18n) / 1e6} NEAR`, mood: pet.mood, age_days: pet.age_days, level: pet.level },
  memory,
  text,
  blocks,
  commit: async () => {}, // charge below, once the signature is checked
});
console.log(out.reply);
if (!out.signature.verified || !out.charge) {
  console.log("Not proven, so not charged:", out.signature.reason ?? "no signature yet");
} else {
  const cost = await reader.view(PETS, "thought_price_of", { level: pet.level });
  const { receipt, ...signed } = out.charge;
  await brain.call(PETS, "charge_inference", { pet_id: petId, cost, memory_root: out.memoryRoot, prompt_root: out.promptRoot, receipt, chat_id: out.chatId, thinker: null, memory_cid: null, ...signed }, { gas: "60 Tgas" });
  console.log({ charged: cost, receipt: receipt.slice(0, 16), enclave: out.signature.signing_address, promptRoot: out.promptRoot.slice(0, 16), memoryRoot: out.memoryRoot.slice(0, 16) });
}
