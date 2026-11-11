import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { EarnClient } from "./earn-client";
import { rule } from "@/lib/odds-rules";
import "./earn.css";

export const metadata: Metadata = { title: "Earn · Kibble Liquidity Pool (KLP)", description: `Back the Kibble Liquidity Pool (KLP), the pool that takes the other side of every Kibble market: hold KLP shares, share the pool's market results and half of the house's half of the trading fees on markets that resolve (Kibble keeps the other half), with a ${rule("perfFee").value} fee on gains when you withdraw. You can lose most of a deposit.` };

export default function Earn() {
  return (
    <>
      <Nav active="Earn" />
      <main className="bk"><EarnClient /></main>
    </>
  );
}
