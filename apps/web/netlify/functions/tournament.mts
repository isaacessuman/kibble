import type { Config } from "@netlify/functions";

/* Sunday at 10:00 UTC: ask the app to run the weekly tournament. */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.netlify.app";
  const r = await fetch(`${site}/api/town/tournament`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "" } });
  console.log("tournament", r.status, (await r.text()).slice(0, 300));
};

export const config: Config = {
  schedule: "0 10 * * 0",
};
