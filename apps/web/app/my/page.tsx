import { Nav } from "@/components/kibble";
import { MyPets } from "./my-client";

export const dynamic = "force-dynamic";

export default function MyPetsPage() {
  return (
    <>
      <Nav active="My pets" />
      <MyPets />
    </>
  );
}
