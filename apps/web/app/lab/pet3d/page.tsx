import { notFound } from "next/navigation";
import { Lab } from "./lab";

// A local test bench for the 3D pets; not served in production.
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Lab />;
}
