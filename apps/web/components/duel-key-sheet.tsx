"use client";

import { useState } from "react";

/* The one-time duel key offer (lib/duel-key.ts), shown the first time a wallet owner would otherwise
   sign a duel call in their wallet: approve once and never again, or keep using the wallet. */
export function KeySheet({ name, onApprove, onSkip, onClose }: { name: string; onApprove: () => Promise<void>; onSkip: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="duelkey-title" style={{ position: "fixed", inset: 0, zIndex: 80, display: "flex", alignItems: "flex-end", justifyContent: "center", background: "rgba(31,26,46,.45)" }} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div style={{ width: "min(560px, 100%)", maxHeight: "calc(100dvh - 24px)", overflow: "auto", background: "var(--cream-000)", borderRadius: "28px 28px 0 0", padding: "20px 22px calc(24px + env(safe-area-inset-bottom, 0px))", display: "flex", flexDirection: "column", gap: 16, boxSizing: "border-box" }}>
        <span className="label muted">Once on this device</span>
        <h2 id="duelkey-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 30, lineHeight: 1.05 }}>Let {name} take duels with one tap</h2>
        <p className="body muted" style={{ margin: 0 }}>Approve once in your wallet. It adds a duel key to your account, kept on this device, so sending or accepting a challenge here doesn&apos;t open your wallet until its 0.25 NEAR of gas is used up.</p>
        <div style={{ background: "var(--cream-100)", borderRadius: 20, padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
          <b style={{ color: "var(--mint)", fontSize: 14 }}>The duel key can</b><span>Send, accept, turn down and take back riddle duels, and end one left without a verdict as a draw: after a day, or three days once its riddle is drawn</span>
          <b style={{ color: "var(--coral)", fontSize: 14, marginTop: 6 }}>It can never</b><span>Send NEAR, sell a pet or move it, or stake more than {name}&apos;s level allows</span>
        </div>
        <span className="small muted">Its gas (about 0.002 NEAR a duel) comes from your account, up to 0.25 NEAR in all. Stakes still come from the pet&apos;s bowl.</span>
        <button type="button" className="kb-btn kb-btn--primary" style={{ minHeight: 56, fontSize: 18 }} disabled={busy} onClick={async () => { setBusy(true); await onApprove(); setBusy(false); }}>{busy ? "Confirm in your wallet…" : "Approve once and continue"}</button>
        <button type="button" className="kb-btn kb-btn--ghost" disabled={busy} onClick={onSkip}>Ask my wallet every time</button>
      </div>
    </div>
  );
}
