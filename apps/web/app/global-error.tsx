"use client";

import { useEffect } from "react";

/* The last net (12 Nov): an error in the root layout itself, which app/error.tsx can't catch. It replaces the
   whole document, so it brings its own <html> and plain styles instead of the site's stylesheet. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const btn = { font: "700 16px system-ui, sans-serif", padding: "12px 20px", borderRadius: 999, border: "2px solid #1f1a2e", cursor: "pointer", textDecoration: "none" } as const;
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#fbf7ef", color: "#1f1a2e", font: "16px/1.5 system-ui, sans-serif", textAlign: "center", padding: "0 16px" }}>
        <main style={{ maxWidth: 520, display: "grid", gap: 16, justifyItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark@2x.webp" alt="" width={96} height={90} />
          <h1 style={{ margin: 0, font: "700 34px/1.15 system-ui, sans-serif" }}>Something went wrong.</h1>
          <p style={{ margin: 0, color: "#5b5470" }}>Kibble didn&apos;t load this time. Trying again usually fixes it; your pet is safe on NEAR.</p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
            <button type="button" onClick={() => reset()} style={{ ...btn, background: "#ff7a1a", color: "#1f1a2e" }}>Try again</button>
            <a href="/" style={{ ...btn, background: "transparent", color: "#1f1a2e" }}>Back to Kibble</a>
          </div>
        </main>
      </body>
    </html>
  );
}
