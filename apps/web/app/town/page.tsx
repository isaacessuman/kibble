import { Nav } from "@/components/kibble";
import { livePets } from "@/lib/live";
import { TownClient } from "./town-client";
import "./town.css";

export const dynamic = "force-dynamic";

/** Kibble Town: every live pet on one lawn. */
export default async function Town() {
  const pets = await livePets("oldest");
  return (
    <>
      <Nav active="Town" />
      <TownClient pets={pets} />
    </>
  );
}
