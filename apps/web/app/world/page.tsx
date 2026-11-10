import { redirect } from "next/navigation";

/* The 3D world became the town. Old links keep working, with their ?look= and ?as=. */
export default async function World({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") q.set(k, v);
  redirect(`/town${q.size ? `?${q}` : ""}`);
}
