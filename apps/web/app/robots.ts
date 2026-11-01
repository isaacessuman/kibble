import type { MetadataRoute } from "next";

const SITE = process.env.URL ?? "https://playkibble.com";

/* What search engines may read: the public pages, not the API, the admin page or the one-off flows
   (moving a pet, the Telegram app). */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/admin", "/move", "/tg", "/back"] }],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
