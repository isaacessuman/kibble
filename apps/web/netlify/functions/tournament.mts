import type { Config } from "@netlify/functions";

/* Sunday at 10:00 UTC: hand the weekly tournament to the background town clock, which plays it a few matches at a time.
   A scheduled function is stopped after 30 seconds, so it only knocks; the work runs in
   town-background (up to 15 minutes), which answers 202 at once. */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.netlify.app";
  const r = await fetch(`${site}/.netlify/functions/town-background`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ job: "tournament" }) });
  console.log("tournament: handed to the background clock", r.status);
};

export const config: Config = {
  schedule: "0 10 * * 0",
};
