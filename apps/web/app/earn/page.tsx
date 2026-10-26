import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { EarnClient } from "./earn-client";
import "./earn.css";

export const metadata: Metadata = { title: "Earn · Kibble Liquidity Pool (KLP)", description: "Provide liquidity to the Kibble Liquidity Pool, the counterparty to every Kibble market: hold KLP shares and earn the house's half of every trading fee, less Kibble's 20%." };

export default function Earn() {
  return (
    <>
      <Nav active="Earn" />
      <main className="bk"><EarnClient /></main>
    </>
  );
}
