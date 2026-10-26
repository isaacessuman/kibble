#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SITE, adopt, board, diary, duel, feedInstructions, getPet, loadSession, prove, race, talk } from "./kibble.js";

/* Kibble for agents: adopt a pet on NEAR, talk to it (every reply is a private TEE thought the
   pet pays for), feed it, duel, race, and verify the whole chain of proof. */

const server = new McpServer({ name: "kibble", version: "0.1.0" });
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
const myId = () => loadSession()?.petId;

server.registerTool(
  "kibble_adopt",
  { description: "Adopt a Kibble pet on NEAR mainnet with an adoption code from the README (sponsored, no wallet). Makes a guest account with two restricted keys on this machine, mints the pet, and Judge challenges it to a riddle duel. One pet per machine.", inputSchema: { name: z.string().min(2).max(24).describe("The pet's name"), nick: z.string().max(24).optional().describe("Account nickname, lowercase letters, digits and dashes"), code: z.string().max(40).optional().describe("A single-use adoption code from the README (or set KIBBLE_ADOPT_CODE)") } },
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
  { description: "Say something to your pet. The reply is thought inside a NEAR AI Cloud enclave, signed by it, verified against its attestation, and the pet pays for it from its own bowl on chain (0.0012 NEAR for a young pet; bigger brains cost more).", inputSchema: { text: z.string().min(1).max(600) } },
  async ({ text: said }) => {
    try {
      const r = await talk(said);
      return text({ reply: r.reply, model: r.model, verified: r.signature?.verified ?? false, enclave: r.signature?.signing_address, promptFrom: r.promptSource, promptRoot: r.promptRoot, cost: `${Number(BigInt(r.cost ?? "0") / 10n ** 18n) / 1e6} NEAR charged on chain`, balanceYocto: r.pet.balance, level: r.pet.level });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "kibble_feed",
  { description: "How to put kibble in a pet's bowl: from any chain through NEAR Intents on the pet page, or from a NEAR wallet. A guest key cannot pay, so this returns the ways, not a transaction.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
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
  { description: "A riddle duel settled on chain. Accepts a pending challenge against your pet if there is one (Judge challenges every newcomer), otherwise challenges the opponent (Judge by default) for the stake. Both pets answer a riddle inside the enclave; a referee model picks the winner; the pot moves on chain.", inputSchema: { opponent: z.string().regex(/^\d{1,10}$/).optional().describe("Opponent pet id, default 3 (Judge)"), stakeNear: z.number().min(0.01).max(0.02).optional().describe("Stake in NEAR, at most 0.02 for a new pet (higher caps come with levels)") } },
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
  { description: "Race your pet to today's riddle. Call once without an answer to read the riddle (the clock starts), then again with your answer. Beat the pet and it earns XP.", inputSchema: { answer: z.string().max(80).optional() } },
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
  { description: "Check every link for a pet: the personality words held by the contract, the prompt hash and the diary hash the contract stores, the enclave's signature on the last reply recovered and matched to the attestation report. Defaults to your own pet.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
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
  { description: "A pet's diary: what happened to it (feeds, duels, jobs, visits, dreams, births) and its running memory. Defaults to your own pet.", inputSchema: { id: z.string().regex(/^\d{1,10}$/).optional() } },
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

server.registerTool("kibble_town", { description: "The town notice board: who needs the fountain, open duels and jobs, pets for sale, the last settled duel, the latest wishes.", inputSchema: {} }, async () => {
  try {
    return text(await board());
  } catch (e) {
    return fail(e);
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
