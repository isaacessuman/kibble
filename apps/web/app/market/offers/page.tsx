import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { MARKET, marketLive } from "@/lib/market";
import { InboxClient } from "./inbox-client";
import "../market.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your pets in the market · Kibble market", description: "Offers on your pets, the wanted ads they fit, and your own offers." };

/* The owner's inbox: offers on the pets this wallet owns (each accepted on the pet's stall), the wanted ads they
   fit, this wallet's own offers, and any payment waiting for it. */
export default async function Offers() {
  const live = await marketLive();
  return (
    <>
      <Nav active="Market" />
      <InboxClient live={live} market={MARKET} />
    </>
  );
}
