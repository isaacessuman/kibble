/* Where the server fetches the site's own static files from. Fixed by configuration, never the
   request's Host: a forwarded host must not choose where a model is read from while the result is
   cached under a key without it. In development the local server serves them. */
const SITE = (process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com").replace(/\/+$/, "");

export const siteOrigin = (req: Request) => (process.env.NODE_ENV === "development" ? new URL(req.url).origin : SITE);
