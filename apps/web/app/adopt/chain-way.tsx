"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { generateKey } from "near-kit";
import { Badge, Button, Strip } from "@/components/kibble";
import { newClaim } from "@/lib/claim-code";
import type { GuestSession } from "@/lib/session";
import { validPetName } from "@/lib/name-rule";

/* "Another chain" on /adopt: pay the adoption with any coin NEAR Intents 1-Click takes. The server asks
   1-Click for an exact-output swap into wNEAR for the sponsor (app/api/adopt/intents/quote); when it lands,
   the status route unwraps it and runs the adoption for this browser (lib/intents-adopt.ts). The pieces
   follow the feed sheet's ChainTab: the token chips, the refund address, the QR and copy, the poll. */

type Tok = { assetId: string; symbol: string; blockchain: string; decimals: number; price?: number; label: string };
type Pair = { publicKey: string; secretKey: string };
export type ChainQuote = {
  dry?: boolean; depositAddress: string; depositMemo: string | null; amountInFormatted: string; amountInUsd: string; amountOutFormatted: string; amountOutUsd: string;
  deadline: string; timeEstimate: number; signed?: boolean; feeBps: number; mintFee: string; minFood: string; need: string; accountId: string;
};
type Pending = { quote: ChainQuote; tok: Tok; secret: string; name: string; pets?: Pair; arena?: Pair };
export type ChainPhase = null | "deposit" | "swap" | "mint";
export type Born = { pet: { id: string; name: string; species: "cat" | "pup" | "frog" | "owl" | "bot" | "blob"; palette: string; personality_id: string; rare_trait: string; kibble: number }; accountId: string; mintTx: string; session?: GuestSession };

