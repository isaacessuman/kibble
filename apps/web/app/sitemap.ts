import type { MetadataRoute } from "next";
import { getPetsPage, getTotalPets } from "@/lib/near";

const SITE = process.env.URL ?? "https://playkibble.com";
export const revalidate = 3600;

/* The public pages, and every pet's own page (pets are public; their chats are not). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = ["", "/adopt", "/town", "/arena", "/tournament", "/odds", "/predict", "/trade", "/earn", "/odds/rules", "/odds/lottery", "/errands", "/hire", "/market", "/leaderboard", "/race", "/shop", "/stats", "/guide", "/judges", "/prove", "/shelter", "/breed", "/rob"];
  const now = new Date();
  const out: MetadataRoute.Sitemap = pages.map((p) => ({ url: `${SITE}${p}`, lastModified: now, changeFrequency: p === "" ? "daily" : "weekly", priority: p === "" ? 1 : 0.6 }));
  const total = await getTotalPets().catch(() => 0);
  for (let from = 0; from < Math.min(total, 300); from += 100) {
    for (const p of await getPetsPage(from, 100).catch(() => [])) if (!p.abandoned) out.push({ url: `${SITE}/pet/${p.id}`, lastModified: now, changeFrequency: "daily", priority: 0.4 });
  }
  return out;
}
