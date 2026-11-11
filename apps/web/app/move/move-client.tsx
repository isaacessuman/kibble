"use client";

import { useEffect, useState } from "react";
import { Button, PageHero } from "@/components/kibble";
import { receivePets } from "@/lib/move";
import { allSessions, importSessions } from "@/lib/session";
import { rpcPost } from "@/lib/browser-rpc";
import { parseKey } from "near-kit";

/** A recovery file's keys, checked on chain before they are kept: the pets key must still be on the account. */
async function restore(text: string): Promise<string> {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("That isn't a Kibble recovery file (it should be the .json file saved at adoption)."); }
  const accountId = String(o.accountId ?? ""), petsKey = String(o.petsKey ?? "");
  if (!accountId || !petsKey.startsWith("ed25519:")) throw new Error("That file has no guest pet keys in it.");
  const pub = String(parseKey(petsKey).publicKey);
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "final", account_id: accountId, public_key: pub } }) });
  const j = (await r.json()) as { result?: unknown; error?: unknown };
  if (!j.result) throw new Error("NEAR doesn't know these keys for that account any more (a wallet may have been linked since). Connect that wallet instead.");
  const added = importSessions([o]);
  return added.length ? `${added[0].petName} is back in this browser.` : "That pet was already here.";
}

/* playkibble.com/move: opened by the old address (playkibble.netlify.app) to receive its guest pets
   (lib/move.ts). Only that address, in the tab that opened this one, can hand pets over. */
export function MoveClient() {
  const [res, setRes] = useState<{ added: string[]; total: number } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    // a reload of this page after the move has nothing to receive: the pets are already here
    receivePets().then(setRes).catch(() => { const here = allSessions(); if (here.length) setRes({ added: [], total: here.length }); else setErr(true); });
  }, []);
  return (
    <main>
      <PageHero compact tone="mint" art="/town/places/lawn.jpg" eyebrow="Moving house" title="Your pets, at their new address." lede="Kibble moved from playkibble.netlify.app to playkibble.com. Guest pets are kept in your browser, so they come across from the old address. On a new device, or after clearing your browser, restore a guest pet from its recovery file below." />
      <section className="wrap" style={{ paddingBlock: 32, display: "grid", gap: 14, maxWidth: 640 }}>
        {!res && !err && <p className="body">Bringing your pets over…</p>}
        {res && (res.added.length
          ? <><p className="body"><b>{res.added.join(", ")}</b> {res.added.length === 1 ? "is" : "are"} here now. Everything else (their bowls, savings and memories) never lived in this browser. The one exception is Sealed chats: their copies stay in the browser that sent them.</p><Button href="/my">See my pets</Button></>
          : <><p className="body">{res.total ? "Your pets were already here." : "There were no guest pets to bring."}</p><Button href="/my">My pets</Button></>)}
        {err && <><p className="body">Open this from the old address: go to playkibble.netlify.app and tap <b>Move my pets</b> in the bar at the top. If you have a recovery file, use the box below instead. If you signed in with a wallet, connect it here; nothing needs moving.</p><Button variant="secondary" href="/">Go to Kibble</Button></>}
        <RestoreFile />
      </section>
    </main>
  );
}

/* A guest pet on a new device or after clearing the browser: paste or pick the recovery file saved at adoption
   (5 Nov scan: the adopt page promised this, but /move only received pets from the old address). */
function RestoreFile() {
  const [text, setText] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (t: string) => restore(t).then((m) => setNote({ ok: true, text: m }), (e) => setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't read that file" }));
  return (
    <div className="card stack" style={{ gap: 10, marginTop: 12 }}>
      <b>Restore a guest pet from its recovery file</b>
      <span className="small muted">The file stays in this browser: its keys are checked against NEAR and kept here, never sent to Kibble.</span>
      <input type="file" accept="application/json,.json" aria-label="Recovery file" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then(run); }} />
      <textarea className="input" rows={4} style={{ fontFamily: "var(--font-mono)", fontSize: 12 }} placeholder="…or paste the file's contents here" value={text} onChange={(e) => setText(e.target.value)} aria-label="Recovery file contents" />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><Button variant="secondary" onClick={() => run(text)} disabled={!text.trim()}>Restore</Button>{note?.ok && <Button href="/my">See my pets</Button>}</div>
      {note && <span className="small" style={{ fontWeight: 700, color: note.ok ? "var(--mint)" : "var(--coral)" }}>{note.text}</span>}
    </div>
  );
}
