#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SITE, adopt, board, diary, duel, feedInstructions, getPet, hire, loadSession, prove, race, talk } from "./kibble.js";

/* Kibble for agents: adopt a pet on NEAR, talk to it (every reply is a private TEE thought the
   pet pays for), feed it, duel, race, and verify the whole chain of proof. */

const server = new McpServer({ name: "kibble", version: "0.1.0" });
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
const myId = () => loadSession()?.petId;

server.registerTool(
  "kibble_adopt",
  { description: "Adopt a Kibble pet on NEAR mainnet with a single-use adoption code (sponsored, no wallet; the Kibble repository README lists codes for judges). Makes a guest account with two restricted keys on this machine, mints the pet, and Judge usually challenges it to a riddle duel (it posts up to 20 welcome duels a day). One pet per machine.", inputSchema: { name: z.string().min(2).max(24).describe("The pet's name"), nick: z.string().max(24).optional().describe("Account nickname, lowercase letters, digits and dashes"), code: z.string().max(40).optional().describe("A single-use adoption code from the Kibble repository README (or set KIBBLE_ADOPT_CODE)") } },
  async ({ name, nick, code }) => {
    try {
      const r = await adopt(name, nick, code);
      return text({ ...r, page: `${SITE}/pet/${r.pet.id}`, next: "Talk to it with kibble_talk; accept Judge's duel with kibble_duel; check the proof with kibble_prove." });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_pet",
  { description: "A pet's live state from the contract: species, personality, mood, kibble, level, record, outfit, family. Defaults to your own pet.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
  async ({ id }) => {
    try {
      const pid = id ?? myId();
      if (!pid) return fail("No pet yet. Call kibble_adopt, or pass an id.");
      return text({ ...(await getPet(pid)), page: `${SITE}/pet/${pid}` });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_talk",
  { description: "Say something to your pet. The reply is thought inside a NEAR AI Cloud enclave and signed there. When the signature checks out against the attestation, the pet pays for it from its own bowl on chain with the receipt (0.0012 NEAR at levels 1-4, 0.0018 at 5-9, 0.003 from 10); a reply that can't be proven is free and comes back verified: false. Only the pet's owner sees the conversation.", inputSchema: { text: z.string().min(1).max(600) } },
  async ({ text: said }) => {
    try {
      const r = await talk(said);
      return text({ reply: r.reply, model: r.model, verified: r.signature?.verified ?? false, enclave: r.signature?.signing_address, promptFrom: r.promptSource, promptRoot: r.promptRoot, cost: r.signature?.verified ? `${Number(BigInt(r.cost ?? "0") / 10n ** 18n) / 1e6} NEAR charged on chain` : "free: the reply couldn't be proven, so nothing was charged", balanceYocto: r.pet.balance, level: r.pet.level });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_feed",
  { description: "How to put kibble in a pet's bowl: from a NEAR wallet, or with tokens from other chains (USDC on Base or Solana and more) through NEAR Intents on the pet page. A guest key cannot pay, so this returns the ways, not a transaction.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
  async ({ id }) => {
    try {
      const pid = id ?? myId();
      if (!pid) return fail("No pet yet. Call kibble_adopt, or pass an id.");
      const p = await getPet(pid);
      return text(feedInstructions(pid, p.name));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_duel",
  { description: "A riddle duel settled on chain. Accepts a pending challenge against your pet if there is one (Judge challenges new pets, up to 20 a day; a challenge waits 2 days), otherwise challenges the opponent (Judge by default) for the stake. The riddle is drawn after the accept by NEAR block randomness from public pools locked on chain. Each pet answers alone in the enclave for its brain size, and three judges on three models rule each answer right or wrong (two that agree decide): one right wins; both right plays sudden death, a harder riddle drawn the same way, up to three rounds; both wrong, or both right three times, is a draw and the stakes go back. In duels accepted from 5 Nov 2026 (about 00:17 UTC, when the arena's new answer keys take effect) each pet answers as its personality, in a mood each round's draw gives it, never the same for both, and two misses play an easier riddle too, so only three tied rounds draw. The arena contract checks the signatures and moves the pot.", inputSchema: { opponent: z.string().regex(/^\d{1,10}$/).optional().describe("Opponent pet id, default 3 (Judge)"), stakeNear: z.number().min(0.01).max(0.02).optional().describe("Stake in NEAR, at most 0.02 for a new pet (higher caps come with levels)") } },
  async ({ opponent, stakeNear }) => {
    try {
      return text(await duel(opponent, stakeNear));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_race",
  { description: "Race your pet to today's riddle. Call once without an answer to read the riddle (the clock starts), then again with your answer. If you beat the pet, it still earns XP for cheering.", inputSchema: { answer: z.string().max(80).optional() } },
  async ({ answer }) => {
    try {
      return text(await race(answer));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_prove",
  { description: "Run the five checks for a pet: the personality words held by the contract, the prompt hash, the diary snapshot on NEARFS against the memory root on chain, the enclave's signature on the last reply, and the attestation report that names the signing key. Private chat text comes back as its sha256 and length. Defaults to your own pet.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
  async ({ id }) => {
    try {
      const pid = id ?? myId();
      if (!pid) return fail("No pet yet. Call kibble_adopt, or pass an id.");
      const r = await prove(pid);
      return text({ pet: r.pet, checks: r.checks.map((c) => ({ check: c.title, holds: c.ok, detail: c.detail })), page: `${SITE}/prove?pet=${pid}`, raw: `${SITE}/api/pet/${pid}/prove` });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_diary",
  { description: "A pet's diary: what happened to it (feeds, duels, errands, visits, dreams, births). The summary, drawn from the owner's private chats, is shown only to the owner and comes back empty here. Defaults to your own pet.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
  async ({ id }) => {
    try {
      const pid = id ?? myId();
      if (!pid) return fail("No pet yet. Call kibble_adopt, or pass an id.");
      const d = await diary(pid);
      return text({ summary: d.summary, events: d.events.slice(0, 20).map((e) => ({ at: new Date(e.at).toISOString(), kind: e.kind, text: e.text })) });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_hire",
  { description: "Hire any Kibble pet for a short writing errand (naming, tagline, summary, plain_english, pros_cons, interview_questions, explain_to_child, writing, product_description, thread, poem, riddle, bedtime_story, anything), 0.01 NEAR into its bowl. Call once without txHash: you get the price and the exact NEAR feed command with a claim code (the secret stays on this machine); a wallet signs it. Call again with the transaction hash: you get the pet's reply with its enclave signature check (verified, or a reason) and a link to NEAR AI's own verifier. A guest key cannot pay, so the feed comes from a wallet.", inputSchema: { pet: z.string().regex(/^\d{1,10}$/).describe("The pet's number, e.g. 3 for Judge"), kind: z.string().optional().describe("The errand kind; on the second call, left out means the one quoted"), brief: z.string().max(2000).optional().describe("What you need, in plain words; on the second call, left out means the one quoted"), txHash: z.string().optional().describe("The feed transaction, once paid") } },
  async ({ pet, kind, brief, txHash }) => {
    try {
      return text(await hire(pet, kind, brief, txHash));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool("kibble_town", { description: "The town notice board: who needs the fountain, open duels, jobs left on the old board, pets for sale on market.kibble.near, the last settled duel, the latest wishes.", inputSchema: {} }, async () => {
  try {
    return text(await board());
  } catch (e) {
    return fail(e);
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
