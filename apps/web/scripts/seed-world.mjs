// Seed the demo world before judging: put house pets into every state a judge should see
// without waiting. Run from apps/web with the repo .env:
//
//   node --env-file=../../.env scripts/seed-world.mjs status        what every pet looks like now
//   node --env-file=../../.env scripts/seed-world.mjs seed --dry    print the plan, send nothing
//   node --env-file=../../.env scripts/seed-world.mjs seed          do it (about 0.75 NEAR from players.kibble.near)
//   node --env-file=../../.env scripts/seed-world.mjs wake          feed every sleeping pet 0.05 NEAR (before judging)
//
// Operator-only: this uses the players.kibble.near full key from the local .env (house pets). The server never has it;
// it holds a function-call key for accept_duel and the guests.kibble.near sponsor key instead.
// and the brain's function-call keys (fast_forward, deliver). Nothing here can touch a player's pet.
import { InMemoryKeyStore, Near } from "near-kit";

const NETWORK = process.env.NEAR_NETWORK ?? "mainnet";
const PETS = process.env.PETS_CONTRACT ?? "pets.kibble.near";
const ARENA = process.env.ARENA_CONTRACT ?? "arena.kibble.near";
const BRAIN = process.env.BRAIN_ACCOUNT ?? "brain.kibble.near";
const PLAYERS = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
const SITE = process.env.SEED_SITE ?? "https://playkibble.netlify.app";

const [mode = "status", ...flags] = process.argv.slice(2);
const DRY = flags.includes("--dry");

const reader = new Near({ network: NETWORK });
const signer = (account, key, what) => {
  if (!key) throw new Error(`${what} is not set in .env`);
  return new Near({ network: NETWORK, keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account });
};
const players = () => signer(PLAYERS, process.env.PLAYERS_PRIVATE_KEY, "PLAYERS_PRIVATE_KEY");
const brainPets = () => signer(BRAIN, process.env.BRAIN_PETS_KEY, "BRAIN_PETS_KEY");

const yocto = (near) => (BigInt(Math.round(near * 1e6)) * 10n ** 18n).toString();
const toNear = (y) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const pieces = (y) => Math.min(8, Math.floor(toNear(y) * 32));
const mood = (p) => (BigInt(p.balance) === 0n ? "asleep" : pieces(p.balance) < 3 ? "hungry" : "content");
const nowNs = () => BigInt(Date.now()) * 1_000_000n;
const daysUntouched = (p) => Number((nowNs() - BigInt(p.last_active_at)) / (86_400n * 1_000_000_000n));

const view = (contract, method, args = {}) => reader.view(contract, method, args);
const allPets = async () => {
  const total = Number(await view(PETS, "nft_total_supply"));
  const out = [];
  for (let i = 1; i <= total + 5 && out.length < total; i++) {
    const p = await view(PETS, "get_pet", { pet_id: String(i) }).catch(() => null);
    if (p) out.push(p);
  }
  return out;
};
const ownerOf = async (id) => (await view(PETS, "nft_token", { token_id: String(id) }))?.owner_id ?? "";

const log = (...a) => console.log(...a);
/** Put a house pet into the shelter: drain it, then skip the clock three days at a time (the contract's cap). */
async function intoShelter(petId, days = 15) {
  await brainPets().call(PETS, "fast_forward", { pet_id: petId, days: 0, drain: true }, { gas: "30 Tgas" });
  for (let left = days; left > 0; left -= 3) await brainPets().call(PETS, "fast_forward", { pet_id: petId, days: Math.min(3, left), drain: false }, { gas: "30 Tgas" });
}
/** near-kit returns the raw outcome for a call; the contract's return value is base64 JSON in SuccessValue. */
const returned = (outcome) => {
  const v = outcome?.status?.SuccessValue;
  if (!v) return outcome;
  try { return JSON.parse(Buffer.from(v, "base64").toString("utf8")); } catch { return outcome; }
};
const act = async (what, fn) => {
  log(`${DRY ? "would" : "->"} ${what}`);
  if (DRY) return null;
  const r = await fn();
  return r;
};

