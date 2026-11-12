#!/usr/bin/env node
/* pnpm verify: check Kibble's claims against NEAR mainnet yourself. Read-only, no keys, no account.
   It asks the chain (public RPC) and the public riddle-pool pages, and prints ✓ / ✗ / ℹ per claim:
   - the code deployed on each contract is the release recorded in docs/releases.json (and, if you built
     the contracts here, that your build is that code);
   - every contract holds at least what it owes (bowls, stakes, escrows, the backer pool);
   - every settled riddle market's verdict was signed by the enclave the contract pinned for it;
   - every riddle drawn on chain came from its committed pool, at the pick the block's randomness gave;
   - every Sunday decided on chain names the champion of its committed bracket;
   - the arena's duel riddle pools are the published bank, and every drawn duel's riddle is the leaf at
     the pick its block's randomness gave (and the one the duel settled with);
   - every judged duel (30 Oct rule) was read in the order its seed set, and its winner follows from the
     judge's signed flags and, when both pets were right, the seed's tie-break; a sudden-death duel (31 Oct)
     the same for every round, each drawn on chain with its own seed, and its winner from the rounds; a rule-7
     duel tied in all three (7 Nov) the same for its estimate round: each pet's own question from the seed,
     its leaf, both signed answers, and the winner from the numbers read off them;
   - which admin rulings are announced and waiting, and which keys can still upgrade a contract.
   Usage: pnpm verify            (or: node apps/web/scripts/verify.mjs --site https://playkibble.com)
          pnpm verify --readme   also writes the result into README.md's verify line (only when nothing failed) */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { recoverMessageAddress } from "viem";

const RPC = process.env.NEAR_RPC ?? "https://rpc.mainnet.fastnear.com";
const SITE = (process.argv.includes("--site") ? process.argv[process.argv.indexOf("--site") + 1] : null) ?? "https://playkibble.com";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PETS = "pets.kibble.near", ARENA = "arena.kibble.near", ODDS = "odds.kibble.near", MARKET = "market.kibble.near", LOTTERY = "lottery.kibble.near";

let fails = 0, passes = 0;
const ok = (m) => { passes++; console.log(`✓ ${m}`); };
const bad = (m) => { fails++; console.log(`✗ ${m}`); };
const info = (m) => console.log(`ℹ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (y) => (Number(BigInt(y) / 10n ** 18n) / 1e6).toFixed(3);

async function rpc(params) {
  for (let k = 0; k < 6; k++) {
    const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params }) });
    const j = await r.json().catch(() => ({}));
    if (j.result) { await sleep(250); return j.result; }
    const msg = JSON.stringify(j.error ?? j).slice(0, 200);
    if (/429|Rate limit|TOO_MANY/i.test(msg)) { await sleep(2000 * (k + 1)); continue; }
    throw new Error(msg);
  }
  throw new Error("RPC rate limit");
}
const view = async (account, method, args = {}) => {
  const r = await rpc({ request_type: "call_function", finality: "final", account_id: account, method_name: method, args_base64: Buffer.from(JSON.stringify(args)).toString("base64") });
  return JSON.parse(Buffer.from(r.result).toString("utf8"));
};
const tryView = (a, m, args) => view(a, m, args).catch(() => undefined);

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const base58 = (buf) => { let n = BigInt("0x" + buf.toString("hex")), s = ""; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } return s; };
const sha = (b) => createHash("sha256").update(b).digest();

// --- the riddle-pool maths, the same as contracts/odds/src/draw.rs and apps/web/lib/riddle-pool-math.ts
const lp = (x) => `${Buffer.byteLength(x, "utf8")}:${x}`;
const pre3 = (r) => `riddle3:${lp(r.id)}${lp(r.text)}${lp(r.answer)}${r.accepted.length}:${r.accepted.map(lp).join("")}${lp(r.salt)}`;
const leaf = (r) => sha(Buffer.concat([Buffer.from([0]), Buffer.from(pre3(r), "utf8")]));
const node = (l, r) => sha(Buffer.concat([Buffer.from([1]), l, r]));
function root(leaves) { let lv = leaves; while (lv.length > 1) { const nx = []; for (let i = 0; i < lv.length; i += 2) nx.push(i + 1 < lv.length ? node(lv[i], lv[i + 1]) : lv[i]); lv = nx; } return (lv[0] ?? Buffer.alloc(32)).toString("hex"); }
function merkle(r, index, size, proof, rootHex) {
  if (index >= size) return false;
  let h = leaf(r), i = index, n = size, k = 0;
  while (n > 1) {
    if (!(i === n - 1 && n % 2 === 1)) { const s = proof[k++]; if (!s || !/^[0-9a-f]{64}$/.test(s)) return false; h = i % 2 === 0 ? node(h, Buffer.from(s, "hex")) : node(Buffer.from(s, "hex"), h); }
    i = Math.floor(i / 2); n = Math.ceil(n / 2);
  }
  return k === proof.length && h.toString("hex") === rootHex;
}
function picks(seedHex, p) {
  const seed = Buffer.from(seedHex, "hex"), out = [];
  p.plan.forEach((pool, k) => {
    const size = p.sizes[pool], used = p.plan.slice(0, k).map((q, j) => (q === pool ? out[j] : -1)).filter((x) => x >= 0);
    for (let j = 0; ; j++) { const b = Buffer.alloc(seed.length + 8); seed.copy(b); b.writeUInt32BE(k, seed.length); b.writeUInt32BE(j, seed.length + 4); const c = Number(sha(b).readBigUInt64BE(0) % BigInt(size)); if (!used.includes(c) || used.length >= size) { out.push(c); break; } }
  });
  return out;
}

async function codeHashes() {
  console.log("\n— Contract code");
  const releases = existsSync(`${ROOT}docs/releases.json`) ? JSON.parse(readFileSync(`${ROOT}docs/releases.json`, "utf8")) : {};
  for (const [account, name] of [[PETS, "kibble_pets"], [ARENA, "kibble_arena"], [ODDS, "kibble_odds"], [MARKET, "kibble_market"], [LOTTERY, "kibble_lottery"]]) {
    const live = (await rpc({ request_type: "view_code", finality: "final", account_id: account }).catch(() => null))?.hash;
    if (!live) { info(`${account} has no code yet`); continue; }
    const rel = releases[account];
    if (rel?.code_hash === live) ok(`${account} runs release ${rel.release} (code ${live.slice(0, 10)}…)`);
    else bad(`${account} runs ${live.slice(0, 10)}…, not the release in docs/releases.json (${rel?.code_hash?.slice(0, 10) ?? "none"}…)`);
    const wasm = `${ROOT}target/near/${name}/${name}.wasm`;
    if (existsSync(wasm)) {
      const mine = base58(sha(readFileSync(wasm)));
      if (mine === live) ok(`your build of ${name} is exactly the code on chain`);
      else info(`your local build of ${name} (${mine.slice(0, 10)}…) differs from the chain: build reproducibly (cargo near build reproducible-wasm) at the release's commit to compare`);
    }
  }
}

