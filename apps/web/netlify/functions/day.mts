import type { Config } from "@netlify/functions";

/* The town clock: once a day, ask the app to run the daily round. The app does the work; this
   function only knocks, with the shared secret. */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.netlify.app";
  const r = await fetch(`${site}/api/town/day`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "" } });
  console.log("daily round", r.status, (await r.text()).slice(0, 300));
};

export const config: Config = {
  schedule: "0 9 * * *",
};
