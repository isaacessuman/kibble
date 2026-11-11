import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { MoveClient } from "./move-client";

export const metadata: Metadata = { title: "Bring or restore your pets · Kibble", robots: { index: false } };

export default function Page() {
  return (
    <>
      <Nav />
      <MoveClient />
    </>
  );
}