async function solvency() {
  console.log("\n— Money held vs money owed");
  for (const account of [PETS, ARENA]) {
    const acct = await rpc({ request_type: "view_account", finality: "final", account_id: account });
    const free = BigInt(acct.amount) - BigInt(acct.storage_usage) * 10n ** 19n;
    const owed = BigInt(await view(account, "owed"));
    if (free >= owed) ok(`${account} holds ${near(free.toString())} NEAR beyond storage for ${near(owed.toString())} NEAR it owes`);
    else bad(`${account} holds ${near(free.toString())} NEAR beyond storage but owes ${near(owed.toString())}`);
  }
  const s = await tryView(ODDS, "solvency");
  if (s) { const [owed, held] = s.map(BigInt); held >= owed ? ok(`${ODDS} holds ${near(held.toString())} NEAR beyond storage for ${near(owed.toString())} NEAR it owes (pool, markets, fees, bonds, referrals)`) : bad(`${ODDS} holds ${near(held.toString())} but owes ${near(owed.toString())}`); }
  else info(`${ODDS} has no solvency view yet (it arrives with the next odds release)`);
  // the market holds buyers' offers and sales in flight (escrow); its fees are its own
  const m = await tryView(MARKET, "stats");
  if (m) {
    const acct = await rpc({ request_type: "view_account", finality: "final", account_id: MARKET });
    const free = BigInt(acct.amount) - BigInt(acct.storage_usage) * 10n ** 19n;
    const escrow = BigInt(m.escrow);
    free >= escrow ? ok(`${MARKET} holds ${near(free.toString())} NEAR beyond storage for ${near(escrow.toString())} NEAR of offers and sales in flight`) : bad(`${MARKET} holds ${near(free.toString())} beyond storage but owes ${near(escrow.toString())}`);
  }
}

async function markets() {
  // every market, a page of 50 at a time (7 Nov scan: one page of 60 would soon miss the newest)
  const all = [];
  for (let from = 0; ; from += 50) {
    const page = await view(ODDS, "markets", { from_index: from, limit: 50, open_only: false });
    all.push(...page);
    if (page.length < 50) break;
  }
  return all;
}

async function riddleVerdicts(list) {
  console.log("\n— Riddle markets: signed verdicts");
  let n = 0;
  // proposed and settled ones alike (a finalized market no longer carries its proposal)
  for (const m of list.filter((x) => x.kind.kind === "riddle" && (x.proposal || x.status === "resolved"))) {
    const v = await tryView(ODDS, "verdict_of", { market_id: m.id });
    // upgrade 19: a market ruled by its three riddle judges: every judge's verdict signed by its pinned
    // enclave, two that agree (or all three by majority), and the result theirs
    const judges = (await tryView(ODDS, "upgrade_10", { market_id: m.id }))?.market?.riddle_judges;
    if (v && judges?.length === 3) {
      const all = (await tryView(ODDS, "panel_verdicts_of", { market_id: m.id })) ?? [];
      const outcome = m.proposal ? m.proposal.outcome : m.winner;
      let why = all.length < 2 ? "fewer than two judges' verdicts are kept" : "";
      for (const [seat, x] of all) {
        const s = (await recoverMessageAddress({ message: `${x.model}:${x.request_sha256}:${x.response_sha256}`, signature: x.signature.startsWith("0x") ? x.signature : `0x${x.signature}` })).toLowerCase();
        if (s !== judges[seat - 1]?.address.toLowerCase() || x.model !== judges[seat - 1]?.model) why ||= `judge ${seat}'s verdict isn't signed by its pinned enclave`;
      }
      const yes = all.filter(([, x]) => x.cracked).length, decided = yes * 2 > all.length;
      if (all.length === 2 && all[0][1].cracked !== all[1][1].cracked) why ||= "the two judges disagree";
      if (outcome !== null && outcome !== undefined && (outcome === 0) !== decided) why ||= "the result differs from the judges'";
      why ? bad(`market ${m.id}: ${why}`) : ok(`market ${m.id}: "${decided ? "cracked" : "missed"}" by judges ${all.map(([j]) => j).join(" and ")}, each signed by its pinned enclave`);
      n++;
      continue;
    }
    const ref = await tryView(ODDS, "referee_of", { market_id: m.id });
    if (!v || !ref) continue;
    const signer = (await recoverMessageAddress({ message: `${v.model}:${v.request_sha256}:${v.response_sha256}`, signature: v.signature.startsWith("0x") ? v.signature : `0x${v.signature}` })).toLowerCase();
    const want = ref.address.toLowerCase();
    const outcome = m.proposal ? m.proposal.outcome : m.winner;
    if (signer === want && (outcome === null || outcome === undefined || (outcome === 0) === v.cracked)) ok(`market ${m.id}: "${v.cracked ? "cracked" : "missed"}" signed by the pinned enclave ${want.slice(0, 10)}…`);
    else bad(`market ${m.id}: verdict signer ${signer} vs pinned ${want}, or the result differs from the verdict`);
    n++;
  }
  if (!n) info("no settled riddle market with a signed verdict in the latest 60");
}

