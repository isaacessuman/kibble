"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { nearAuthFinishRedirect } from "@/lib/near-auth";

/* Where login.auth.near.org sends the player back (the registered callback). A popup sign-in normally answers
   its opener by message and never loads this page; if it does land here, the answer is handed to the opener
   the same way. A full-page sign-in (pop-ups blocked) is finished here and returns to the page it began on. */
export function CallbackClient() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const code = q.get("code");
    const state = q.get("state");
    const failed = q.get("error_description") ?? q.get("error");
    if (window.opener && window.opener !== window && (code || failed)) {
      const response = failed ? { error: q.get("error") ?? "access_denied", error_description: failed, state } : { code, state };
      window.opener.postMessage({ type: "authorization_response", response }, window.location.origin);
      window.close();
      return;
    }
    if (failed) { setError(failed); return; }
    if (!code || !state) { router.replace("/"); return; }
    nearAuthFinishRedirect().then((to) => router.replace(to)).catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not finish signing in"));
  }, [router]);
  return (
    <main className="wrap" style={{ padding: "48px 0", textAlign: "center" }}>
      {error ? <p role="alert">Signing in didn&apos;t finish: {error}</p> : <p className="muted">Signing you in…</p>}
    </main>
  );
}
