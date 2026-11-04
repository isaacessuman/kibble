"use client";
import { useState } from "react";
import type { KeyCheck } from "@/lib/tee-browser";

/* "Check it in this browser": re-runs the enclave hardware checks on each key's published evidence, here
   (lib/tee-browser.ts). The checker loads only when asked: it carries Intel's certificate code. */
export function BrowserCheck({ model }: { model: string }) {
  const [busy, setBusy] = useState(false);
  const [keys, setKeys] = useState<KeyCheck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null); setKeys(null);
    try {
      const { checkModelInBrowser } = await import("@/lib/tee-browser");
      setKeys(await checkModelInBrowser(model, async (address) => {
        const r = await fetch(`/api/prove/evidence?model=${encodeURIComponent(model)}&address=${address}`);
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "Could not read the evidence");
        return d;
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The check could not run");
    } finally {
      setBusy(false);
    }
  };
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const counted = keys?.flatMap((k) => k.lines).filter((l) => l.ok !== null) ?? [];
  const passed = counted.filter((l) => l.ok).length;
  return (
    <div className="pv-term pv-bcheck">
      <div className="pv-term__bar"><span>Check it in this browser: every key in {model}&apos;s history</span><button type="button" onClick={run} disabled={busy || !model}>{busy ? "Checking…" : keys ? "Run again" : "Run"}</button></div>
      <p className="pv-bcheck__note">Your browser reads each key&apos;s hash from pets.kibble.near itself, hashes the published report against it, and verifies Intel&apos;s quote here. Kibble&apos;s server only hands over the bytes and Intel&apos;s signed collateral, so it can&apos;t change the answer.</p>
      {error && <p className="pv-bcheck__bad">{error}</p>}
      {keys && (
        <ol className="pv-bcheck__out" aria-label="Results">
          <li className="pv-bcheck__sum"><b>{passed}/{counted.length} checks pass</b> in this browser</li>
          {keys.map((k) => [
            <li key={k.address} className="pv-bcheck__key">key {k.address.slice(0, 10)}…{k.address.slice(-4)} · counts from {day(k.activeFrom)}{k.retiredAt ? ` · retired ${day(k.retiredAt)}` : ""}</li>,
            ...k.lines.map((l) => <li key={`${k.address}${l.name}`} className={l.ok === false ? "is-bad" : l.ok === null ? "is-info" : ""}><span aria-hidden="true">{l.ok === true ? "✓" : l.ok === false ? "✗" : "ℹ"}</span> {l.name}{l.detail ? <small> · {l.detail}</small> : null}</li>),
          ])}
        </ol>
      )}
    </div>
  );
}