const STORE = "kibble.adopt.intents";
/** Quotes set aside with "Use another coin": their secrets are kept, so coins sent to one anyway still finish. */
const STORE_OLD = "kibble.adopt.intents.old";
const readOld = (): Pending[] => { try { const v = JSON.parse(localStorage.getItem(STORE_OLD) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const NEAR_ = (y: string) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const TERMINAL_BAD = ["FAILED", "REFUNDED", "INCOMPLETE_DEPOSIT", "EXPIRED"];

export function useChainAdopt({ name, nick, onBorn }: { name: string; nick: string; onBorn: (b: Born) => void }) {
  const [toks, setToks] = useState<Tok[]>([]);
  const [tok, setTok] = useState<Tok | null>(null);
  const [refundTo, setRefundTo] = useState("");
  const [owner, setOwner] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [needName, setNeedName] = useState(false);
  const [credit, setCredit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const retryName = useRef<string | undefined>(undefined);
  const bornRef = useRef(onBorn);
  bornRef.current = onBorn;

  const load = useCallback(() => {
    if (loaded) return;
    setLoaded(true);
    fetch("/api/feed/tokens").then((r) => r.json()).then((d: { tokens?: Tok[] }) => { setToks(d.tokens ?? []); setTok((t) => t ?? d.tokens?.[0] ?? null); }).catch(() => setError("Could not load the chains"));
  }, [loaded]);

  // a deposit made before a reload (a slow chain, a closed tab) is picked up again
  useEffect(() => {
    try {
      const kept = localStorage.getItem(STORE);
      if (kept) { const p = JSON.parse(kept) as Pending; if (p?.quote?.depositAddress) { setPending(p); setTok(p.tok); setStatus("PENDING_DEPOSIT"); return; } }
    } catch { /* private mode */ }
    // no current quote: one set aside earlier whose deposit did arrive is taken up again
    void (async () => {
      for (const p of readOld()) {
        const r = await fetch(`/api/adopt/intents/status?depositAddress=${encodeURIComponent(p.quote.depositAddress)}`, { headers: { "x-claim": p.secret }, cache: "no-store" }).catch(() => null);
        const d = r?.ok ? ((await r.json().catch(() => null)) as { status?: string } | null) : null;
        if (d?.status && !["PENDING_DEPOSIT", "EXPIRED", ...TERMINAL_BAD].includes(d.status)) {
          try { localStorage.setItem(STORE, JSON.stringify(p)); localStorage.setItem(STORE_OLD, JSON.stringify(readOld().filter((o) => o.quote.depositAddress !== p.quote.depositAddress))); } catch { /* ignore */ }
          setPending(p); setTok(p.tok); setStatus(d.status);
          return;
        }
      }
    })();
  }, []);

  const reset = () => {
    try {
      // a quote still waiting may yet be paid: its secret is set aside, not thrown away (the last five)
      if (pending && !pending.quote.dry && status === "PENDING_DEPOSIT") localStorage.setItem(STORE_OLD, JSON.stringify([pending, ...readOld()].slice(0, 5)));
      localStorage.removeItem(STORE);
    } catch { /* ignore */ }
    setPending(null); setStatus(null); setNeedName(false); setCredit(false); setError(null);
  };

  const getAddress = async () => {
    if (!tok) return;
    setBusy(true); setError(null);
    try {
      const claim = await newClaim();
      const guest = !owner.trim();
      const pets = guest ? (() => { const k = generateKey(); return { publicKey: String(k.publicKey), secretKey: k.secretKey }; })() : undefined;
      const arena = guest ? (() => { const k = generateKey(); return { publicKey: String(k.publicKey), secretKey: k.secretKey }; })() : undefined;
      const r = await fetch("/api/adopt/intents/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), nick, petsKey: pets?.publicKey, arenaKey: arena?.publicKey, ownerAccount: owner.trim() || undefined, originAsset: tok.assetId, refundTo: refundTo.trim(), claim: claim.code }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Quote failed");
      const p: Pending = { quote: d, tok, secret: claim.secret, name: name.trim(), pets, arena };
      // the keys and the secret wait here until the pet is born: an hour-long Bitcoin deposit can outlive a tab
      if (!d.dry) { try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* private mode */ } }
      setPending(p); setStatus("PENDING_DEPOSIT");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Quote failed");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!pending || pending.quote.dry) return;
    let stop = false, unknown = 0, failed = 0;
    const tick = async () => {
      try {
        const q = new URLSearchParams({ depositAddress: pending.quote.depositAddress });
        if (retryName.current) q.set("name", retryName.current);
        const r = await fetch(`/api/adopt/intents/status?${q}`, { headers: { "x-claim": pending.secret }, cache: "no-store" });
        const d = await r.json();
        if (stop) return;
        setStatus(d.status ?? null);
        if (TERMINAL_BAD.includes(d.status) || (d.status === undefined && r.status !== 429 && ++unknown > 6)) { stop = true; return; }
        const a = d.adopt as { result?: { accountId: string; pet: Born["pet"]; mintTx: string }; needName?: boolean; pending?: boolean; credit?: boolean; error?: string } | undefined;
        if (a?.result) {
          stop = true;
          const session: GuestSession | undefined = pending.pets && pending.arena ? { accountId: a.result.accountId, petId: a.result.pet.id, petName: a.result.pet.name, petsKey: pending.pets.secretKey, arenaKey: pending.arena.secretKey, createdAt: Date.now() } : undefined;
          try { localStorage.removeItem(STORE); } catch { /* ignore */ }
          bornRef.current({ pet: a.result.pet, accountId: a.result.accountId, mintTx: a.result.mintTx, session });
          return;
        }
        setNeedName(Boolean(a?.needName));
        setCredit(Boolean(a?.credit));
        setError(a?.error ?? null);
        if (a?.needName || a?.credit) { stop = true; return; }
        // a mint that keeps failing is not asked for every ten seconds for ever: the town clock keeps trying for a
        // while, and the payment is on record either way
        if (a?.error && !a.pending && ++failed >= 6) { stop = true; setError(`${a.error} This page has stopped asking; the town clock keeps trying, and your payment is on record.`); return; }
        if (!a?.error) failed = 0;
      } catch { /* keep polling */ }
      if (!stop) setTimeout(tick, 10_000);
    };
    void tick();
    return () => { stop = true; };
  }, [pending]);

  const rename = (n: string) => { retryName.current = n.trim(); setNeedName(false); setError(null); setPending((p) => (p ? { ...p } : p)); };

  const phase: ChainPhase = !pending || needName || credit ? null : status === "KNOWN_DEPOSIT_TX" ? "deposit" : status === "PROCESSING" ? "swap" : status === "SUCCESS" ? "mint" : null;
  return { load, toks, tok, setTok, refundTo, setRefundTo, owner, setOwner, pending, status, needName, credit, error, busy, getAddress, rename, reset, phase };
}
export type ChainAdopt = ReturnType<typeof useChainAdopt>;

/** The receipt: what the sponsor receives (in NEAR) and what the swap costs on top (from the quote, in dollars). */
function Receipt({ q, symbol }: { q: ChainQuote; symbol: string }) {
  const mint = NEAR_(q.mintFee), food = NEAR_(q.minFood), rest = Math.max(0, NEAR_(q.need) - mint - food);
  const inUsd = Number(q.amountInUsd) || 0, outUsd = Number(q.amountOutUsd) || 0;
  const kibble = (inUsd * q.feeBps) / 10_000;
  const oneclick = Math.max(0, inUsd - outUsd - kibble);
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    <dl className="ad-bill">
      <div><dt>Mint fee</dt><dd>{mint} NEAR</dd></div>
      <div><dt>First bowl (the pet&apos;s own money)</dt><dd>{food} NEAR</dd></div>
      {rest > 0 && <div><dt>{q.accountId.endsWith(".guests.kibble.near") ? "Its NEAR account and gas" : "Gas"}</dt><dd>{+rest.toFixed(4)} NEAR</dd></div>}
      <div><dt>Kibble, {q.feeBps / 100}%</dt><dd>{inUsd ? usd(kibble) : "2%"}</dd></div>
      <div><dt>1-Click&apos;s fee and the swap</dt><dd>{inUsd ? usd(oneclick) : "in the quote"}</dd></div>
      <div className="ad-bill__total"><dt>Total, one deposit</dt><dd>{q.amountInFormatted} {symbol}{inUsd ? <span className="muted" style={{ fontWeight: 600 }}> · {usd(inUsd)}</span> : null}</dd></div>
      <div className="ad-bill__sub"><dt>Minted to</dt><dd className="num">{q.accountId}</dd></div>
    </dl>
  );
}

const STATUS_TEXT: Record<string, string> = {
  PENDING_DEPOSIT: "Waiting for your deposit. The egg starts warming the moment it lands.",
  REFUNDED: "The swap could not complete; your deposit was refunded.",
  FAILED: "Something went wrong on the way. Your deposit will be refunded.",
  INCOMPLETE_DEPOSIT: "The deposit was below the quoted amount and will be refunded.",
  EXPIRED: "This quote ran out before a deposit arrived. Nothing was taken; get a new address.",
};

export function ChainDetails({ c, petName, slug, nick, setNick }: { c: ChainAdopt; petName: string; slug: string; nick: string; setNick: (s: string) => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const q = c.pending?.quote;
  const load = c.load;
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (q?.depositAddress) QRCode.toDataURL(q.depositAddress, { margin: 1, width: 192 }).then(setQr).catch(() => setQr(null)); }, [q?.depositAddress]);
  const tok = c.pending?.tok ?? c.tok;
  const chain = tok?.label.split(" on ")[1] ?? tok?.blockchain;

  if (q && tok) {
    const bad = c.status && TERMINAL_BAD.includes(c.status);
    return (
      <div className="ad-field">
        <span className="ad-lbl">3 · Send the deposit</span>
        <span className="small">Send exactly <span className="num">{q.amountInFormatted} {tok.symbol}</span> on {chain} to</span>
        <div className="ad-deposit">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {qr && <img src={qr} alt="QR code of the deposit address" width={96} height={96} />}
          <div className="ad-deposit__addr">
            <span className="num">{q.depositAddress}</span>
            {q.depositMemo && <span className="small" style={{ color: "var(--coral)" }}>Memo required: {q.depositMemo}</span>}
            {q.signed && <span className="small muted">Signed by 1-Click: this address, the amount and the shelter as the recipient are checked against 1-Click&apos;s key.</span>}
            <span className="small muted">{Number.isFinite(Date.parse(q.deadline)) ? `Valid until ${new Date(q.deadline).toLocaleTimeString()}. ` : ""}Anything extra comes back to you.</span>
          </div>
          <button type="button" className="tab" onClick={() => navigator.clipboard?.writeText(q.depositAddress).catch(() => {})}>Copy</button>
        </div>
        <Receipt q={q} symbol={tok.symbol} />
        {c.needName ? (
          <div className="ad-field">
            <Strip tone="warn">{c.error ?? "Another pet took that name while your deposit travelled. Your payment is safe."}</Strip>
            <label className="small" htmlFor="rename">A new name for your pet</label>
            <div className="ad-name">
              <input className="input" id="rename" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={24} placeholder="Another name" autoComplete="off" />
              <Button onClick={() => c.rename(newName)} disabled={!validPetName(newName.trim())}>Finish</Button>
            </div>
          </div>
        ) : (
          <Strip tone={bad || c.credit ? "warn" : "chain"} busy={!bad && !c.credit}>{c.error ?? STATUS_TEXT[c.status ?? "PENDING_DEPOSIT"] ?? "Working on it."}</Strip>
        )}
        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
          <Badge tone="chain">NEAR Intents</Badge>
          {(bad || c.status === "PENDING_DEPOSIT") && !c.credit && <button type="button" className="tab" onClick={c.reset}>{bad ? "Start again" : "Use another coin"}</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="ad-field">
      <span className="ad-lbl">3 · Pay from another chain</span>
      <span className="small muted">NEAR Intents (1-Click) swaps your coin to NEAR for {petName || "your pet"}&apos;s mint: no bridge, no new wallet. You pay the mint fee and the first bowl in your coin, plus the swap fees. BNB Chain and TRON come last: their 1-Click minimums are for now far above an adoption, so a quote there is usually refused.</span>
      <div className="ad-coins" role="radiogroup" aria-label="Pay with">
        {c.toks.map((t) => <button key={t.assetId} type="button" role="radio" aria-checked={c.tok?.assetId === t.assetId} className={`chip ${c.tok?.assetId === t.assetId ? "chip--on" : ""}`} onClick={() => c.setTok(t)}>{t.label}</button>)}
        {c.toks.length === 0 && <span className="small muted">Loading chains…</span>}
      </div>
      <div className="ad-field">
        <label className="small" htmlFor="refund">Your address on {chain ?? "that chain"}, for a refund if anything fails</label>
        <input className="input" id="refund" value={c.refundTo} onChange={(e) => c.setRefundTo(e.target.value)} autoComplete="off" spellCheck={false} placeholder={tok?.blockchain === "sol" ? "Your Solana address" : tok?.blockchain === "btc" ? "Your Bitcoin address" : tok?.blockchain === "zec" ? "Your Zcash address" : tok?.blockchain === "near" ? "yourname.near" : "0x…"} />
      </div>
      <div className="ad-field">
        <label className="small" htmlFor="owner">Your NEAR account <span className="muted">(optional)</span></label>
        <input className="input" id="owner" value={c.owner} onChange={(e) => c.setOwner(e.target.value)} autoComplete="off" spellCheck={false} placeholder="yourname.near" />
        <span className="small muted">{c.owner.trim() ? <>The pet is minted straight to <span className="num">{c.owner.trim().toLowerCase()}</span>.</> : <>No NEAR account? One is made for it: <span className="num">{slug}.guests.kibble.near</span>, with keys that stay in this browser.</>}</span>
      </div>
      {!c.owner.trim() && (
        <div className="ad-field">
          <label className="small" htmlFor="cnick">Account nickname <span className="muted">(optional)</span></label>
          <input className="input" id="cnick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={24} placeholder={slug} />
        </div>
      )}
      <dl className="ad-bill">
        <div><dt>Mint fee and first bowl</dt><dd>paid in NEAR by the swap</dd></div>
        <div><dt>Kibble 2% and 1-Click&apos;s fee</dt><dd>added on your coin&apos;s side</dd></div>
        <div className="ad-bill__sub"><dt>The exact total</dt><dd>shown with the address</dd></div>
      </dl>
      {c.error && <Strip tone="warn">{c.error}</Strip>}
    </div>
  );
}
