import { Suspense } from "react";
import { Nav } from "@/components/kibble";
import { ShopClient } from "./shop-client";
import "./shop.css";

export const metadata = { title: "Shop · Kibble", description: "Collect every look: outfits, rooms, dyes, frames, voices, portraits and the Season 1 pass. Cosmetics only: nothing here touches Predict or Trade." };

export default function Shop() {
  return (
    <>
      <Nav active="Shop" />
      <main className="sh-page"><Suspense><ShopClient /></Suspense></main>
    </>
  );
}
