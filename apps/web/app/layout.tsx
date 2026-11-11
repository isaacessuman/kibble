import { RefCapture } from "@/components/ref-capture";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { displayNearPrice } from "@/lib/near";
import "./tokens.css";
import "./components.css";
import "./globals.css";
import { InstallPrompt } from "@/components/install-prompt";
import { BackToTown } from "@/components/back-to-town";
import { MoveBar } from "@/components/move-bar";
import { ModalFocus } from "@/components/modal-focus";

export const metadata: Metadata = {
  // share cards need absolute image addresses (without this they pointed at localhost:3000, 1 Nov scan)
  metadataBase: new URL(process.env.URL ?? "https://playkibble.com"),
  // a page with no card of its own shares the Kibble mark
  openGraph: { images: ["/brand/mark-og.png"] },
  twitter: { card: "summary" },
  title: "Kibble: a digital pet that pays its own bills",
  description: "A digital pet on NEAR that pays for its own private AI thoughts from its own bowl, gets hungry, and earns its dinner. Walk Kibble Town in 3D as your pet.",
  // added to an iPhone's home screen it opens full screen, named Kibble
  appleWebApp: { capable: true, title: "Kibble", statusBarStyle: "default" },
};
export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#fbf7ef" }, { media: "(prefers-color-scheme: dark)", color: "#1f1a2e" }],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nearUsd = await displayNearPrice();
  // per-request CSP nonce from proxy.ts (Next.js stamps its own scripts; this one is ours)
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html suppressHydrationWarning lang="en" data-near-usd={nearUsd.toFixed(4)}>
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
          href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600&family=Nunito:wght@500;600;700;800&family=DM+Mono:wght@500&family=Patrick+Hand&display=swap"
        />
      </head>
      <body>{children}<BackToTown /><InstallPrompt /><MoveBar /><RefCapture /><ModalFocus /></body>
    </html>
  );
}
