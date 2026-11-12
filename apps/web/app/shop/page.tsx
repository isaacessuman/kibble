import { Suspense } from "react";
import { preload } from "react-dom";
import { Nav } from "@/components/kibble";
import { ShopClient } from "./shop-client";
import "./shop.css";
import "./fitting.css";

export const metadata = { title: "Shop · Kibble", description: "The fitting room: try outfits, rooms, colours, frames and voices on your pet before you buy. Cosmetics only: nothing here touches Predict or Trade." };

export default function Shop() {
  // the fitting room opens on a pup: fetch its 3D model while the page is still starting up
  preload("/pets/3d/lite/pup.glb", { as: "fetch", crossOrigin: "anonymous" });
  return (
    <>
      <Nav active="Shop" />
      <main className="sh-page"><Suspense><ShopClient /></Suspense></main>
    </>
  );
}