// ------------------------------------------------------------------ status
async function status() {
  const pets = await allPets();
  const [listings, duels, delivered, openJobs] = await Promise.all([
    view(ARENA, "listings", { limit: 20 }), view(ARENA, "open_duels", { limit: 20 }),
    view(ARENA, "jobs_by_status", { status: "delivered", limit: 20 }), view(ARENA, "jobs_by_status", { status: "open", limit: 20 }),
  ]);
  const listed = new Set(listings.map((l) => l.pet_id));
  log(`${pets.length} pets on ${PETS}`);
  for (const p of pets) {
    const owner = await ownerOf(p.id);
    const tags = [mood(p), `L${p.level}`, `${toNear(p.balance).toFixed(3)} NEAR`, p.rare_trait !== "none" ? p.rare_trait : null, listed.has(p.id) ? "on the market" : null, daysUntouched(p) >= 14 && BigInt(p.balance) === 0n ? "in the shelter" : null].filter(Boolean);
    log(`  #${p.id} ${p.name.padEnd(10)} ${p.species.padEnd(5)} ${owner.padEnd(28)} ${tags.join(" · ")}`);
  }
  log(`open duels: ${duels.map((d) => `#${d.id} ${d.pet_a} vs ${d.pet_b}`).join(", ") || "none"}`);
  log(`jobs open: ${openJobs.map((j) => `#${j.id}`).join(", ") || "none"} · delivered, waiting for a rating: ${delivered.map((j) => `#${j.id} (pet ${j.assigned})`).join(", ") || "none"}`);
  const bal = await reader.getBalance(PLAYERS);
  log(`${PLAYERS}: ${bal} NEAR`);
  return { pets, listings, duels, delivered, openJobs };
}

// ------------------------------------------------------------------ seed
async function seed() {
  const s = await status();
  const house = s.pets.filter((p) => p.id !== "8"); // Mochi stays in the shelter
  const byName = (n) => house.find((p) => p.name.toLowerCase() === n.toLowerCase());
  const owned = async (p) => (await ownerOf(p.id)) === PLAYERS;
  log("\nPlan:");

  // 1. A hungry pet: Crumb, a house pet with one piece of kibble left.
  let crumb = byName("Crumb");
  if (!crumb) {
    const r = await act(`mint Crumb to ${PLAYERS} with 0.3 NEAR (0.1 fee, 0.2 bowl)`, async () => returned(await players().call(PETS, "mint", { name: "Crumb" }, { gas: "60 Tgas", attachedDeposit: "0.3 NEAR" })));
    crumb = r?.id ? r : { id: "new", balance: yocto(0.2) };
  }
  if (crumb.id !== "new" && mood(crumb) !== "hungry") {
    await act(`drain Crumb (#${crumb.id}) with fast_forward, then feed it 0.04 NEAR so it is hungry, not asleep`, async () => {
      await brainPets().call(PETS, "fast_forward", { pet_id: crumb.id, days: 0, drain: true }, { gas: "30 Tgas" });
      await players().call(PETS, "feed", { pet_id: crumb.id }, { gas: "30 Tgas", attachedDeposit: "0.04 NEAR" });
    });
  } else if (crumb.id === "new") log("   (then drain it and feed 0.04 NEAR, once it exists)");

  // 2. Asleep with a dream: Dozer.
  let dozer = byName("Dozer");
  if (!dozer) {
    const r = await act(`mint Dozer to ${PLAYERS} with 0.3 NEAR`, async () => returned(await players().call(PETS, "mint", { name: "Dozer" }, { gas: "60 Tgas", attachedDeposit: "0.3 NEAR" })));
    dozer = r?.id ? r : { id: "new", balance: yocto(0.2) };
  }
  if (dozer.id !== "new" && mood(dozer) !== "asleep") {
    await act(`starve Dozer (#${dozer.id}) with fast_forward(0, drain)`, () => brainPets().call(PETS, "fast_forward", { pet_id: dozer.id, days: 0, drain: true }, { gas: "30 Tgas" }));
  }
  if (dozer.id !== "new") {
    await act(`open ${SITE}/pet/${dozer.id} so the brain writes tonight's dream into the diary`, async () => {
      await fetch(`${SITE}/pet/${dozer.id}`, { headers: { "user-agent": "kibble-seed" } });
      const d = await fetch(`${SITE}/api/pet/${dozer.id}/diary`).then((r) => r.json()).catch(() => null);
      const dream = (d?.events ?? []).find((e) => e.kind === "dream");
      log(dream ? `   dream: "${dream.text.slice(0, 100)}"` : "   no dream yet (it appears on the next visit after the pet falls asleep)");
    });
  } else log("   (then open its page once, so it dreams)");

  // 3. Crowned on the market: Pudding, 1.5 NEAR.
  const pudding = byName("Pudding");
  if (pudding && (await owned(pudding)) && !s.listings.some((l) => l.pet_id === pudding.id)) {
    await act(`list Pudding (#${pudding.id}, crown) for 1.5 NEAR via nft_approve → arena`, () =>
      players().call(PETS, "nft_approve", { token_id: pudding.id, account_id: ARENA, msg: JSON.stringify({ price: yocto(1.5) }) }, { gas: "60 Tgas", attachedDeposit: "0.01 NEAR" }));
  } else log(`   Pudding already on the market, or not a house pet`);

  // 4. An open duel waiting: Judge challenges Biscuit (kibble.near decides whether to accept).
  const judge = byName("Judge"), biscuit = byName("Biscuit");
  if (judge && biscuit && !s.duels.some((d) => d.pet_a === judge.id || d.pet_b === judge.id)) {
    await act(`Judge (#${judge.id}) challenges Biscuit (#${biscuit.id}) for 0.01 NEAR; it waits for Biscuit's owner`, () =>
      players().call(ARENA, "create_duel", { pet_a: judge.id, pet_b: biscuit.id, stake: yocto(0.01) }, { gas: "80 Tgas" }));
  } else log("   an open duel with Judge already exists, or a pet is missing");

  // 5. A delivered job waiting for a rating: players posts, Judge applies and is assigned, the brain delivers.
  if (judge && s.delivered.length === 0) {
    const brief = "Name a small bakery by a harbour that opens before the fishing boats leave.";
    await act(`post a naming job (0.02 NEAR bounty), Judge applies, assign, deliver from the enclave`, async () => {
      const { briefHash } = await fetch(`${SITE}/api/job/post`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "naming", brief }) }).then((r) => r.json());
      const job = returned(await players().call(ARENA, "post_job", { kind: "naming", brief_hash: briefHash }, { gas: "30 Tgas", attachedDeposit: "0.02 NEAR" }));
      const jobId = job.id;
      await players().call(ARENA, "apply", { job_id: jobId, pet_id: judge.id }, { gas: "60 Tgas" });
      // apply checks ownership on the pets contract in a callback; wait until the applicant is recorded
      const until = async (pred, what) => { for (let i = 0; i < 20; i++) { const j = await view(ARENA, "get_job", { job_id: jobId }); if (pred(j)) return j; await new Promise((r) => setTimeout(r, 1500)); } throw new Error(`gave up waiting for ${what}`); };
      await until((j) => j.applicants.includes(judge.id), "the application");
      await players().call(ARENA, "assign", { job_id: jobId, pet_id: judge.id }, { gas: "30 Tgas" });
      await until((j) => j.status === "assigned", "the assignment");
      await new Promise((r) => setTimeout(r, 4000)); // let the site's RPC view catch up
      const out = await fetch(`${SITE}/api/job/deliver`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId }) }).then((r) => r.json());
      log(`   job #${jobId} delivered: "${(out.output ?? out.error ?? "").slice(0, 100)}"`);
    });
  } else log("   a delivered job is already waiting, or Judge is missing");

  log(DRY ? "\nDry run: nothing was sent." : "\nDone. Run `status` to see the world.");
}

// ------------------------------------------------------------------ wake
async function wake() {
  const pets = await allPets();
  for (const p of pets) {
    if (BigInt(p.balance) > 0n) continue;
    if (p.id === "8" || p.name === "Dozer") { log(`leave ${p.name} (#${p.id}) asleep on purpose`); continue; }
    await act(`feed ${p.name} (#${p.id}) 0.05 NEAR so it is awake for the judges`, () => players().call(PETS, "feed", { pet_id: p.id }, { gas: "30 Tgas", attachedDeposit: "0.05 NEAR" }));
  }
  log("every pet that should be awake is awake");
}

const run = { status, seed, wake }[mode];
if (!run) { console.error("mode must be status, seed or wake"); process.exit(1); }
run().catch((e) => { console.error(e.message ?? e); process.exit(1); });
