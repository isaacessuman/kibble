"use client";

import { useEffect } from "react";

/* Any page that could not load: most often the public NEAR endpoint was busy for a moment. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const busy = /NEAR did not answer|429|fetch failed|timeout/i.test(error.message);
  // a server error's message is hidden in production (only its digest arrives), so it can't be read for "busy":
  // say what is usually true, without claiming it
  const server = !busy && !!error.digest;
  return (
    <main className="wrap" style={{ minHeight: "70vh", display: "grid", placeItems: "center", textAlign: "center", paddingBlock: 64 }}>
      <div className="stack" style={{ gap: 18, alignItems: "center", maxWidth: 520 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/mark@2x.webp" alt="" width={96} height={90} />
        <h1 className="display-lg" style={{ margin: 0 }}>{busy ? "NEAR is a little busy." : server ? "This page didn't load." : "Something went wrong."}</h1>
        <p className="body-lg muted" style={{ margin: 0 }}>
          {busy ? "The network did not answer in time. Your pet is fine; its page will load in a moment." : server ? "Most often the NEAR network didn't answer in time. Trying again usually fixes it." : "This page did not load. Trying again usually fixes it."}
        </p>
        <div className="row" style={{ gap: 10, justifyContent: "center" }}>
          <button type="button" className="kb-btn kb-btn--primary kb-btn--lg" onClick={() => reset()}>Try again</button>
          <a className="kb-btn kb-btn--secondary kb-btn--lg" href="/">Back to Kibble</a>
        </div>
      </div>
    </main>
  );
}
