import { Nav } from "@/components/kibble";
import { BowlLoader } from "@/components/bowl-loader";

/** Shown at once on any page change while the next page is being made. */
export default function Loading() {
  return (
    <>
      <Nav />
      <BowlLoader />
    </>
  );
}