async function riddleDraws(list) {
  console.log("\n— Riddles drawn on chain (upgrade 14)");
  let n = 0;
  for (const m of list.filter((x) => x.kind.kind === "riddle" || x.kind.kind === "tournament")) {
    const d = await tryView(ODDS, "riddle_draw_of", { market_id: m.id });
    if (!d) continue;
    n++;
    const pub = await fetch(`${SITE}/api/odds/riddle-pool/${m.id}`).then((r) => r.json()).catch(() => null);
    if (!pub?.pools) { bad(`market ${m.id}: its riddle pools aren't published at ${SITE}/api/odds/riddle-pool/${m.id}`); continue; }
    const roots = pub.pools.map((l) => root(l.map(leaf)));
    if (roots.join() === d.pools.roots.join()) ok(`market ${m.id}: the published pools (${pub.pools.map((l) => l.length).join("/")} riddles) rebuild to the roots committed at the open`);
    else { bad(`market ${m.id}: the published pools don't rebuild to the committed roots`); continue; }
    if (!d.seed) { info(`market ${m.id}: not drawn yet (it is drawn after trading closes)`); continue; }
    const mine = picks(d.seed, d.pools);
    if (mine.join() === d.picks.join()) ok(`market ${m.id}: the block's randomness (seed ${d.seed.slice(0, 10)}…) gives exactly the picks on chain: ${mine.map((x, k) => `${pub.pools[d.pools.plan[k]][x].id}`).join(", ")}`);
    else bad(`market ${m.id}: recomputed picks ${mine} differ from the chain's ${d.picks}`);
  }
  if (!n) info("no market opened on a riddle pool yet in the latest 60");
}

async function sundays(list) {
  console.log("\n— Sundays decided on chain");
  let n = 0;
  for (const m of list.filter((x) => x.kind.kind === "tournament" && x.status === "resolved")) {
    const u = await tryView(ODDS, "upgrade_10", { market_id: m.id });
    const champ = u?.market?.bracket?.champion;
    if (!champ) continue;
    n++;
    m.outcomes[m.winner] === champ ? ok(`market ${m.id}: settled on ${champ}, the champion of its committed signed bracket`) : bad(`market ${m.id}: settled on ${m.outcomes[m.winner]}, but the committed bracket's champion is ${champ}`);
  }
  if (!n) info("no Sunday settled from a committed bracket in the latest 60");
}

// --- the levels a Sunday or season market opened with: each pet's level on the pets contract in the very
// block the market was created in (an archival read), so nobody could have priced or seeded it on made-up
// levels (draws go to the higher level, and the bracket and the season's tie-break use them)
const ARCHIVE = process.env.NEAR_ARCHIVAL_RPC ?? "https://archival-rpc.mainnet.fastnear.com";
async function archive(method, params) {
  for (let k = 0; k < 8; k++) {
    const r = await fetch(ARCHIVE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j.result) { await sleep(400); return j.result; }
    const err = JSON.stringify(j.error ?? "");
    if (/UNKNOWN_BLOCK|DOES_NOT_TRACK|GARBAGE_COLLECTED/i.test(err)) throw new Error(err.slice(0, 120));
    await sleep((/429|Rate limit/i.test(err) ? 4000 : 1500) * (k + 1)); // the free archive limits bursts
  }
  throw new Error("archival RPC did not answer");
}
const headerAt = async (height) => {
  for (let skip = 0; skip < 5; skip++) {
    const b = await archive("block", { block_id: height + skip }).catch((e) => (/UNKNOWN_BLOCK/.test(String(e)) ? null : Promise.reject(e)));
    if (b) return b.header;
  }
  return null;
};
/** The block a market was created in: NearBlocks names the transaction that opened it (by its time) and
    the block it landed in; the market is created in that block or one of the next two, the one whose
    timestamp is the market's created_at. A handful of reads, under the free archive's limits. */
const NEARBLOCKS = "https://api.nearblocks.io/v1/account/odds.kibble.near/txns-only";
let openTxs = null;
let nearblocksBusy = false;
/** The transactions that opened Sunday and season markets, newest first, back to `oldest` (ns). */
async function openingTxs(oldest = 0n) {
  if (openTxs) return openTxs;
  openTxs = [];
  let cursor = null;
  for (let page = 0; page < 15; page++) {
    let r = null;
    for (let k = 0; k < 3 && !r; k++) {
      const res = await fetch(`${NEARBLOCKS}?per_page=100&order=desc${cursor ? `&cursor=${cursor}` : ""}`).catch(() => null);
      if (res?.status === 429) { await sleep(20_000 * (k + 1)); continue; } // the free API's limit: wait it out
      r = res ? await res.json().catch(() => null) : null;
    }
    if (!r) { nearblocksBusy = true; break; }
    if (!r.txns?.length) break;
    for (const t of r.txns) if (t.outcomes?.status !== false && (t.actions ?? []).some((a) => /^create_(tournament|season)_market$/.test(a.method ?? ""))) openTxs.push({ at: BigInt(t.block_timestamp), height: t.block.block_height });
    // far enough back: past the oldest market asked about
    if (!r.cursor || BigInt(r.txns[r.txns.length - 1].block_timestamp) < oldest) break;
    cursor = r.cursor;
    await sleep(1500);
  }
  return openTxs;
}
async function blockAt(ts) {
  const want = BigInt(ts);
  // the opening transaction lands within a few seconds before the market's own block
  const tx = (await openingTxs(want - 60_000_000_000n)).filter((t) => t.at <= want && want - t.at < 30_000_000_000n).sort((a, b) => Number(b.at - a.at))[0];
  if (!tx) return null;
  for (let h = tx.height; h <= tx.height + 3; h++) {
    const b = await headerAt(h);
    // timestamp_nanosec: the exact value (the plain number is too big for a JS number)
    if (b && BigInt(b.timestamp_nanosec ?? b.timestamp) === want) return b.height;
  }
  return null;
}
async function levelsAtOpen(list) {
  console.log("\n— Levels Sunday and season markets opened with");
  let n = 0;
  const asked = list.filter((x) => x.kind.kind === "tournament" || x.kind.kind === "season").sort((a, b) => (BigInt(a.created_at) < BigInt(b.created_at) ? -1 : 1));
  for (const m of asked) {
    const u = await tryView(ODDS, "upgrade_10", { market_id: m.id });
    const levels = m.kind.kind === "tournament" ? u?.market?.bracket?.bracket?.levels : u?.market?.season?.book?.levels;
    if (!levels?.length) continue;
    n++;
    const height = await blockAt(m.created_at).catch(() => null);
    if (!height) { info(`market ${m.id}: ${nearblocksBusy ? "NearBlocks is rate-limiting this address just now, so" : "couldn't find the block it opened in, so"} its levels weren't checked; run pnpm verify again later`); continue; }
    const wrong = [];
    for (let i = 0; i < m.outcomes.length; i++) {
      const r = await archive("query", { request_type: "call_function", block_id: height, account_id: PETS, method_name: "get_pet", args_base64: Buffer.from(JSON.stringify({ pet_id: m.outcomes[i] })).toString("base64") }).catch(() => null);
      const pet = r ? JSON.parse(Buffer.from(r.result).toString("utf8")) : null;
      if (pet && pet.level > levels[i]) {
        // the app reads the levels, then holds the field (a few transactions) before it opens the market: a pet
        // that levelled up in those minutes passes if the market's level was its level ten minutes earlier
        const r0 = await archive("query", { request_type: "call_function", block_id: height - 600, account_id: PETS, method_name: "get_pet", args_base64: Buffer.from(JSON.stringify({ pet_id: m.outcomes[i] })).toString("base64") }).catch(() => null);
        const before = r0 ? JSON.parse(Buffer.from(r0.result).toString("utf8")) : null;
        if (before?.level === levels[i]) { info(`market ${m.id}: pet ${m.outcomes[i]} levelled up (${levels[i]} → ${pet.level}) in the minutes the market was being opened; its level ten minutes before matches`); continue; }
      }
      if (!pet || pet.level !== levels[i]) wrong.push(`pet ${m.outcomes[i]}: ${levels[i]} on the market, ${pet?.level ?? "unreadable"} on the pets contract`);
    }
    wrong.length ? bad(`market ${m.id} (${m.kind.kind}): levels differ from the pets contract at block ${height}: ${wrong.join("; ")}`) : ok(`market ${m.id} (${m.kind.kind}): all ${levels.length} levels match the pets contract in the block it opened in (#${height})`);
  }
  if (!n) info("no Sunday or season market with levels on chain in the latest 60");
}

