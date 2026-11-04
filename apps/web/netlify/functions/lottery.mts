import type { Config } from "@netlify/functions";

/* The lottery's draw (lib/lottery.ts): sales close Saturday 18:00 UTC and each week fixes its draw time on
   chain when it opens (the close plus a delay the admin sets, an hour by default). From the close to Sunday
   night this knocks every two minutes; the step draws once the week's draw time has come (the contract
   refuses earlier, and a second draw), then pays the winners. It also knocks for Monday's first ten minutes,
   so the new week opens at 00:00 rather than at the next hourly pass. It hands the work to the background town clock. */
export default async () => {
  const now = new Date();
  const d = now.getUTCDay(), h = now.getUTCHours();
  if (!((d === 6 && h >= 18) || d === 0 || (d === 1 && h === 0 && now.getUTCMinutes() < 10))) return;
  const site = process.env.URL ?? "https://playkibble.com";
  const r = await fetch(`${site}/.netlify/functions/town-background`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ job: "lottery" }) });
  console.log("lottery: handed to the background clock", r.status);
};

export const config: Config = {
  schedule: "*/2 * * * 0,1,6",
};
