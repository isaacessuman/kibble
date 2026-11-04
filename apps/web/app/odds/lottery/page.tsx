import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { LOTTERY } from "@/lib/lottery";
import { lotteryPublic } from "@/lib/lottery-view";
import { LotteryClient } from "./lottery-client";
import { FEE_BPS } from "@/lib/lottery-math";
import "./lottery.css";

export const metadata: Metadata = {
  title: "Lottery · Kibble Odds",
  description: `One pet, one pot, every week: buy tickets on pets, and after sales close on Saturday NEAR's block randomness draws one pet, every pet with the same chance. Its tickets share the pot (${100 - Number(FEE_BPS) / 100}% of the week's sales plus any rollover), on chain.`,
};
export const dynamic = "force-dynamic";

/* The weekly pet lottery (Isaac's picks 4 Nov: B, B, A, C): the prize-wheel header with the live pot, the
   payout table (what a ticket on each pet pays if it is drawn now), the side panel to buy, and the reveal
   of the last draw with its receipt, checked in the browser against the chain. Every number is read from
   lottery.kibble.near (lib/lottery.ts); the page never decides anything. */
export default async function Lottery() {
  const initial = await lotteryPublic().catch(() => null);
  return (
    <>
      <Nav active="Lottery" />
      <LotteryClient initial={initial} contract={LOTTERY} />
    </>
  );
}