async function adminPowers(list) {
  console.log("\n— Admin powers in use");
  let n = 0;
  for (const m of list.filter((x) => x.status === "open")) {
    const r = await tryView(ODDS, "ruling_of", { market_id: m.id });
    if (r) { n++; info(`market ${m.id}: an admin ruling (${r[0] === null ? "void" : `outcome ${r[0]}`}) is announced and can be carried out from ${new Date(Number(BigInt(r[1]) / 1_000_000n)).toISOString()}`); }
    if (m.guardian_paused) { n++; info(`market ${m.id}: paused by the guardian`); }
  }
  if (!n) ok("no admin ruling pending and no market paused");
  for (const account of [PETS, ARENA, ODDS, MARKET, LOTTERY]) {
    const keys = (await rpc({ request_type: "view_access_key_list", finality: "final", account_id: account })).keys;
    const full = keys.filter((k) => k.access_key.permission === "FullAccess").length;
    info(`${account}: ${full} full-access key${full === 1 ? "" : "s"} (held by Kibble: can upgrade the contract; see the trust table)`);
  }
}

// --- the duel judge's rule, the same as contracts/arena/src/signed.rs and apps/web/lib/duel-rule.ts
const seedBit = (seedHex, tag) => (sha(Buffer.concat([Buffer.from(seedHex, "hex"), Buffer.from(tag, "utf8")]))[0] & 1) === 1;
const signerOf = async (model, call) => (await recoverMessageAddress({ message: `${model}:${sha(Buffer.from(call.request_text, "utf8")).toString("hex")}:${sha(Buffer.from(call.response_text, "utf8")).toString("hex")}`, signature: call.signature.startsWith("0x") ? call.signature : `0x${call.signature}` })).toLowerCase();
const contentOf = (responseText) => JSON.parse(responseText).choices[0].message.content;

