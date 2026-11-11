import { test, expect, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/* The judge path, as a judge would walk it: landing, adopt as a guest, chat with proof, diary,
   feed sheet, duel Judge and watch it settle, race, town, shelter, market, Rob Pudding, admin gate.
   The guest pet is adopted once and reused from .kibble-data/test-session.json (gitignored), so a
   later run costs a few thoughts and a 0.01 NEAR duel stake from that pet's bowl, not a new pet.
   The first run adopts with KIBBLE_ADOPT_CODE if it is set, or else presses "Get a free adoption
   code" (which works while free pets last). */

const SESSION_FILE = join(process.cwd(), ".kibble-data", "test-session.json");
type Session = { accountId: string; petId: string; petName: string; petsKey: string; arenaKey: string; createdAt: number };

async function loadOrAdopt(page: Page): Promise<Session> {
  if (existsSync(SESSION_FILE)) return JSON.parse(readFileSync(SESSION_FILE, "utf8")) as Session;
  const name = `Tester${Date.now().toString(36).slice(-4)}`;
  await page.goto("/adopt");
  await page.getByLabel("1 · Name your pet").fill(name);
  await page.getByRole("radio", { name: /Play as guest/ }).click();
  const code = page.getByLabel("Adoption code");
  if (process.env.KIBBLE_ADOPT_CODE) {
    await code.fill(process.env.KIBBLE_ADOPT_CODE);
  } else {
    await page.getByRole("button", { name: "Get a free adoption code" }).click();
    await expect.poll(async () => (await code.inputValue()).length, { timeout: 30_000, message: "no free code: set KIBBLE_ADOPT_CODE" }).toBeGreaterThanOrEqual(6);
  }
  await page.getByRole("button", { name: `Adopt ${name} with the code` }).click();
  await expect(page.getByText("Born just now on NEAR")).toBeVisible({ timeout: 90_000 });
  const raw = await page.evaluate(() => localStorage.getItem("kibble.guest"));
  if (!raw) throw new Error("No guest session after adoption");
  mkdirSync(join(process.cwd(), ".kibble-data"), { recursive: true });
  writeFileSync(SESSION_FILE, raw);
  return JSON.parse(raw) as Session;
}

async function withSession(page: Page, s: Session) {
  await page.addInitScript((session: string) => localStorage.setItem("kibble.guest", session), JSON.stringify(s));
}

test.describe.configure({ mode: "serial" });

test("landing shows live counters and the tour", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Pets alive", { exact: true })).toBeVisible();
  await expect(page.getByText("Private thoughts", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Alive because/ })).toBeVisible();
  const html = await page.content();
  expect(html).toMatch(/data-near-usd="\d/);
});

test("adopt (or reuse) a guest pet and see it on My pets", async ({ page }) => {
  const s = await loadOrAdopt(page);
  await withSession(page, s);
  await page.goto("/my");
  await expect(page.getByText(/your guest pet/).first()).toBeVisible();
  await expect(page.getByText(s.petName, { exact: true }).first()).toBeVisible();
});

