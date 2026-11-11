import Link from "next/link";
import { Nav } from "@/components/kibble";

/* A page that doesn't exist: a pet, a duel or an errand with that number, or a mistyped address. */
export default function NotFound() {
  return (
    <>
      <Nav />
      <main className="wrap" style={{ minHeight: "60vh", display: "grid", placeItems: "center", textAlign: "center", paddingBlock: 64 }}>
        <div className="stack" style={{ gap: 18, alignItems: "center", maxWidth: 520 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark@2x.webp" alt="" width={96} height={90} />
          <h1 className="display-lg" style={{ margin: 0 }}>Nothing lives here.</h1>
          <p className="body-lg muted" style={{ margin: 0 }}>There is no pet, duel or page at this address. It may have a different number, or it may not have been born yet.</p>
          <div className="row" style={{ gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <Link className="kb-btn kb-btn--primary kb-btn--lg" href="/">Back to Kibble</Link>
            <Link className="kb-btn kb-btn--secondary kb-btn--lg" href="/town">Walk Kibble Town</Link>
          </div>
        </div>
      </main>
    </>
  );
}
