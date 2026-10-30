import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { EarnClient } from "./earn-client";
import "./earn.css";

export const metadata: Metadata = { title: "Earn · Kibble Liquidity Pool (KLP)", description: "Back the Kibble Liquidity Pool, the counterparty to every Kibble market. KLP holders share the house's half of trading fees after Kibble's 50% cut, and pay 15% of any gain when they withdraw." };

export default function Earn() {
  return (
    <>
      <Nav active="Earn" />
      <main className="bk"><EarnClient /></main>
    </>
  );
}
