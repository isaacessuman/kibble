import { Suspense } from "react";
import { Nav } from "@/components/kibble";
import { ShopClient } from "./shop-client";
import "./shop.css";
import "./fitting.css";

export const metadata = { title: "Shop · Kibble", description: "The fitting room: try outfits, rooms, colours, frames and voices on your pet before you buy. Cosmetics only: nothing here touches Predict or Trade." };

export default function Shop() {
  return (
    <>
      <Nav active="Shop" />
      <main className="sh-page"><Suspense><ShopClient /></Suspense></main>
    </>
  );
}
