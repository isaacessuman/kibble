import { Nav } from "@/components/kibble";

/** Shown at once when the control room is opened or refreshed: a fresh read of the books takes a while. */
export default function Loading() {
  return (
    <>
      <Nav active="Admin" />
      <main className="wrap section">
        <p className="body">Opening the control room: reading the books from mainnet…</p>
      </main>
    </>
  );
}
