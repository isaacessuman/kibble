import { Suspense } from "react";
import { Nav } from "@/components/kibble";
import { TradeClient } from "./trade-client";

export const metadata = { title: "Trade · Kibble Odds", description: "Season shares: one per pet, priced by trades all season as each Sunday's result comes in, with candlesticks, a price ladder and a two-sided order form." };

export default function Trade() {
  return (
    <>
      <Nav active="Trade odds" />
      <main className="kt-page"><Suspense><TradeClient /></Suspense></main>
    </>
  );
}
