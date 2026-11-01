import type { Config } from "@netlify/functions";

/* Sunday at 10:00 UTC: hand the weekly tournament to the background town clock, which plays it a few matches at a time.
   A scheduled function is stopped after 30 seconds, so it only knocks; the work runs in
   town-background (up to 15 minutes), which answers 202 at once. */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.com";
  const r = await fetch(`${site}/.netlify/functions/town-background`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ job: "tournament" }) });
  console.log("tournament: handed to the background clock", r.status);
};

export const config: Config = {
  // 10:00 starts it; every quarter hour until 12:45 picks it up again (a background run lasts 15 minutes,
  // and a finished bracket answers done at once)
  schedule: "0,15,30,45 10-12 * * 0",
};
