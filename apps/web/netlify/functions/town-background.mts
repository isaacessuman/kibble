import type { Config } from "@netlify/functions";

/* The town clock's long jobs, run in the background (up to 15 minutes) instead of inside the
   scheduled knock, which Netlify stops after 30 seconds. It never does the work itself: it calls
   the app one short step at a time, each its own request, so every step has the full request
   time and one slow step can't take the rest down with it.
   POST {"job":"hourly"}, {"job":"day"} or {"job":"tournament","force":false} with the town clock's secret. */

const HOURLY = ["savings", "pets", "pings", "odds", "expire"];

export default async (req: Request) => {
  const secret = Netlify.env.get("DAY_SECRET") ?? "";
  if (!secret || req.headers.get("x-day-secret") !== secret) {
    console.log("town-background: not the town clock");
    return;
  }
  const site = Netlify.env.get("URL") ?? "https://playkibble.netlify.app";
  const body = (await req.json().catch(() => ({}))) as { job?: string; force?: boolean };
  const knock = async (path: string) => {
    const t = Date.now();
    const r = await fetch(`${site}${path}`, { method: "POST", headers: { "x-day-secret": secret } }).catch((e: unknown) => ({ status: 0, text: async () => String(e) }));
    const text = (await r.text()).slice(0, 300);
    console.log(path, r.status, `${Math.round((Date.now() - t) / 1000)}s`, text);
    return { status: r.status, text };
  };
  if (body.job === "hourly") {
    for (const step of HOURLY) await knock(`/api/town/hunger?step=${step}`);
  } else if (body.job === "day") {
    await knock("/api/town/day");
  } else if (body.job === "tournament") {
    // a handful of matches per request until the champion is crowned (seven matches in all)
    for (let i = 0; i < 20; i++) {
      const { status, text } = await knock(`/api/town/tournament?step=1${i === 0 && body.force ? "&force=1" : ""}`);
      if (status === 200 && text.includes('"done":true')) break;
      await new Promise((r) => setTimeout(r, status === 200 ? 1_000 : 20_000));
    }
  } else console.log("town-background: unknown job", body.job);
};

export const config: Config = { background: true };
