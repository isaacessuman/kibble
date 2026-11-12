"use client";

import { useEffect, useState, useRef } from "react";
import { paidToken, rememberPaid } from "@/lib/chat-auth";
import { newClaim } from "@/lib/claim-code";
import { useWallet, describeTxError, nearToYocto } from "@/lib/wallet";
import QRCode from "qrcode";
import { Badge, Button, Strip } from "@/components/kibble";

/* Feed a pet: from a NEAR wallet (one transaction to pets.kibble.near), or from any other chain
   through NEAR Intents (deposit to a one-time address; settles in about 30 seconds). */

type Tok = { assetId: string; symbol: string; blockchain: string; decimals: number; price?: number; label: string };
type Quote = { signed?: boolean; depositAddress: string; depositMemo: string | null; amountInFormatted: string; amountOutFormatted: string; amountOutUsd: string; deadline: string; timeEstimate: number };

const PETS = "pets.kibble.near";
const WALLET_AMOUNTS = ["0.1", "0.25", "0.5", "1"];
const USD_AMOUNTS = [1, 2, 5];

/** The contract's feed fee in basis points (2% unless the admin changed it); 200 until the page has asked. */
export function useFeeBps() {
  const [bps, setBps] = useState(200);
  useEffect(() => { fetch("/api/feed/fee").then((r) => r.json()).then((j: { bps?: number }) => { if (typeof j.bps === "number") setBps(j.bps); }).catch(() => undefined); }, []);
  return bps;
}
export const pct = (bps: number) => `${(bps / 100).toLocaleString("en", { maximumFractionDigits: 2 })}%`;
const afterFee = (n: number, bps: number) => (n * (10_000 - bps)) / 10_000;

export function FeedSheet({ petId, petName, onClose, onFed }: { petId: string; petName: string; onClose: () => void; onFed: () => void }) {
  const feeBps = useFeeBps();
  const [tab, setTab] = useState<"wallet" | "chain">("wallet");
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); opener?.focus?.(); };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="feed-title" style={{ position: "fixed", inset: 0, zIndex: 90, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", placeItems: "center", padding: 16, background: "rgba(31,26,46,.45)" }} onClick={onClose}>
      <div className="card stack" style={{ width: "100%", maxWidth: 560, boxSizing: "border-box", minWidth: 0, gap: 20, background: "var(--cream-000)", boxShadow: "var(--shadow-pop)", maxHeight: "92vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="stack" style={{ gap: 4 }}>
            <span className="label" style={{ color: "var(--sky)" }}>Feed from NEAR or another chain</span>
            <h2 className="display-md" id="feed-title">Feed {petName}</h2>
          </div>
          <button ref={closeRef} type="button" className="tab" onClick={onClose} aria-label="Close">Close</button>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" aria-pressed={tab === "wallet"} className={`tab ${tab === "wallet" ? "tab--on" : ""}`} onClick={() => setTab("wallet")}>NEAR wallet</button>
          <button type="button" aria-pressed={tab === "chain"} className={`tab ${tab === "chain" ? "tab--on" : ""}`} onClick={() => setTab("chain")}>Another chain</button>
        </div>
        {tab === "wallet" ? <WalletTab petId={petId} petName={petName} onFed={onFed} feeBps={feeBps} /> : <ChainTab petId={petId} petName={petName} onFed={onFed} feeBps={feeBps} />}
        <span className="small muted">{tab === "wallet" ? `${pct(feeBps)} of every feed goes to Kibble's treasury, which pays for the pets' storage on NEAR and Sunday prizes. A wallet's first meal for a pet also sets aside 0.001 NEAR for its record.` : `From another chain there are two fees: Kibble's 2% on the swap (shared with 1-Click), then the usual ${pct(feeBps)} when the NEAR reaches the bowl. The amount shown already takes both off.`}</span>
      </div>
    </div>
  );
}

function WalletTab({ petId, petName, onFed, feeBps }: { petId: string; petName: string; onFed: () => void; feeBps: number }) {
  const [amount, setAmount] = useState("0.25");
  const wallet = useWallet(); // the one connection for the whole app; it remembers you between pages
  const account = wallet.account;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);

  const connect = async () => {
    setMsg(null);
    try {
      await wallet.connect();
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not connect a wallet") });
    }
  };

  const feed = async (fixed?: string) => {
    const amt = fixed ?? amount;
    setBusy(true);
    setMsg({ tone: "chain", text: "Confirm the transaction in your wallet" });
    try {
      const yocto = nearToYocto(Number(amt));
      // the claim ties this feed to this browser: the feeder may then talk to the pet, as a cross-chain feeder can
      const claim = await newClaim();
      const out = (await wallet.call(PETS, "feed", { pet_id: petId, claim: claim.code }, yocto, "30000000000000")) as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined;
      // what lands in the bowl: the feed less the contract's fee (and 0.001 NEAR set aside on a wallet's first feed)
      setMsg({ tone: "money", text: `About ${afterFee(Number(amt), feeBps).toFixed(3)} NEAR of kibble arrived (${pct(feeBps)} went to Kibble's treasury). ${petName} is eating.` });
      onFed();
      const hash = out?.transaction?.hash ?? out?.transaction_outcome?.id;
      if (hash) paidToken(petId, hash, claim.secret).catch(() => undefined); // the feed stands either way
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "The feed did not go through") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ gap: 10, alignItems: "center", background: "var(--mint-soft)", borderRadius: "var(--radius-md)", padding: "12px 14px" }}>
        <span className="small" style={{ flex: 1, minWidth: 160 }}><b>One tap:</b> 0.05 NEAR is about forty thoughts for a young pet.</span>
        {account ? <Button size="sm" onClick={() => feed("0.05")} disabled={busy}>Feed 0.05 NEAR</Button> : <Button size="sm" onClick={connect}>Connect a wallet to feed</Button>}
      </div>
      <p className="body muted">Or pick an amount. Works with HOT, Meteor, Nightly and the other NEAR wallets in the picker.</p>
      <div className="stack" style={{ gap: 8 }}>
        <span className="small">Amount</span>
        <div className="row" style={{ gap: 8 }}>
          {WALLET_AMOUNTS.map((a) => (
            <button key={a} type="button" className={`chip ${amount === a ? "chip--on" : ""}`} onClick={() => setAmount(a)}>{a} NEAR</button>
          ))}
        </div>
      </div>
      {msg && <Strip tone={msg.tone} busy={busy}>{msg.text}</Strip>}
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="small muted">{account ? `Connected as ${account}` : "No wallet connected"}</span>
        {account ? <Button onClick={() => feed()} disabled={busy}>Feed {amount} NEAR</Button> : <Button onClick={connect}>Connect a wallet</Button>}
      </div>
    </div>
  );
}

