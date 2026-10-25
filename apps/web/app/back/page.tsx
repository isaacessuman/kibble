import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { BackClient } from "./back-client";
import "./back.css";

export const metadata: Metadata = { title: "Back the market · Kibble Odds", description: "Put NEAR into the pool that backs every Kibble market, own pool shares, and earn the house's half of every trading fee." };

export default function Back() {
  return (
    <>
      <Nav active="Back the market" />
      <main className="bk"><BackClient /></main>
    </>
  );
}
