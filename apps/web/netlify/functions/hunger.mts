import type { Config } from "@netlify/functions";

/* Once an hour: ask the app to look at every pet's bowl (care log, growing up, hunger pings). */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.netlify.app";
  const r = await fetch(`${site}/api/town/hunger`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "" } });
  console.log("hunger check", r.status, (await r.text()).slice(0, 300));
};

export const config: Config = {
  schedule: "17 * * * *",
};
