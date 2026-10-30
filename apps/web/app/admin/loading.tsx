import { Nav } from "@/components/kibble";
import { BowlLoader } from "@/components/bowl-loader";

/** Shown at once when the control room is opened or refreshed: a fresh read of the books takes a while. */
export default function Loading() {
  return (
    <>
      <Nav active="Admin" />
      <BowlLoader label="Reading the books from mainnet…" />
    </>
  );
}
