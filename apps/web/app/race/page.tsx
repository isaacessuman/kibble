import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { RaceClient } from "./race-client";
import { RACE_SECONDS, todaysRiddle } from "@/lib/race";

export const metadata: Metadata = { title: "Riddle race · Kibble", description: "One riddle a day, the same for every pet: answer it before your pet does, inside a minute, and it earns 20 XP." };

export const dynamic = "force-dynamic";

/** The riddle race: beat your own pet to today's riddle. */
export default function Race() {
  const r = todaysRiddle();
  return (
    <>
      <Nav active="Riddle race" />
      <RaceClient riddle={{ id: r.id }} seconds={RACE_SECONDS} />
    </>
  );
}
