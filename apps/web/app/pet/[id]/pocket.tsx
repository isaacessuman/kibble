"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Strip } from "@/components/kibble";
import { useWallet, describeTxError } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";
import { pocketOutstanding, pocketRefusal } from "@/lib/pocket-words";

/* The pocket card: the pet's Base address and USDC, and for a wallet owner, a way to spend from
   it. Each spend is three steps the owner can watch: the app prepares the transfer and its hash,
   the wallet asks pets.kibble.near to have the hash signed by the MPC (pocket_sign), and the app
   puts the signature on the transaction and sends it to Base. A stamp goes in the passport. */

type State = { address: string; usdc: string; eth: string; path: string; explorer: string; stamps: Array<{ at: number; txHash: string; to: string; amount: string; what: string }>; epoch?: number | null; nextNonce?: number | null; inheritedBelow?: number | null; baseNonce?: number | null };

export function Pocket({ petId, petName, token, isOwner }: { petId: string; petName: string; token?: string; isOwner: boolean }) {
  const wallet = useWallet();
  const [state, setState] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("0.10");
  const [what, setWhat] = useState("");
  const [step, setStep] = useState<"" | "prepare" | "sign" | "broadcast">("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ txHash: string; explorer: string } | null>(null);
  const load = () => fetch(`/api/pet/${petId}/pocket`).then((r) => r.json()).then((d) => { if (d.address) setState(d); }).catch(() => undefined);
  useEffect(() => { load(); }, [petId]); // eslint-disable-line react-hooks/exhaustive-deps

  const spend = async () => {
    if (!token) return;
    setError(null);
    setDone(null);
    try {
      setStep("prepare");
      const p = await fetch(`/api/pet/${petId}/pocket`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "prepare", to, amount }) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as { hash: string; payload: number[]; version?: number; epoch?: number; contractTx?: unknown }; });
      setStep("sign");
      // v11 takes the whole transaction and the pocket epoch; v10 takes the hash
      const args = p.version === 11 ? { pet_id: petId, epoch: p.epoch, tx: p.contractTx } : { pet_id: petId, payload: p.payload };
      const outcome = (await wallet.call(PETS, "pocket_sign", args, "1", "300000000000000")) as { status?: { SuccessValue?: string } } | undefined;
      const encoded = outcome?.status?.SuccessValue;
      if (!encoded) throw new Error("The wallet did not return the signature");
      const signature = JSON.parse(atob(encoded));
      // null: the MPC signer never answered and the contract counted nothing (pets after 5 Nov)
      if (!signature) throw new Error("The signer didn't return a signature, so nothing was signed. Try again in a minute.");
      setStep("broadcast");
      const b = await fetch(`/api/pet/${petId}/pocket`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "broadcast", hash: p.hash, signature, what }) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as { txHash: string; explorer: string }; });
      setDone(b);
      setOpen(false);
      load();
    } catch (e) {
      setError(pocketRefusal(e) ?? describeTxError(e, "The spend did not go through"));
    } finally {
      setStep("");
    }
  };

  if (!state) return null;
  const canSpend = isOwner && !!wallet.account && !!token;
  const out = pocketOutstanding({ epoch: state.epoch ?? null, nextNonce: state.nextNonce ?? null, inheritedBelow: state.inheritedBelow ?? null, baseNonce: state.baseNonce ?? null });
  return (
    <div className="card stack" style={{ gap: 10 }} aria-label="Pocket">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <span className="label" style={{ color: "var(--sky)" }}>Pocket on Base</span>
        <a className="small" href={`/passport/${petId}`}>Passport · {state.stamps.length} {state.stamps.length === 1 ? "stamp" : "stamps"}</a>
      </div>
      <div className="row" style={{ gap: 16, flexWrap: "wrap", alignItems: "baseline" }}>
        <span className="display-md">{Number(state.usdc).toFixed(2)} USDC</span>
        <span className="small muted">{Number(state.eth).toFixed(5)} ETH for gas</span>
      </div>
      <span className="small muted" style={{ wordBreak: "break-all" }}>
        <a href={state.explorer} target="_blank" rel="noreferrer" className="num">{state.address}</a>
      </span>
      <span className="small muted">An address only {petName} has, derived by NEAR Chain Signatures from pets.kibble.near and the path <span className="num">{state.path}</span>. It moves with the token. Send USDC and a little ETH on Base to fill it. The contract signs only a USDC transfer, a plain ETH send, or cancelling a USDC allowance; it never grants one. {isOwner ? "Only you can spend from it, and every spend is a stamp." : "Only its owner can spend from it."}</span>
      {out && (
        <span className="small muted" aria-label="Pocket signatures">
          {out.inherited > 0
            ? `An earlier owner may still hold ${out.inherited} unspent ${out.inherited === 1 ? "signature" : "signatures"} for this pocket; they stop working once its Base nonce reaches ${state.inheritedBelow}.`
            : out.own > 0
              ? `${out.own} signed ${out.own === 1 ? "spend has" : "spends have"} not landed on Base yet; all are this owner's.`
              : "Pocket clear: every signature made for it since the v11 contract (24 Oct 2026) has landed on Base. Signatures from before then were not counted."}
          {" "}<span className="num">epoch {state.epoch} · Base nonce {state.baseNonce} · next {state.nextNonce}</span>
        </span>
      )}
      {done && <Strip tone="money">Sent. <a href={done.explorer} target="_blank" rel="noreferrer">See it on Basescan</a>.</Strip>}
      {error && <Strip tone="warn">{error}</Strip>}
      {isOwner && !open && <div className="row"><Button size="sm" variant="secondary" onClick={() => setOpen(true)} disabled={!canSpend}>{canSpend ? "Spend from the pocket" : "Connect the owner wallet to spend"}</Button></div>}
      {open && (
        <div className="stack" style={{ gap: 8 }}>
          <input className="input" placeholder="To: a Base address, 0x…" value={to} onChange={(e) => setTo(e.target.value.trim())} />
          <div className="row" style={{ gap: 8 }}>
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 110 }} aria-label="USDC amount" />
            <input className="input" placeholder="What for (goes on the stamp)" value={what} onChange={(e) => setWhat(e.target.value)} maxLength={80} style={{ flex: 1, minWidth: 0 }} />
          </div>
          <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button size="sm" onClick={spend} disabled={step !== "" || !to || !amount}>{step === "prepare" ? "Preparing" : step === "sign" ? "Sign in your wallet" : step === "broadcast" ? "Sending on Base" : `Send ${amount} USDC`}</Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={step !== ""}>Cancel</Button>
            <Badge tone="chain">signed by the MPC through pets.kibble.near</Badge>
          </div>
        </div>
      )}
    </div>
  );
}