/** A judged duel again from its signed bytes (the app publishes them at /api/duel/<id>) and its seed. */
async function judgedDuel(id, seed, duel) {
  const chainWinner = duel.winner;
  const pins = await tryView(ARENA, "duel_signers", { duel_id: Number(id) });
  if (!pins || ![2, 3, 4, 5, 7].includes(pins.rule)) return null;
  const t = (await fetch(`${SITE}/api/duel/${id}`).then((r) => r.json()).catch(() => null))?.transcript?.signed;
  if (pins.rule >= 3) return suddenDeath(id, duel, pins, t);
  if (!t?.verdict || !t.answers) return `duel ${id}: its signed calls aren't published`;
  for (const [side, call, signer] of [["pet A", t.answers.a, pins.pet_a], ["pet B", t.answers.b, pins.pet_b], ["the judge", t.verdict, pins.referee]]) {
    if ((await signerOf(signer.model, call)) !== signer.address.toLowerCase()) return `duel ${id}: ${side}'s call isn't signed by its pinned enclave`;
  }
  const a = contentOf(t.answers.a.response_text), b = contentOf(t.answers.b.response_text);
  const bFirst = seedBit(seed, "order");
  const q = JSON.parse(JSON.parse(t.verdict.request_text).messages[1].content);
  if (q.pet_1 !== (bFirst ? duel.pet_b : duel.pet_a) || q.pet_2 !== (bFirst ? duel.pet_a : duel.pet_b) || q.reply_1 !== (bFirst ? b : a) || q.reply_2 !== (bFirst ? a : b)) return `duel ${id}: the judge didn't read the answers in the order the seed set`;
  const v = JSON.parse(contentOf(t.verdict.response_text).replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
  const flag = (x) => (typeof x === "boolean" ? x : /^(true|yes)$/i.test(String(x)));
  const [c1, c2] = [flag(v.correct_1), flag(v.correct_2)];
  const ca = bFirst ? c2 : c1, cb = bFirst ? c1 : c2;
  const winner = ca !== cb ? (ca ? "a" : "b") : !ca ? "draw" : seedBit(seed, "tie") ? "b" : "a";
  if (winner !== chainWinner) return `duel ${id}: the rule gives ${winner}, the chain says ${chainWinner}`;
  const how = ca !== cb ? `only ${winner.toUpperCase()} right` : !ca ? "both wrong, a draw" : `both right, the seed picked ${winner.toUpperCase()}`;
  return { ok: `duel ${id}: read ${bFirst ? "B" : "A"} first as its seed set; ${how}` };
}

// --- sudden death (rule 3, 31 Oct): signed::decide_rounds, round_label and draw::pick_fresh
const MAX_ROUNDS = 3;
const roundLabel = (label, r) => (r <= 1 ? label : `${label}:round:${r}`);
const roundPick = (seed, size, taken) => {
  let i = picks(seed, { sizes: [size], plan: [0] })[0];
  if (taken.length < size) while (taken.includes(i)) i = (i + 1) % size;
  return i;
};
// personal duels (rule 4, 3 Nov): draw::path_pool, one harder after both right, one easier after both wrong
const pathPool = (pool, ties) => ties.reduce((p, t) => (t.a ? Math.min(p + 1, 2) : Math.max(p - 1, 0)), pool);
/** A sudden-death duel again: every round's draw against the chain (seed → pick, the riddle its leaf),
    every call signed by its pinned enclave and naming its round, each judge read in that round's seed
    order, and the winner from the rounds' flags. A personal duel (rule 4): each answer asked as the
    personality the arena recorded, a later round's pool from the tied rounds before it (its chain draw is
    only a seed), and both wrong playing on too. */
async function suddenDeath(id, duel, pins, t) {
  const rounds = t?.rounds;
  if (!rounds?.length) return `duel ${id}: its rounds aren't published`;
  const personal = pins.rule >= 4, moody = pins.rule === 5 || pins.rule === 7;
  // a read the RPC refused (429) is "not checked", never "doesn't match" (4 Nov: a false failure on duel 83)
  let chain;
  try { chain = (await view(ARENA, "duel_round_draws", { duel_id: Number(id) })) ?? []; } catch { info(`duel ${id}: the arena's draws couldn't be read just now; not checked this run`); return null; }
  const flags = [], played = [];
  for (const [i, r] of rounds.entries()) {
    const n = i + 1, c0 = chain.find((x) => x.round === n);
    if (!c0?.seed || c0.seed !== r.draw.seed) return `duel ${id}: round ${n}'s draw isn't the chain's`;
    let c = c0;
    if (personal && n > 1) {
      const set = await tryView(ARENA, "pool_set", { version: c0.pools_version });
      if (!set) return `duel ${id}: the arena shows no pool set ${c0.pools_version}`;
      const pool = pathPool(played[0].pool, flags);
      c = { ...c0, pool, root: set.roots[pool], size: set.sizes[pool], index: roundPick(c0.seed, set.sizes[pool], played.filter((x) => x.pool === pool).map((x) => x.index)) };
    } else if (personal) {
      // round 1 is the duel's own draw
    } else if (n > 1 && roundPick(c.seed, c.size, chain.filter((x) => x.round < n && x.pool === c.pool).map((x) => x.index)) !== c.index) return `duel ${id}: round ${n}'s seed gives another riddle`;
    if (c.index !== r.draw.index || c.root !== r.draw.root) return `duel ${id}: round ${n}'s draw isn't the chain's`;
    if (n === 1 && picks(c.seed, { sizes: [c.size], plan: [0] })[0] !== c.index) return `duel ${id}: round 1's seed gives another riddle`;
    if (!merkle(r.riddle, c.index, c.size, r.draw.proof, c.root)) return `duel ${id}: round ${n}'s riddle isn't that leaf of its pool`;
    played.push({ pool: c.pool, index: c.index });
    // with a panel, the first verdict sent may be any judge's (1 Nov): its judge is the one whose model it asked
    const firstJudge = pins.judges?.length === 3 ? pins.judges.find((j) => j.model === r.verdict.model) ?? pins.referee : pins.referee;
    for (const [side, call, signer] of [["pet A", r.answers.a, pins.pet_a], ["pet B", r.answers.b, pins.pet_b], ["the judge", r.verdict, firstJudge]]) {
      if ((await signerOf(signer.model, call)) !== signer.address.toLowerCase()) return `duel ${id}: round ${n}, ${side}'s call isn't signed by its pinned enclave`;
    }
    const a = contentOf(r.answers.a.response_text), b = contentOf(r.answers.b.response_text);
    const label = roundLabel(pins.label, n);
    const qa = JSON.parse(JSON.parse(r.answers.a.request_text).messages[1].content), qb = JSON.parse(JSON.parse(r.answers.b.request_text).messages[1].content);
    if (qa.market !== label || qb.market !== label || qa.riddle !== r.riddle.text || qb.riddle !== r.riddle.text) return `duel ${id}: round ${n}'s answers aren't to its riddle and round`;
    if (personal && (qa.personality !== pins.minds?.[0] || qb.personality !== pins.minds?.[1])) return `duel ${id}: round ${n}'s pets weren't asked as the personalities the arena recorded`;
    if (moody) {
      const m = moodsOf(c.seed);
      if (qa.mood !== m.a || qb.mood !== m.b) return `duel ${id}: round ${n}'s pets weren't asked in the moods its seed gives`;
    }
    const bFirst = seedBit(c.seed, "order");
    const q = JSON.parse(JSON.parse(r.verdict.request_text).messages[1].content);
    if (q.duel !== label || q.pet_1 !== (bFirst ? duel.pet_b : duel.pet_a) || q.reply_1 !== (bFirst ? b : a) || q.reply_2 !== (bFirst ? a : b)) return `duel ${id}: round ${n}'s judge didn't read the answers in the order its seed set`;
    const flag = (x) => (typeof x === "boolean" ? x : /^(true|yes)$/i.test(String(x)));
    const ruling = (call) => { const v = JSON.parse(contentOf(call.response_text).replace(/^[^{]*/, "").replace(/[^}]*$/, "")); const [c1, c2] = [flag(v.correct_1), flag(v.correct_2)]; return { a: bFirst ? c2 : c1, b: bFirst ? c1 : c2 }; };
    // a judge panel (31 Oct): two judges on the same question that agree, or all three, each pet's majority;
    // any two of the three (1 Nov), each verdict's judge being the one whose model it asked
    const panel = pins.judges?.length === 3 ? [r.verdict, r.panel?.verdict_2, r.panel?.verdict_3].filter(Boolean) : [r.verdict];
    if (pins.judges?.length === 3) {
      if (panel.length < 2) return `duel ${id}: round ${n}'s second judge isn't published`;
      const seats = panel.map((call) => pins.judges.findIndex((j) => j.model === call.model));
      if (seats.some((k) => k < 0) || new Set(seats).size !== seats.length) return `duel ${id}: round ${n}'s verdicts aren't from distinct pinned judges`;
      for (const [i, call] of panel.entries()) {
        const k = seats[i];
        if ((await signerOf(pins.judges[k].model, call)) !== pins.judges[k].address.toLowerCase()) return `duel ${id}: round ${n}, judge ${k + 1}'s call isn't signed by its pinned enclave`;
        if (JSON.parse(call.request_text).messages[1].content !== JSON.parse(r.verdict.request_text).messages[1].content) return `duel ${id}: round ${n}, judge ${k + 1} wasn't asked the same question`;
      }
    }
    const rs = panel.map(ruling), same = (x, y) => x.a === y.a && x.b === y.b;
    if (rs.length === 2 && !same(rs[0], rs[1])) return `duel ${id}: round ${n}'s judges disagree and no third judge ruled`;
    flags.push(rs.length === 3 ? { a: rs.filter((x) => x.a).length >= 2, b: rs.filter((x) => x.b).length >= 2 } : rs[0]);
  }
  const last = flags[flags.length - 1], n = flags.length;
  const tied = (f) => (personal ? f.a === f.b : f.a && f.b);
  if (flags.slice(0, -1).some((f) => !tied(f))) return `duel ${id}: a round after the deciding one was played`;
  if (tied(last) && n < MAX_ROUNDS) return `duel ${id}: round ${n} was tied, but no round ${n + 1}`;
  const winner = last.a !== last.b ? (last.a ? "a" : "b") : "draw";
  // rule 7: three tied rounds go to the estimate round
  if (pins.rule === 7 && winner === "draw" && n === MAX_ROUNDS) return estimateRound(id, duel, pins, t, chain);
  if (winner !== duel.winner) return `duel ${id}: the rounds give ${winner}, the chain says ${duel.winner}`;
  const how = last.a !== last.b ? `only ${winner.toUpperCase()} right in round ${n}` : personal && n === MAX_ROUNDS ? `tied in all ${n} rounds, a draw` : last.a ? `both right in all ${n} rounds, a draw` : `both wrong in round ${n}, a draw`;
  return { ok: `duel ${id}: ${n} round${n === 1 ? "" : "s"}, each drawn on chain and read in its seed's order; ${how}` };
}

// --- the estimate round (rule 7, 7 Nov): signed::guess_of, closer_of and draw::estimate_picks
/** signed::moods_of: pet A's mood from byte 0 of sha256(seed ‖ "mood"), pet B's always another. */
function moodsOf(seedHex) {
  const MOODS = ["careful", "bold", "curious", "stubborn", "dreamy", "steady", "playful", "practical"];
  const h = sha(Buffer.concat([Buffer.from(seedHex, "hex"), Buffer.from("mood", "utf8")])), i = h[0] % 8;
  return { a: MOODS[i], b: MOODS[(i + 1 + (h[1] % 7)) % 8] };
}
/** Every number in a text, in thousandths (null over the cap): digits, "," before three digits, one ".", and a
    following thousand / million / billion. */
function numbersIn(t) {
  const MAX = 10n ** 18n, dig = (c) => c >= "0" && c <= "9", let_ = (c) => !!c && /[A-Za-z]/.test(c), out = [];
  let i = 0;
  while (i < t.length) {
    if (!dig(t[i])) { i++; continue; }
    if (i > 0 && (let_(t[i - 1]) || t[i - 1] === "_")) { while (i < t.length && dig(t[i])) i++; continue; }
    let w = 0n, over = false, j = i;
    for (;;) { while (j < t.length && dig(t[j])) { w = w * 10n + BigInt(t[j]); if (w > MAX) over = true; j++; } if (t[j] === "," && dig(t[j + 1] ?? "") && dig(t[j + 2] ?? "") && dig(t[j + 3] ?? "") && !dig(t[j + 4] ?? "")) j++; else break; }
    let m = 0n;
    if (t[j] === "." && dig(t[j + 1] ?? "")) { j++; let p = 0; while (j < t.length && dig(t[j])) { if (p < 3) { m = m * 10n + BigInt(t[j]); p++; } j++; } while (p < 3) { m *= 10n; p++; } }
    let g = j, glued = ""; while (let_(t[g])) glued += t[g++].toLowerCase();
    let k = j; while (t[k] === " ") k++;
    let word = ""; while (let_(t[k])) word += t[k++].toLowerCase();
    const v = (w * 1000n + m) * ({ thousand: 1000n, million: 1000000n, billion: 1000000000n }[word.replace(/s+$/, "")] ?? (glued === "k" ? 1000n : 1n));
    out.push(over || v > MAX ? null : v);
    i = Math.max(j, i + 1);
  }
  return out;
}
const guessOf = (t) => { const lower = t.replace(/[A-Z]/g, (c) => c.toLowerCase()); let at = lower.lastIndexOf("answer:"); if (at >= 0) { for (; at >= 0; at = at === 0 ? -1 : lower.lastIndexOf("answer:", at - 1)) { const f = numbersIn(t.slice(at + 7)); if (f.length) return f[0]; } return null; } const all = numbersIn(t); return all.length ? all[all.length - 1] : null; };
const closerOf = (a, b) => {
  const r = (x) => (x.guess === null || x.guess === 0n || x.truth === 0n ? null : x.guess > x.truth ? [x.guess, x.truth] : [x.truth, x.guess]);
  const ra = r(a), rb = r(b);
  if (ra && rb) { const x = ra[0] * rb[1], y = rb[0] * ra[1]; return x < y ? "a" : y < x ? "b" : "draw"; }
  return ra ? "a" : rb ? "b" : "draw";
};
/** A rule-7 duel's estimate round again: the chain's round-4 seed gives each pet its question (draw::estimate_picks),
    each the leaf of the estimate pool, each pet's answer signed by its pinned enclave to its own question in that
    round's moods, and the winner from the smaller proportional error. */
async function estimateRound(id, duel, pins, t, chain) {
  const e = t?.estimate, c = chain.find((x) => x.round === 4);
  if (!e) return `duel ${id}: three tied rounds, but its estimate round isn't published`;
  if (!c?.seed || c.seed !== e.draw.seed || c.root !== e.draw.root || c.size !== e.draw.size) return `duel ${id}: the estimate round's draw isn't the chain's`;
  const ia = picks(c.seed, { sizes: [c.size], plan: [0] })[0];
  const ib = roundPick(sha(Buffer.concat([Buffer.from(c.seed, "hex"), Buffer.from("b")])).toString("hex"), c.size, [ia]);
  if (ia !== c.index || ia !== e.draw.index.a || ib !== e.draw.index.b) return `duel ${id}: the estimate round's seed gives other questions`;
  if (!merkle(e.questions.a, ia, c.size, e.draw.proof.a, c.root) || !merkle(e.questions.b, ib, c.size, e.draw.proof.b, c.root)) return `duel ${id}: an estimate question isn't that leaf of the estimate pool`;
  const label = roundLabel(pins.label, 4), m = moodsOf(c.seed);
  for (const [side, call, signer, q, mood, mind] of [["pet A", e.answers.a, pins.pet_a, e.questions.a, m.a, pins.minds?.[0]], ["pet B", e.answers.b, pins.pet_b, e.questions.b, m.b, pins.minds?.[1]]]) {
    if ((await signerOf(signer.model, call)) !== signer.address.toLowerCase()) return `duel ${id}: the estimate round, ${side}'s call isn't signed by its pinned enclave`;
    const asked = JSON.parse(JSON.parse(call.request_text).messages[1].content);
    if (asked.market !== label || asked.riddle !== q.text || asked.mood !== mood || asked.personality !== mind) return `duel ${id}: the estimate round, ${side} wasn't asked its own question in its round's mood`;
  }
  const truth = (q) => guessOf(q.answer);
  const winner = closerOf({ truth: truth(e.questions.a), guess: guessOf(contentOf(e.answers.a.response_text)) }, { truth: truth(e.questions.b), guess: guessOf(contentOf(e.answers.b.response_text)) });
  if (winner !== duel.winner) return `duel ${id}: the estimates give ${winner}, the chain says ${duel.winner}`;
  return { ok: `duel ${id}: tied in all 3 rounds, then each pet's own estimate question from the round-4 seed; ${winner === "draw" ? "just as close, a draw" : `${winner.toUpperCase()} was proportionally closer`}` };
}

async function duelDraws() {
  console.log("\n— Drawn duel riddles");
  const chain = await tryView(ARENA, "riddle_pools", {});
  if (!chain) { info(`${ARENA} has no riddle pools view yet (duel riddles are committed, not drawn)`); return; }
  if (!chain.version) { info(`${ARENA}: no riddle pools registered yet: duel riddles are committed by Kibble, not drawn`); return; }
  // the pools: version 1 is the bank in content/riddles.json (lib/duel-pools.ts); later versions are the
  // checked bank as proposed, published by root at /api/arena/riddle-pool?root=… (lib/duel-pool-versions.ts)
  const v1 = existsSync(`${ROOT}content/riddles.json`)
    ? (() => { const bank = JSON.parse(readFileSync(`${ROOT}content/riddles.json`, "utf8")).riddles; return [1, 2, 3].map((d) => bank.filter((r) => r.difficulty === d).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((r) => ({ id: r.id, text: r.text, answer: r.answer, accepted: r.accepted, salt: "" }))); })()
    : null;
  const byRoot = new Map();
  if (v1) for (const l of v1) byRoot.set(root(l.map(leaf)), l);
  // a pool from the site, accepted only when its riddles rebuild to the root asked for
  const poolOf = async (r) => {
    if (byRoot.has(r)) return byRoot.get(r);
    const got = await fetch(`${SITE}/api/arena/riddle-pool?root=${r}`).then((x) => x.json()).catch(() => null);
    const list = got?.riddles && root(got.riddles.map(leaf)) === r ? got.riddles : null;
    byRoot.set(r, list);
    return list;
  };
  const active = await Promise.all(chain.active.roots.map(poolOf));
  const same = active.every((l, i) => l && l.length === chain.active.sizes[i]);
  same ? ok(`${ARENA}: duel riddle pools v${chain.version} are published in full (${active.map((l) => l.length).join(" / ")} riddles) and rebuild to the roots on chain`) : bad(`${ARENA}: the locked pools v${chain.version} are not all published, or don't rebuild to their roots`);
  if (chain.pending) {
    const waiting = await Promise.all(chain.pending.roots.map(poolOf));
    waiting.every((l, i) => l && l.length === chain.pending.sizes[i]) ? ok(`${ARENA}: the proposed pools v${chain.pending_version} (${waiting.map((l) => l.length).join(" / ")}) are published in full a day before they count`) : bad(`${ARENA}: the proposed pools v${chain.pending_version} are not all published`);
  }
  if (chain.pending) info(`${ARENA}: pool change v${chain.pending_version} counts from ${new Date(Number(BigInt(chain.pending_at) / 1_000_000n)).toISOString()}`);
  else ok(`${ARENA}: no pool change waiting`);
  const draws = (await tryView(ARENA, "recent_duel_draws", { limit: 30 })) ?? [];
  let checked = 0;
  for (const d of draws.filter((x) => x.seed)) {
    const pick = picks(d.seed, { sizes: [d.size], plan: [0] })[0];
    if (pick !== d.index) { bad(`duel ${d.duel_id}: the seed gives riddle ${pick}, the chain says ${d.index}`); continue; }
    const list = await poolOf(d.root);
    if (!list || list.length !== d.size) { bad(`duel ${d.duel_id}: its pool (v${d.pools_version}) isn't published or doesn't rebuild to the root it pinned`); continue; }
    const r = list[d.index];
    const duel = await tryView(ARENA, "get_duel", { duel_id: Number(d.duel_id) });
    if (duel?.status === "settled" && duel.riddle_hash) {
      const seal = sha(Buffer.from(pre3(r), "utf8")).toString("hex");
      if (duel.riddle_hash !== seal) { bad(`duel ${d.duel_id}: settled on another riddle than the one drawn (${r.id})`); continue; }
    }
    if (d.not_before && BigInt(d.drawn_at) < BigInt(d.not_before)) { bad(`duel ${d.duel_id}: drawn before its Odds market closed`); continue; }
    if (duel?.status === "settled" && duel.riddle_hash) {
      const j = await judgedDuel(d.duel_id, d.seed, duel);
      if (typeof j === "string") { bad(j); continue; }
      if (j) ok(j.ok);
    }
    checked++;
  }
  draws.some((x) => x.seed) ? (checked && ok(`${checked} drawn duel riddle${checked === 1 ? "" : "s"}: each the leaf at the pick its block's seed gives, and the riddle the duel settled with`)) : info("no duel riddle drawn on chain yet");
}

// --- the weekly pet lottery (contracts/lottery): its draw is pick(seed) = sha256(seed ‖ "lottery"), first
// 8 bytes big-endian, mod the number of pets; 10% of sales is the fee; the rest plus the rollover is shared
async function lottery() {
  console.log("\n— The weekly lottery");
  const cfg = await tryView(LOTTERY, "config", {});
  if (!cfg) { info(`${LOTTERY} isn't live yet`); return; }
  if (cfg.fee_bps === 1000) ok(`${LOTTERY}: the fee is 10% of sales, fixed in the contract`);
  else bad(`${LOTTERY}: the fee is ${cfg.fee_bps} bps, not 1000`);
  if (BigInt(cfg.spare) >= 0n) ok(`${LOTTERY}: holds ${near(cfg.held)} NEAR owed to players, with ${near(cfg.spare)} NEAR beyond that and its storage`);
  const w = Number(cfg.current_week);
  let drawn = 0;
  for (let x = w; x > w - 8; x--) {
    const wk = await tryView(LOTTERY, "week", { week: String(x) });
    const d = wk?.drawn;
    if (!d) continue;
    drawn++;
    const h = sha(Buffer.concat([Buffer.from(d.seed, "hex"), Buffer.from("lottery", "utf8")]));
    const idx = Number(h.readBigUInt64BE(0) % BigInt(wk.entrants.length));
    if (idx !== d.index || wk.entrants[idx][0] !== d.pet) { bad(`lottery week ${x}: the seed picks place ${idx}, the contract recorded ${d.index}`); continue; }
    if (BigInt(d.at) < BigInt(wk.draw_at ?? wk.closes_at)) { bad(`lottery week ${x}: drawn before its draw time`); continue; }
    const sales = BigInt(wk.sales), fee = (sales * 1000n) / 10000n, prize = sales - fee + BigInt(d.carry_in);
    const win = BigInt(wk.entrants[idx][1]);
    const split = BigInt(d.fee) === fee && BigInt(d.prize) === prize && (win > 0n ? BigInt(d.share) === prize / win && BigInt(d.carry_out) === prize - (prize / win) * win : BigInt(d.carry_out) === prize);
    split ? ok(`lottery week ${x}: block ${d.block}'s seed picks pet ${d.pet} (place ${idx + 1} of ${wk.entrants.length}); ${win > 0n ? `${win} winning tickets get ${near(d.share)} NEAR each` : `nobody held it: ${near(d.carry_out)} NEAR rolled over`}`) : bad(`lottery week ${x}: the split isn't the rule`);
  }
  if (!drawn) info(`${LOTTERY}: no week drawn yet`);
}

async function arenaAndPets() {
  console.log("\n— Signed duels and pet thoughts");
  const signers = await tryView(ARENA, "signers", {});
  if (!signers) { info(`${ARENA} has no signers view yet`); }
  else {
    const missing = ["pet_small", "pet_medium", "pet_big", "duel_referee"].filter((r) => !signers.find((x) => x.role === r && x.active));
    missing.length ? bad(`${ARENA}: no enclave registered for ${missing.join(", ")}`) : ok(`${ARENA}: duels are judged by pinned enclaves (${signers.filter((x) => x.active).map((x) => `${x.role} ${x.active.model}`).join("; ")})`);
    const judge = signers.find((x) => x.role === "duel_judge");
    if (judge?.active) ok(`${ARENA}: new duels are judged for correctness only, in an order their draw sets (duel_judge ${judge.active.model})`);
    else info(`${ARENA}: no duel judge yet: the duel referee picks the winner, reading pet A first`);
    for (const x of signers.filter((x) => x.pending)) info(`${ARENA}: ${x.role} has a signer change waiting (${x.pending.address === x.active?.address ? "same enclave" : x.pending.address}) from ${new Date(Number(BigInt(x.pending_at) / 1_000_000n)).toISOString()}`);
  }
  const prices = await Promise.all([1, 5, 10].map((level) => tryView(PETS, "thought_price_of", { level })));
  if (prices.every(Boolean)) ok(`${PETS} prices every thought on chain by brain size: ${prices.map((p) => (Number(BigInt(p) / 10n ** 18n) / 1e6).toFixed(4)).join(" / ")} NEAR`);
  else info(`${PETS} has no on-chain thought prices yet`);
  const pending = await tryView(PETS, "config_pending", {});
  pending ? info(`${PETS}: a config change is announced and waiting a day`) : ok(`${PETS}: no config change waiting`);
}

console.log(`Kibble verify · ${new Date().toISOString()} · RPC ${RPC}`);
try {
  await codeHashes();
  await solvency();
  const list = await markets();
  await riddleVerdicts(list);
  await riddleDraws(list);
  await sundays(list);
  await levelsAtOpen(list);
  await arenaAndPets();
  await duelDraws();
  await lottery();
  await adminPowers(list);
} catch (e) {
  bad(`could not finish: ${e instanceof Error ? e.message : e}`);
}
console.log(`\n${passes} checks passed, ${fails} failed.`);
if (process.argv.includes("--readme") && !fails) {
  // the README's one proof line, written from this run so it can't drift (scripts/readme-facts.mjs checks its age)
  const path = fileURLToPath(new URL("../../../README.md", import.meta.url));
  const day = new Date().toISOString().slice(0, 10);
  const line = `<!-- verify:start -->**${passes}/${passes} live checks pass** against NEAR mainnet: \`pnpm verify\` on ${day}, no keys needed (code hashes, money held vs owed, every signed verdict, drawn riddle and judged duel, and the lottery).<!-- verify:end -->`;
  const readme = readFileSync(path, "utf8");
  if (!readme.includes("<!-- verify:start -->")) console.log("README.md has no verify line to update");
  else { writeFileSync(path, readme.replace(/<!-- verify:start -->[\s\S]*?<!-- verify:end -->/, line)); console.log("README.md verify line updated"); }
}
process.exit(fails ? 1 : 0);
