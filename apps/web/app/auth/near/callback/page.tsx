import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { CallbackClient } from "./callback-client";

export const metadata: Metadata = { title: "Signing in · Kibble", robots: { index: false } };

export default function Page() {
  return (
    <>
      <Nav />
      <CallbackClient />
    </>
  );
}
