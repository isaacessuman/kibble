"use client";

import Link from "next/link";
import type { Pet } from "@/lib/pets";
import type { Board } from "../api/town/board/route";
import type { WorldVisitor } from "@/lib/world/engine";
import type { Nft } from "@/lib/visitors";
import { useState } from "react";
import { pct, useFeeBps } from "../pet/[id]/feed-sheet";
import { DASH_SECONDS, LAP, bestOf } from "@/lib/world/arcade";

/* The Town's real features, as panels over the 3D world. Everything that costs anything says so before the button. */

export const Postcard = ({ href }: { href?: string }) => href ? <a className="wd-btn wd-btn--2" href={href} target="_blank" rel="noreferrer">Postcard</a> : null;

export function Diner({ me, mine, cast, postcard, onFeed, onClose }: { me: Pet | null; mine: boolean; cast: Pet[]; postcard?: string; onFeed: (p: Pet) => void; onClose: () => void }) {
  const hungry = cast.filter((p) => p.id !== me?.id && (p.mood === "hungry" || p.mood === "asleep" || p.mood === "sad")).slice(0, 4);
  const list = [...(mine && me ? [me] : []), ...hungry], fee = pct(useFeeBps());
  return (
    <aside className="wd-panel">
      <h2>🥣 Diner</h2>
      <p>Feed any pet, from NEAR or another chain. A feed goes into the pet&apos;s bowl, less {fee} to Kibble&apos;s treasury.</p>
      {list.length ? <div className="wd-list">{list.map((p) => <button key={p.id} className="wd-item" onClick={() => onFeed(p)}><b>{p.name}</b><span>{p.id === me?.id && mine ? "your pet" : p.mood}</span></button>)}</div> : <p className="wd-fine">Nobody is hungry just now.</p>}
      <div className="wd-row"><Postcard href={postcard} /><button className="wd-btn wd-btn--2" onClick={onClose}>Stay outside</button></div>
    </aside>
  );
}

export function Fountain({ board, mine, wallet, wishing, err, me, postcard, onCoin, onClose }: { board: Board | null; mine: boolean; wallet: boolean; wishing: string | null; err: string | null; me: Pet | null; postcard?: string; onCoin: () => void; onClose: () => void }) {
  const f = board?.fountain, last = board?.wishes[board.wishes.length - 1], fee = pct(useFeeBps());
  return (
    <aside className="wd-panel">
      <h2>⛲ The fountain</h2>
      {!board ? <p>Reading the water…</p> : f ? <p>A coin for <b>{f.name}</b>, asleep {f.days === 1 ? "1 day" : `${f.days} days`}: 0.01 NEAR to its bowl (less {fee}), and {mine && me ? me.name : "your pet"} makes a wish, which is one thought from its own bowl.</p> : <p>Nobody is asleep and waiting for a coin today.</p>}
      {last && <p className="wd-say">Latest wish, by {last.name}: “{last.text.slice(0, 120)}”</p>}
      {err && <p className="wd-note">{err}</p>}
      <div className="wd-row">
        {f && (mine ? (wallet ? <button className="wd-btn" disabled={wishing !== null} onClick={onCoin}>{wishing ?? "Drop a coin · 0.01 NEAR"}</button> : <p className="wd-fine">Connect a wallet to pay the coin: guest keys can&apos;t carry NEAR.</p>) : <p className="wd-fine">Adopt a pet to make a wish.</p>)}
        <Postcard href={postcard} />
      </div>
      <button className="wd-link" onClick={onClose}>Walk on</button>
    </aside>
  );
}

