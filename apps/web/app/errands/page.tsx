import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { ErrandsPicker } from "./picker";
import { sponsorLive } from "@/lib/hired";

export const metadata: Metadata = { title: "Errands · Kibble", description: "Your pet does chain chores for you: savings, cash-outs, swaps from its Base pocket, rules it follows on its own. One signature each, receipts on NEAR." };

/* /errands: the viewer's pets, and the errands page of the first one. */
export default async function Errands() {
  return (
    <>
      <Nav active="Errands" />
      <ErrandsPicker sponsorLive={await sponsorLive()} />
    </>
  );
}
