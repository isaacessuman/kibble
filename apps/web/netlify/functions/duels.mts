import type { Config } from "@netlify/functions";

/* Every two minutes: run any accepted duel nobody finished and announce new challenges (lib/duel-sweep.ts),
   then finish paid cross-chain adoptions whose page never came back (lib/intents-adopt.ts).
   A scheduled function is stopped after 30 seconds, so it only knocks; the sweep runs in the background
   town clock (town-background, up to 15 minutes), which answers 202 at once. */
export default async () => {
  const site = process.env.URL ?? "https://playkibble.com";
  const r = await fetch(`${site}/.netlify/functions/town-background`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ job: "duels" }) });
  console.log("duels: handed to the background clock", r.status);
};

export const config: Config = {
  schedule: "*/2 * * * *",
};