function ChainTab({ petId, petName, onFed, feeBps }: { petId: string; petName: string; onFed: () => void; feeBps: number }) {
  const [toks, setToks] = useState<Tok[]>([]);
  const [tok, setTok] = useState<Tok | null>(null);
  const [usd, setUsd] = useState(2);
  const [refundTo, setRefundTo] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const secretRef = useRef<string>("");
  const [qr, setQr] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/feed/tokens").then((r) => r.json()).then((d) => { setToks(d.tokens ?? []); setTok(d.tokens?.[0] ?? null); }).catch(() => setError("Could not load chains"));
  }, []);

  useEffect(() => {
    if (!quote) return;
    QRCode.toDataURL(quote.depositAddress, { margin: 1, width: 192 }).then(setQr).catch(() => setQr(null));
    let unknown = 0;
    const t = setInterval(async () => {
      try {
        const r = await fetch(`/api/feed/status?depositAddress=${encodeURIComponent(quote.depositAddress)}`, { headers: { "x-claim": secretRef.current } });
        const d = await r.json();
        setStatus(d.status ?? null);
        if (d.status === "SUCCESS") {
          clearInterval(t);
          if (d.talk?.token) rememberPaid(petId, d.talk.token); // the feeder may now talk to the pet
          onFed();
        }
        if (["FAILED", "REFUNDED", "INCOMPLETE_DEPOSIT", "EXPIRED"].includes(d.status) || (d.status === undefined && r.status !== 429 && ++unknown > 6)) clearInterval(t);
      } catch { /* keep polling */ }
    }, 15000); // every 15 s: a slow chain (Bitcoin) can take an hour, inside the status route's rate limit
    return () => clearInterval(t);
  }, [quote, onFed]);

  const getAddress = async () => {
    if (!tok) return;
    setBusy(true);
    setError(null);
    try {
      // never guess: without a price there is no way to turn dollars into this token
      if (!tok.price) throw new Error(`No price for ${tok.symbol ?? "that token"} right now. Pick another, or try again shortly.`);
      const units = usd / tok.price;
      const amount = BigInt(Math.round(units * 10 ** Math.min(tok.decimals, 9))) * 10n ** BigInt(Math.max(0, tok.decimals - 9));
      const claim = await newClaim();
      secretRef.current = claim.secret;
      const r = await fetch("/api/feed/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId, originAsset: tok.assetId, amount: amount.toString(), refundTo, claim: claim.code, dry: false }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Quote failed");
      setQuote(d);
      setStatus("PENDING_DEPOSIT");
    } catch (e) {
      setError(describeTxError(e, "Quote failed"));
    } finally {
      setBusy(false);
    }
  };

  const STATUS_TEXT: Record<string, string> = {
    PENDING_DEPOSIT: `Waiting for your deposit. Feeding takes about ${quote?.timeEstimate ?? 30} seconds once it lands.`,
    KNOWN_DEPOSIT_TX: "Deposit seen. Turning it into kibble.",
    PROCESSING: "Almost there. NEAR Intents is settling.",
    SUCCESS: `${petName} has been fed. Thank you.`,
    REFUNDED: "The swap could not complete; your deposit was refunded.",
    FAILED: "Something went wrong on the way. Your deposit will be refunded.",
    INCOMPLETE_DEPOSIT: "The deposit was below the quoted amount and will be refunded.",
    EXPIRED: "This quote ran out before a deposit arrived. Nothing was taken; close this and get a new address.",
  };

  if (quote) {
    return (
      <div className="stack" style={{ gap: 16 }}>
        <span className="small">Send exactly <span className="num">{quote.amountInFormatted} {tok?.symbol}</span> on {tok?.label.split(" on ")[1] ?? tok?.blockchain} to</span>
        <div className="row" style={{ alignItems: "center", gap: 14, padding: "14px 16px", borderRadius: "var(--radius-sm)", background: "var(--cream-100)", border: "1px dashed var(--cream-200)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {qr && <img src={qr} alt="QR code of the deposit address" width={96} height={96} style={{ borderRadius: "var(--radius-sm)", flex: "none" }} />}
          <div className="stack" style={{ gap: 6, minWidth: 0, flex: 1 }}>
            <span className="num" style={{ wordBreak: "break-all" }}>{quote.depositAddress}</span>
            {quote.depositMemo && <span className="small" style={{ color: "var(--coral)" }}>Memo required: {quote.depositMemo}</span>}
            {quote.signed && <span className="small muted">Signed by 1-Click: this address, the amount and {petName}&apos;s bowl as the recipient are checked against 1-Click&apos;s key.</span>}
            <span className="small muted">Valid until {new Date(quote.deadline).toLocaleTimeString()}. Anything extra comes back to you.</span>
          </div>
          <button type="button" className="tab" onClick={() => navigator.clipboard?.writeText(quote.depositAddress).catch(() => {})}>Copy</button>
        </div>
        <div className="row small" style={{ justifyContent: "space-between" }}>
          <span className="muted">{petName} gets about <span className="num" style={{ color: "var(--mint)" }}>{afterFee(Number(quote.amountOutFormatted), feeBps).toFixed(3)} NEAR</span> (${afterFee(Number(quote.amountOutUsd), feeBps).toFixed(2)}) of kibble</span>
          <Badge tone="chain">NEAR Intents</Badge>
        </div>
        <Strip tone={status === "SUCCESS" ? "money" : status && /FAIL|REFUND|INCOMPLETE/.test(status) ? "warn" : "chain"} busy={!!status && !/SUCCESS|FAIL|REFUND|INCOMPLETE/.test(status)}>
          {STATUS_TEXT[status ?? "PENDING_DEPOSIT"]}
        </Strip>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <p className="body muted">Pay from another chain: NEAR Intents (1-Click) swaps it to NEAR for {petName}, with no bridge and no new wallet. USDC on Base or Solana works from about $1, Zcash from about $2: sent from a shielded Zcash wallet, the deposit shows the amount but not which wallet paid. BNB Chain and TRON have temporary 1-Click minimums ($1,000 and $100).</p>
      <div className="stack" style={{ gap: 8 }}>
        <span className="small">Pay from</span>
        <div className="row" style={{ gap: 8 }}>
          {toks.map((t) => (
            <button key={t.assetId} type="button" className={`chip ${tok?.assetId === t.assetId ? "chip--on" : ""}`} onClick={() => setTok(t)}>{t.label}</button>
          ))}
          {toks.length === 0 && <span className="small muted">Loading chains…</span>}
        </div>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <span className="small">Amount</span>
        <div className="row" style={{ gap: 8 }}>
          {USD_AMOUNTS.map((a) => (
            <button key={a} type="button" className={`chip ${usd === a ? "chip--on" : ""}`} onClick={() => setUsd(a)}>${a}</button>
          ))}
        </div>
        {tok?.price ? <span className="small muted">You&apos;ll send about <span className="num">{(usd / tok.price).toLocaleString("en-GB", { maximumSignificantDigits: 4 })} {tok.symbol}</span>{Math.abs(tok.price - 1) < 0.05 ? "" : ` at $${tok.price.toLocaleString("en-GB", { maximumSignificantDigits: 5 })}`}. The deposit address comes with the exact amount and what {petName} gets.</span>
          : <span className="small muted">The deposit address comes with the exact amount to send and what {petName} gets.</span>}
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <label className="small" htmlFor="refund">Your address on that chain, for refunds if anything fails</label>
        <input className="input" id="refund" value={refundTo} onChange={(e) => setRefundTo(e.target.value)} placeholder={tok?.blockchain === "sol" ? "Your Solana address" : tok?.blockchain === "btc" ? "Your Bitcoin address" : tok?.blockchain === "zec" ? "Your Zcash address" : tok?.blockchain === "near" ? "yourname.near" : "0x…"} />
      </div>
      {error && <Strip tone="warn">{error}</Strip>}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={getAddress} disabled={!tok || !refundTo || busy}>{busy ? "Getting a quote" : "Get deposit address"}</Button>
      </div>
    </div>
  );
}
