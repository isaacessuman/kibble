import { Suspense } from "react";
import { Nav } from "@/components/kibble";
import { TradeClient } from "./trade-client";

export const metadata = { title: "Trade · Kibble Odds", description: "Pet shares as pairs with candlesticks, a price ladder and a two-sided order form. Each winning share pays 1 NEAR." };

export default function Trade() {
  return (
    <>
      <Nav active="Trade odds" />
      <main className="kt-page"><Suspense><TradeClient /></Suspense></main>
    </>
  );
}
