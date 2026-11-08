import type { Config } from "@netlify/functions";
import { timingSafeEqual } from "node:crypto";

/* The town clock's long jobs, run in the background (up to 15 minutes) instead of inside the
   scheduled knock, which Netlify stops after 30 seconds. It never does the work itself: it calls
   the app one short step at a time, each its own request, so every step has the full request
   time and one slow step can't take the rest down with it.
   POST {"job":"hourly"}, {"job":"day"} or {"job":"tournament","force":false} with the town clock's secret. */

const HOURLY = ["savings", "pets", "pings", "odds", "expire", "prune", "rivals", "stats", "riddles", "riddlestats", "ledger", "elo", "orders", "feeds", "lottery"];

export default async (req: Request) => {
  const secret = Netlify.env.get("DAY_SECRET") ?? "";
  const given = req.headers.get("x-day-secret") ?? "";
  if (!secret || Buffer.byteLength(given) !== Buffer.byteLength(secret) || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    console.log("town-background: not the town clock");
    return;
  }
  const site = Netlify.env.get("URL") ?? "https://playkibble.com";
  const body = (await req.json().catch(() => ({}))) as { job?: string; force?: boolean };
  // a background function is stopped at 15 minutes: no new knock starts past 13, so the run ends on its own
  // and whatever is left is done next hour
  const started = Date.now();
  const knock = async (path: string) => {
    if (Date.now() - started > 13 * 60_000) { console.log(path, "skipped: out of time this run"); return { status: 0, text: "out of time" }; }
    const t = Date.now();
    const r = await fetch(`${site}${path}`, { method: "POST", headers: { "x-day-secret": secret } }).catch((e: unknown) => ({ status: 0, text: async () => String(e) }));
    // a connection dropped mid-body is one failed step, not the end of the run (8 Nov scan)
    const text = (await r.text().catch((e: unknown) => `body lost: ${String(e)}`)).slice(0, 4000);
    console.log(path, r.status, `${Math.round((Date.now() - t) / 1000)}s`, text);
    return { status: r.status, text };
  };
  const tournament = async (force: boolean) => {
    // a few matches per request until the champion is crowned (seven matches in all). A step another
    // runner holds answers busy: wait for its lease rather than give up
    // one signed match a knock (each request is cut off at about a minute): 11 matches for 12 pets, with room for retries
    for (let i = 0; i < 45; i++) {
      const { status, text } = await knock(`/api/town/tournament?step=1${i === 0 && force ? "&force=1" : ""}`);
      if (status === 200 && text.includes('"done":true')) return;
      // the run's time is used up: stop here, the next clock pass carries on (5 Nov scan: it slept on until killed)
      if (text === "out of time") return;
      // nothing to play yet (no unfinished bracket, Sunday not come): stop rather than knock 25 times. A
      // knock that lands a moment before Sunday 10:00 waits out the seconds (here, not in the request)
      if (text.includes("plays from Sunday")) {
        const now = new Date();
        const ten = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 10);
        if (now.getUTCDay() === 0 && ten - now.getTime() > 0 && ten - now.getTime() < 120_000) { await new Promise((r) => setTimeout(r, ten - now.getTime() + 5_000)); continue; }
        return;
      }
      const busy = status === 200 && text.includes('"busy":true');
      await new Promise((r) => setTimeout(r, status !== 200 ? 20_000 : busy ? 30_000 : 1_000));
    }
  };
  // every two minutes (netlify/functions/duels.mts): accepted duels nobody finished, new challenges
  if (body.job === "duels") {
    await knock("/api/duel/sweep");
    // fight films in progress: one step each (lib/fight-film.ts; off until FIGHT_FILMS=1)
    await knock("/api/duel/films");
    // cross-chain adoptions paid but never finished by their page (lib/intents-adopt.ts sweepAdoptions)
    await knock("/api/adopt/intents/sweep");
    // new hires on NEAR Agent Market (lib/agent-market.ts; off until its token is set)
    await knock("/api/agent-market/tick");
    return;
  }
  if (body.job === "hourly") {
    for (const step of HOURLY) {
      let { status, text } = await knock(`/api/town/hunger?step=${step}`);
      // a riddle market that couldn't settle this time (a judge cut off by the request's minute, which ends
      // the request itself) is tried again a few times now, each with the verdicts already kept, rather than
      // an hour later
      // (the riddle step alone, so the bells, alerts and fees of the odds pass are never run twice; a 502 from
      // the request's own cut-off waits 30 s, past the pass still finishing)
      for (let i = 0; step === "odds" && i < 3 && text !== "out of time" && (status !== 200 || /riddle market \d+: (?!cracked|missed|never committed)/.test(text)); i++) {
        await new Promise((r) => setTimeout(r, status === 200 ? 5_000 : 30_000));
        ({ status, text } = await knock(`/api/town/hunger?step=oddsriddle`));
      }
    }
    // the riddle factory takes a few more steps an hour (write, check, write, ...) until the week's hundred
    // are written and checked
    for (let i = 0; i < 12; i++) {
      const { text } = await knock("/api/town/hunger?step=riddles");
      if (text.includes('"done":true')) break;
    }
    // from Sunday's start until Tuesday 10:00 UTC (the two days lib/tournament.ts activeWeek keeps a week
    // open), pick up a tournament an earlier run left unfinished (done at once if finished; a bracket
    // past midnight keeps the week it started in)
    const now = new Date();
    const d = now.getUTCDay(), h = now.getUTCHours();
    if ((d === 0 && h >= 10) || d === 1 || (d === 2 && h < 10)) await tournament(false);
  } else if (body.job === "day") {
    // the round in steps until every pet has had its turn, then the letters in steps until all are sent
    for (const step of ["round", "letters"]) {
      for (let i = 0; i < 12; i++) {
        const { status, text } = await knock(`/api/town/day?step=${step}`);
        if (status === 200 && text.includes('"done":true')) break;
        if (status !== 200) await new Promise((r) => setTimeout(r, 15_000));
      }
    }
  } else if (body.job === "lottery") {
    // Saturday 18:00 UTC to Sunday night, every two minutes (netlify/functions/lottery.mts): the week's draw
    // once its draw time has come, then its winners paid
    await knock("/api/town/hunger?step=lottery");
  } else if (body.job === "tournament") {
    await tournament(Boolean(body.force));
  } else console.log("town-background: unknown job", body.job);
};

export const config: Config = { background: true };
