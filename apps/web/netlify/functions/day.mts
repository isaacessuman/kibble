import type { Config } from "@netlify/functions";

/* The town clock: once a day, hand the daily round (and the letters) to the background town clock.
   A scheduled function is stopped after 30 seconds, so it only knocks. */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.netlify.app";
  const r = await fetch(`${site}/.netlify/functions/town-background`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ job: "day" }) });
  console.log("day: handed to the background clock", r.status);
};

export const config: Config = {
  schedule: "0 9 * * *",
};