const money = (y: string) => (Number(BigInt(y || "0") / BigInt(1e20)) / 1e4).toFixed(2);
export function NoticeBoard({ board, names, me, myPets, found, total, onGame, onRace, onCall, onBring, onClose }: { onRace: () => void; board: Board | null; names: Map<string, string>; me: Pet | null; myPets: Pet[]; found: number; total: number; onGame: (k: "dash" | "lap") => void; onCall: (p: Pet) => void; onBring: () => void; onClose: () => void }) {
  const n = (id: string) => names.get(id) ?? `Pet ${id}`;
  const [q, setQ] = useState(""), [note, setNote] = useState<string | null>(null);
  const find = async () => {
    const term = q.trim(); if (!term) return;
    setNote("Looking…");
    try {
      const d = (await fetch(`/api/pet/find?q=${encodeURIComponent(term)}`).then((r) => r.json())) as { pets?: Pet[]; error?: string };
      if (d.error) throw new Error(d.error);
      if (!d.pets?.length) { setNote(`No pet called "${term}" in the first thousand. Try its number.`); return; }
      d.pets.slice(0, 4).forEach(onCall);
      setNote(d.pets.length === 1 ? `${d.pets[0].name} is on its way over.` : `${Math.min(4, d.pets.length)} pets are on their way over.`); setQ("");
    } catch (e) { setNote(e instanceof Error ? e.message : "Could not look that up"); }
  };
  const dash = me ? bestOf("dash", me.id) : null, lap = me ? bestOf("lap", me.id) : null;
  return (
    <aside className="wd-panel">
      <h2>📌 Notice board</h2>
      <div className="wd-list">
        <button className="wd-item" onClick={() => onGame("dash")}><b>Kibble Dash</b><span>{DASH_SECONDS} seconds on foot, free{dash ? ` · best ${dash}` : ""}</span></button>
        <button className="wd-item" onClick={() => onGame("lap")}><b>Harbour Lap</b><span>{LAP.length} stops on foot, free{lap ? ` · best ${lap.toFixed(1)}s` : ""}</span></button>
        <button className="wd-item" onClick={onRace}><b>The Kibble Grand Prix</b><span>go-kart racing on Kartwheel Cay, free</span></button>
        {!board && <p className="wd-fine">Reading the board…</p>}
        {board?.duels.slice(0, 4).map((d) => <Link key={d.id} className="wd-item" href={`/duel/${d.id}`}><b>Duel #{d.id}</b><span>{n(d.a)} vs {n(d.b)} · {d.status}</span></Link>)}
        {board?.listings.slice(0, 3).map((l) => <Link key={l.pet} className="wd-item" href="/market"><b>{n(l.pet)} is for sale</b><span>{money(l.price)} NEAR</span></Link>)}
        {board?.settled?.winner && <Link className="wd-item" href={`/duel/${board.settled.duelId}`}><b>{n(board.settled.winner)} won</b><span>the last duel</span></Link>}
        <button className="wd-item" onClick={onBring}><b>Bring your NFT to town</b><span>free, for a day</span></button>
        <div className="wd-item wd-item--plain"><b>Landmarks found</b><span>{found} of {total}</span></div>
        {myPets.length > 1 && myPets.map((p) => <a key={p.id} className="wd-item" href={`/town?as=${p.id}`}><b>Walk as {p.name}</b><span>{p.id === me?.id ? "now" : p.species}</span></a>)}
      </div>
      <form className="wd-find" onSubmit={(e) => { e.preventDefault(); void find(); }}><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={24} placeholder="Call a pet by name or number" aria-label="Call a pet by name or number" /><button className="wd-mini" type="submit">Call</button></form>
      {note && <p className="wd-small">{note}</p>}
      <button className="wd-link" onClick={onClose}>Walk on</button>
    </aside>
  );
}

export function BringNft({ account, nfts, busy, err, onBring, onClose }: { account: string; nfts: Nft[] | null; busy: string | null; err: string | null; onBring: (n: Nft) => void; onClose: () => void }) {
  return (
    <aside className="wd-panel">
      <h2>🖼️ Bring your NFT</h2>
      <p>It stands on the lawn for a day, and anyone walking past can meet it. It stays in your wallet. One at a time: a second NFT takes the first one&apos;s place.</p>
      {nfts === null ? <p className="wd-fine">Reading your wallet…</p> : nfts.length === 0 ? <p className="wd-small">No NFTs from the listed collections in {account}.</p> : <div className="wd-nfts">{nfts.map((n) => <button key={`${n.contract}:${n.tokenId}`} className="wd-nftpick" disabled={busy !== null} onClick={() => onBring(n)}>{/* eslint-disable-next-line @next/next/no-img-element */}{n.media ? <img src={`/api/town/visitor-image?c=${encodeURIComponent(n.contract)}&t=${encodeURIComponent(n.tokenId)}`} alt="" /> : <i>🖼️</i>}<span>{busy === `${n.contract}:${n.tokenId}` ? "Bringing…" : n.title}</span></button>)}</div>}
      {err && <p className="wd-note">{err}</p>}
      <button className="wd-link" onClick={onClose}>Back</button>
    </aside>
  );
}

export function VisitorPanel({ v, mine, canReport, note, onLeave, onReport, onClose }: { v: WorldVisitor; mine: boolean; canReport: boolean; note: string | null; onLeave: () => void; onReport: () => void; onClose: () => void }) {
  return (
    <aside className="wd-panel">
      <h2>{v.title}</h2>
      <p className="wd-fine">A visitor from {v.collection}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {v.media && <img className="wd-nft" src={`/api/town/visitor-image?v=${encodeURIComponent(v.account)}`} alt="" />}
      {v.line && <p className="wd-say">“{v.line}”</p>}
      <p className="wd-small">An NFT from another NEAR collection, checked on chain in its owner&apos;s wallet. Bring yours from the notice board.</p>
      {note && <p className="wd-note">{note}</p>}
      <div className="wd-row" style={{ marginTop: 10 }}>{mine ? <button className="wd-btn wd-btn--2" onClick={onLeave}>Leave town</button> : v.contract && v.tokenId ? <a className="wd-btn wd-btn--2" href={`https://nearblocks.io/nft-token/${v.contract}/${encodeURIComponent(v.tokenId)}`} target="_blank" rel="noreferrer">See the NFT</a> : null}{!mine && canReport && <button className="wd-btn wd-btn--2" onClick={onReport}>Report</button>}<button className="wd-btn wd-btn--2" onClick={onClose}>Walk on</button></div>
    </aside>
  );
}
