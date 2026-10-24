import { Nav } from "@/components/kibble";
import { RaceClient } from "./race-client";
import { RACE_SECONDS, todaysRiddle } from "@/lib/race";

export const dynamic = "force-dynamic";

/** The riddle race: beat your own pet to today's riddle. */
export default function Race() {
  const r = todaysRiddle();
  return (
    <>
      <Nav active="My pets" />
      <RaceClient riddle={{ id: r.id, text: r.text, hint: r.hint }} seconds={RACE_SECONDS} />
    </>
  );
}
