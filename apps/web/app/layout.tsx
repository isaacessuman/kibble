import type { Metadata } from "next";
import { headers } from "next/headers";
import { refreshNearPrice } from "@/lib/near";
import "./tokens.css";
import "./components.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kibble",
  description: "A digital pet that is alive because it pays its own bills. Built on NEAR.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nearUsd = await refreshNearPrice();
  // per-request CSP nonce from proxy.ts (Next.js stamps its own scripts; this one is ours)
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" data-near-usd={nearUsd.toFixed(4)}>
      <head>
        {/* the saved theme, before first paint: "light" or "dark" pins it; nothing saved follows the system */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("kibble.theme");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t)}}catch(e){}`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600&family=Nunito:wght@500;600;700;800&family=DM+Mono:wght@500&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
