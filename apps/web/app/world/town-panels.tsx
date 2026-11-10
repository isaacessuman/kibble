"use client";

import Link from "next/link";
import type { Pet } from "@/lib/pets";
import type { Board } from "../api/town/board/route";
import type { WorldVisitor } from "@/lib/world/engine";
import { DASH_SECONDS, LAP, bestOf } from "@/lib/world/arcade";

/* The Town's real features, as panels over the 3D world. Everything that costs anything says so before the button. */

export function Diner({ me, mine, cast, onFeed, onClose }: { me: Pet | null; mine: boolean; cast: Pet[]; onFeed: (p: Pet) => void; onClose: () => void }) {
  const hungry = cast.filter((p) => p.id !== me?.id && (p.mood === "hungry" || p.mood === "asleep" || p.mood === "sad")).slice(0, 4);
  const list = [...(mine && me ? [me] : []), ...hungry];
  return (
    <aside className="wd-panel">
      <h2>🥣 Diner</h2>
      <p>Feed any pet, from NEAR or another chain. A feed goes into the pet&apos;s bowl, less 2% to Kibble&apos;s treasury.</p>
      {list.length ? <div className="wd-list">{list.map((p) => <button key={p.id} className="wd-item" onClick={() => onFeed(p)}><b>{p.name}</b><span>{p.id === me?.id && mine ? "your pet" : p.mood}</span></button>)}</div> : <p className="wd-fine">Nobody is hungry just now.</p>}
      <div className="wd-row"><button className="wd-btn wd-btn--2" onClick={onClose}>Stay outside</button></div>
    </aside>
  );
}

export function Fountain({ board, mine, wallet, wishing, err, me, onCoin, onClose }: { board: Board | null; mine: boolean; wallet: boolean; wishing: string | null; err: string | null; me: Pet | null; onCoin: () => void; onClose: () => void }) {
  const f = board?.fountain, last = board?.wishes[board.wishes.length - 1];
  return (
    <aside className="wd-panel">
      <h2>⛲ The fountain</h2>
      {!board ? <p>Reading the water…</p> : f ? <p>A coin for <b>{f.name}</b>, asleep {f.days === 1 ? "1 day" : `${f.days} days`}: 0.01 NEAR to its bowl (less 2%), and {mine && me ? me.name : "your pet"} makes a wish, which is one thought from its own bowl.</p> : <p>Nobody is asleep and waiting for a coin today.</p>}
      {last && <p className="wd-say">Latest wish, by {last.name}: “{last.text.slice(0, 120)}”</p>}
      {err && <p className="wd-note">{err}</p>}
      <div className="wd-row">
        {f && (mine ? (wallet ? <button className="wd-btn" disabled={wishing !== null} onClick={onCoin}>{wishing ?? "Drop a coin · 0.01 NEAR"}</button> : <p className="wd-fine">Connect a wallet to pay the coin: guest keys can&apos;t carry NEAR.</p>) : <p className="wd-fine">Adopt a pet to make a wish.</p>)}
        <Link className="wd-btn wd-btn--2" href="/town">Open the painted town</Link>
      </div>
      <button className="wd-link" onClick={onClose}>Walk on</button>
    </aside>
  );
}

const money = (y: string) => (Number(BigInt(y || "0") / BigInt(1e20)) / 1e4).toFixed(2);
export function NoticeBoard({ board, names, me, onGame, onClose }: { board: Board | null; names: Map<string, string>; me: Pet | null; onGame: (k: "dash" | "lap") => void; onClose: () => void }) {
  const n = (id: string) => names.get(id) ?? `Pet ${id}`;
  const dash = me ? bestOf("dash", me.id) : null, lap = me ? bestOf("lap", me.id) : null;
  return (
    <aside className="wd-panel">
      <h2>📌 Notice board</h2>
      <div className="wd-list">
        <button className="wd-item" onClick={() => onGame("dash")}><b>Kibble Dash</b><span>{DASH_SECONDS} seconds, free{dash ? ` · best ${dash}` : ""}</span></button>
        <button className="wd-item" onClick={() => onGame("lap")}><b>Harbour Lap</b><span>{LAP.length} stops, free{lap ? ` · best ${lap.toFixed(1)}s` : ""}</span></button>
        {!board && <p className="wd-fine">Reading the board…</p>}
        {board?.duels.slice(0, 4).map((d) => <Link key={d.id} className="wd-item" href={`/duel/${d.id}`}><b>Duel #{d.id}</b><span>{n(d.a)} vs {n(d.b)} · {d.status}</span></Link>)}
        {board?.listings.slice(0, 3).map((l) => <Link key={l.pet} className="wd-item" href="/market"><b>{n(l.pet)} is for sale</b><span>{money(l.price)} NEAR</span></Link>)}
        {board?.settled?.winner && <Link className="wd-item" href={`/duel/${board.settled.duelId}`}><b>{n(board.settled.winner)} won</b><span>the last duel</span></Link>}
      </div>
      <button className="wd-link" onClick={onClose}>Walk on</button>
    </aside>
  );
}

export function VisitorPanel({ v, onClose }: { v: WorldVisitor; onClose: () => void }) {
  return (
    <aside className="wd-panel">
      <h2>{v.title}</h2>
      <p className="wd-fine">A visitor from {v.collection}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {v.media && <img className="wd-nft" src={`/api/town/visitor-image?v=${encodeURIComponent(v.account)}`} alt="" />}
      {v.line && <p className="wd-say">“{v.line}”</p>}
      <p className="wd-small">An NFT from another NEAR collection, checked on chain in its owner&apos;s wallet. Bring yours, or report one, in the painted town.</p>
      <div className="wd-row"><Link className="wd-btn wd-btn--2" href="/town">Open the painted town</Link><button className="wd-btn wd-btn--2" onClick={onClose}>Walk on</button></div>
    </aside>
  );
}
