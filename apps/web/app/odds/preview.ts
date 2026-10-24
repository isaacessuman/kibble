/* Development only: sample markets and trades for ?preview=1, so the screens can be looked at
   before odds.kibble.near is deployed. Prices come from the same maths the charts use. */
import { prices, sharesFor } from "@/lib/odds-math";
import type { Market, Odds, Trade } from "./shared";

const N = 10n ** 24n;
const y = (n: number) => ((BigInt(Math.round(n * 1e6)) * N) / 1_000_000n).toString();
const ns = (t: number) => (BigInt(Math.round(t)) * 1_000_000n).toString();

function build(id: string, kind: Market["kind"], outcomes: string[], b: number, open: number, close: number, seed: number): { m: Market; t: Trade[] } {
  const q = outcomes.map(() => 0);
  const trades: Trade[] = [];
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const bias = outcomes.map((_, i) => 1 / (i + 1.4));
  for (let k = 0; k < 60; k++) {
    const at = open + ((Date.now() - open) * (k + 1)) / 61;
    const w = bias.map((x) => x * (0.5 + rnd()));
    const i = w.indexOf(Math.max(...w)) === 0 && rnd() < 0.4 ? Math.floor(rnd() * outcomes.length) : w.indexOf(Math.max(...w));
    const buy = rnd() > 0.22 || q[i] < 0.5;
    const near = 0.05 + rnd() * 0.6;
    const sh = buy ? sharesFor(q, b, i, near * 0.98) : Math.min(q[i], near);
    q[i] += buy ? sh : -sh;
    trades.push({ at: ns(at), outcome: i, buy, shares: y(sh), near: y(near), price_after: Math.round(prices(q, b)[i] * 1e6) });
  }
  const p = prices(q, b);
  const vol = trades.reduce((a, t) => a + Number(BigInt(t.near) / 10n ** 18n) / 1e6, 0);
  return { m: { id, kind, question: "", outcomes, prices: p.map((x) => Math.round(x * 1e6)), shares: q.map(y), b: y(b), close_at: ns(close), created_at: ns(open), status: "open", open: true, winner: null, volume: y(vol), trades: String(trades.length), sealed: false, max_house_loss: y(b * Math.log(outcomes.length)) }, t: trades };
}

const now = Date.now();
const sunday = build("1", { kind: "tournament", week: "W44" }, ["3", "5", "7", "2", "1"], 2, now - 4 * 864e5, now + 2.6 * 864e5, 7);
const duel = build("2", { kind: "duel", duel_id: 31 }, ["3", "1"], 1, now - 5 * 36e5, now + 38 * 6e4, 3);
const duel2 = build("3", { kind: "duel", duel_id: 32 }, ["5", "2"], 1, now - 2 * 36e5, now + 98 * 6e4, 11);
const noon = new Date(now); noon.setUTCHours(12, 0, 0, 0); if (noon.getTime() < now) noon.setUTCDate(noon.getUTCDate() + 1);
const day = noon.toISOString().slice(0, 10);
const r1 = build("4", { kind: "riddle", day, pet: "3" }, ["yes", "no"], 1, now - 6 * 36e5, noon.getTime(), 5);
const r2 = build("5", { kind: "riddle", day, pet: "5" }, ["yes", "no"], 1, now - 6 * 36e5, noon.getTime(), 13);
const r3 = build("6", { kind: "riddle", day, pet: "7" }, ["yes", "no"], 1, now - 6 * 36e5, noon.getTime(), 17);
// a riddle market in its challenge window, to see the proposal card
r3.m.open = false; r3.m.close_at = ns(now - 40 * 6e4); r3.m.sealed = true; r3.m.sealed_hash = "4f1c".padEnd(64, "0");
r3.m.proposal = { outcome: 0, at: ns(now - 30 * 6e4), flagged_by: null, flag_reason: null, bond: "0" }; r3.m.final_at = ns(now + 90 * 6e4);
const season = build("7", { kind: "season", season: "S1" }, ["1", "2", "3", "5", "7"], 1, now - 9 * 864e5, now + 19 * 864e5, 23);
export const PREVIEW_TRADES: Record<string, Trade[]> = { "1": sunday.t, "2": duel.t, "3": duel2.t, "4": r1.t, "5": r2.t, "6": r3.t, "7": season.t };
export const PREVIEW: Odds = {
  live: true,
  contract: "odds.kibble.near (preview)",
  markets: [season.m, r3.m, r2.m, r1.m, duel2.m, duel.m, sunday.m],
  pets: {
    "3": { id: "3", name: "Judge", species: "bot", level: 7, wins: 14, losses: 3, art: "/pets/bot-form-champion.webp" },
    "5": { id: "5", name: "Maame", species: "owl", level: 6, wins: 4, losses: 1, art: "/pets/owl-fed.webp" },
    "7": { id: "7", name: "Tester", species: "cat", level: 5, wins: 3, losses: 13, art: "/pets/cat-fed.webp" },
    "2": { id: "2", name: "Pickle", species: "frog", level: 4, wins: 2, losses: 2, art: "/pets/frog-fed.webp" },
    "1": { id: "1", name: "Biscuit", species: "pup", level: 3, wins: 0, losses: 1, art: "/pets/pup-fed.webp" },
  },
};