test("chat: a private reply with proof, charged on chain", async ({ page }) => {
  const s = await loadOrAdopt(page);
  await withSession(page, s);
  await page.goto(`/pet/${s.petId}`);
  const box = page.getByPlaceholder(`Say something to ${s.petName}`);
  await expect(box).toBeEnabled({ timeout: 60_000 }); // the guest key signs in by itself
  const before = await page.locator("text=/^-0\\.\\d+ NEAR$/").count();
  await box.fill("Hello, one short sentence please.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // wait for the new reply (one more cost tick), not just the proof line from an earlier reply
  await expect.poll(async () => page.locator("text=/^-0\\.\\d+ NEAR$/").count(), { timeout: 90_000 }).toBeGreaterThan(before);
  await expect(page.getByText("Show proof")).toBeVisible({ timeout: 30_000 });
  await page.getByText("Show proof").click();
  await expect(page.getByText(/^Qwen\//).first()).toBeVisible(); // the model id in the proof
  await expect(page.getByText(/the model's enclave/).first()).toBeVisible();
});

test("diary and verify endpoint agree with the chain", async ({ page, request }) => {
  const s = await loadOrAdopt(page);
  await withSession(page, s);
  await page.goto(`/pet/${s.petId}#life`); // the diary lives in the Life room
  await expect(page.getByText(`What ${s.petName} remembers`)).toBeVisible({ timeout: 30_000 });
  // verify publishes the root the contract holds and where its bytes live; hash the bytes ourselves
  const v = await request.get(`/api/pet/${s.petId}/verify`);
  expect(v.ok()).toBe(true);
  const j = (await v.json()) as { on_chain_memory_root: string | null; snapshot_from_chain: string | null };
  expect(j.on_chain_memory_root).toMatch(/^[0-9a-f]{64}$/);
  expect(j.snapshot_from_chain).toBeTruthy();
  const bytes = await request.get(j.snapshot_from_chain!);
  expect(bytes.ok()).toBe(true);
  const { createHash } = await import("node:crypto");
  expect(createHash("sha256").update(await bytes.body()).digest("hex")).toBe(j.on_chain_memory_root);
});

test("feed sheet opens with a wallet tab and a cross-chain quote", async ({ page }) => {
  const s = await loadOrAdopt(page);
  await withSession(page, s);
  await page.goto(`/pet/${s.petId}?feed=1`); // the Money room's Feed button, or this link, opens the sheet
  await expect(page.getByRole("button", { name: "NEAR wallet" })).toBeVisible();
  await page.getByRole("button", { name: /Another chain/ }).click();
  await expect(page.getByText(/USDC on/).first()).toBeVisible({ timeout: 30_000 });
});

test("arena: challenge a house pet, the duel settles on NEAR, the replay plays", async ({ page }) => {
  const s = await loadOrAdopt(page);
  await withSession(page, s);
  // Judge (pet #3) is a house pet: it accepts at once, so the duel runs live without another owner
  await page.goto("/arena?opponent=3");
  const challenge = page.getByRole("button", { name: /^Challenge Judge$/ });
  await expect(challenge).toBeEnabled({ timeout: 30_000 });
  await challenge.click();
  await expect(page).toHaveURL(/\/duel\/\d+/, { timeout: 60_000 });
  // the stage plays the duel live: the riddle, the answers, the ruling, then the arena's settlement
  await expect(page.getByText("The riddle", { exact: true }).first()).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/Settled by arena\.kibble\.near/)).toBeVisible({ timeout: 170_000 });
});

test("race: today's riddle runs or reports today's result", async ({ page }) => {
  const s = await loadOrAdopt(page);
  await withSession(page, s);
  await page.goto("/race");
  const start = page.getByRole("button", { name: "Start the race" });
  const result = page.getByText(/You won|was faster|Nobody got it/);
  // the pet loads first; if nothing shows in time, reload once (the dev server may be compiling)
  try {
    await expect(start.or(result)).toBeVisible({ timeout: 30_000 });
  } catch {
    await page.reload();
    await expect(start.or(result)).toBeVisible({ timeout: 30_000 });
  }
  // today's result can replace the start button a moment after the page paints; only race if it is still there
  if (!(await result.isVisible()) && (await start.isVisible())) {
    await start.click({ timeout: 10_000 }).catch(() => undefined);
    const answer = page.getByLabel("Your answer");
    if (await answer.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await answer.fill("I do not know");
      await page.getByRole("button", { name: "Answer" }).click();
    }
  }
  await expect(page.getByText(/You won|was faster|Nobody got it/)).toBeVisible({ timeout: 90_000 });
});

test("the 3D town loads, and the other pages render", async ({ page }) => {
  const town = await page.goto("/town");
  expect(town?.status(), "/town").toBe(200);
  // the 3D town draws on a canvas; a browser without WebGL is offered the painted town instead
  await expect(page.locator('canvas, a[href="/town/painted"]').first()).toBeVisible({ timeout: 60_000 });
  for (const path of ["/town/painted", "/shelter", "/market", "/leaderboard", "/rob", "/judges", "/duel/4"]) {
    const r = await page.goto(path);
    expect(r?.status(), path).toBe(200);
    await expect(page.getByRole("heading").first()).toBeAttached();
  }
});

test("admin is gated and a stranger cannot chat", async ({ page, request }) => {
  await page.goto("/admin");
  await expect(page.getByRole("button", { name: "Connect the admin wallet" })).toBeVisible();
  const r = await request.post("/api/chat", { data: { petId: "1", text: "hi" } });
  expect(r.status()).toBe(403);
  const missing = await page.goto("/pet/999999");
  expect(missing?.status()).toBe(404);
});
