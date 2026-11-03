import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { RaceClient } from "./race-client";
import { RACE_SECONDS, todaysRiddle } from "@/lib/race";

export const metadata: Metadata = { title: "Race your pet · Kibble", description: "Race your own pet to today's riddle." };

export const dynamic = "force-dynamic";

/** The riddle race: beat your own pet to today's riddle. */
export default function Race() {
  const r = todaysRiddle();
  return (
    <>
      <Nav active="My pets" />
      <RaceClient riddle={{ id: r.id }} seconds={RACE_SECONDS} />
    </>
  );
}
