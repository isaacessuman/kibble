import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { MyPets } from "./my-client";
import "./my.css";

export const metadata: Metadata = { title: "My pets · Kibble", description: "Your pets on NEAR: their bowls, their diaries, and what they did today." };

export const dynamic = "force-dynamic";

export default function MyPetsPage() {
  return (
    <>
      <Nav active="My pets" />
      <MyPets />
    </>
  );
}
