"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Strip, PageHero } from "@/components/kibble";
import { money, type Pet } from "@/lib/pets";
import { ARENA, PETS } from "@/lib/guest-sign";
import { nearToYocto, useWallet, describeTxError } from "@/lib/wallet";
import type { Activity, ArenaConfig, PetsConfig } from "@/lib/admin";

type Props = {
  balances: Record<string, string>;
  cfg: { pets: PetsConfig; arena: ArenaConfig; treasury: string; fees: string; intents: { wnear: string; polygonUsdc: string } };
  pets: Pet[];
  views: Array<{ id: string; thoughts: number; last_active_at: number; daily_spent: string }>;
  activity: Activity[];
  sponsoredCap: number;
  headroom: Record<string, { free: string; storageNear: string; owed: string; withdrawable?: string }>;
  readAt: number;
};

const toNear = (y: string) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;
const fmt = (y: string, d = 3) => toNear(y).toFixed(d);
const ago = (ns: number) => { const m = Math.round((Date.now() - ns / 1e6) / 60_000); return m < 2 ? "just now" : m < 90 ? `${m} m` : m < 36 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
type Msg = { tone: "warn" | "money" | "chain"; text: string };

/* What the balances buy, measured on chain: a thought costs the brain about 0.00025 NEAR of gas
   (charge_inference, 25 recent calls, 22 Oct); a guest adoption costs the sponsor 0.4 NEAR (0.1 to
   fund the account, 0.3 for the mint and first bowl); a relayed call costs about 0.001 NEAR.
   Each account keeps a 0.1 NEAR reserve for storage. */
const GAS_PER_THOUGHT = 0.00025;
const PER_ADOPTION = 0.4;
const PER_RELAY = 0.001;

export function AdminClient({ balances, cfg, pets, views, activity, sponsoredCap, headroom, readAt }: Props) {
  const room = headroom[PETS];
  // without a fresh headroom read, offer nothing rather than an amount the contract will refuse
  const withdrawable = room?.withdrawable !== undefined ? BigInt(room.withdrawable) : 0n;
  const treasury = BigInt(cfg.treasury);
  const router = useRouter();
  const wallet = useWallet();
  const [preview, setPreview] = useState(false);
  useEffect(() => { setPreview(process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("preview") === "1"); }, []);
  const isAdmin = (!!wallet.account && wallet.account === cfg.pets.admin) || preview;
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pc, setPc] = useState({ mint_fee: fmt(cfg.pets.mint_fee, 2), min_food: fmt(cfg.pets.min_food, 2), feed_fee_bps: String(cfg.pets.feed_fee_bps), base_uri: cfg.pets.base_uri, testnet_tools: cfg.pets.testnet_tools });
  const [ac, setAc] = useState({ referee_fee_bps: String(cfg.arena.referee_fee_bps), job_fee_bps: String(cfg.arena.job_fee_bps), sale_fee_bps: String(cfg.arena.sale_fee_bps) });
  const [topup, setTopup] = useState<Record<string, string>>({ "guests.kibble.near": "4", "pets.kibble.near": "3", "arena.kibble.near": "2", "players.kibble.near": "1", "brain.kibble.near": "1.5", "relayer.kibble.near": "1" });

  const run = async (key: string, text: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setMsg({ tone: "chain", text });
    try {
      await fn();
      setMsg({ tone: "money", text: done });
      setTimeout(() => router.refresh(), 1500);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "That did not go through") });
    } finally {
      setBusy(null);
    }
  };

  const bal = (a: string) => toNear(balances[a] ?? "0");
  const thoughtsLeft = Math.max(0, Math.floor((bal("brain.kibble.near") - 0.1) / GAS_PER_THOUGHT));
  const adoptionsFunded = Math.max(0, Math.floor((bal("guests.kibble.near") - 0.1) / PER_ADOPTION));
  const adoptionsCapped = Math.max(0, sponsoredCap - pets.length);
  const adoptionsLeft = Math.min(adoptionsFunded, adoptionsCapped);
  const relaysLeft = Math.max(0, Math.floor((bal("relayer.kibble.near") - 0.1) / PER_RELAY));
  const byId = new Map(views.map((v) => [v.id, v]));
  const totals = {
    thoughts: views.reduce((n, v) => n + v.thoughts, 0),
    bellies: pets.reduce((n, p) => n + p.balanceUsd, 0),
    awake: pets.filter((p) => p.mood !== "asleep").length,
    ghosts: pets.filter((p) => p.mood === "asleep" && (p.quietDays ?? 0) >= 7).length,
  };
  const hungry = pets.filter((p) => p.mood === "hungry" || p.mood === "sad");

  // what needs doing, each with the transfer that fixes it where one does
  const attention: Array<{ text: React.ReactNode; fix?: string }> = [];
  if (adoptionsFunded < 3) attention.push({ text: <>guests.kibble.near can sponsor <b>{adoptionsFunded}</b> more adoption{adoptionsFunded === 1 ? "" : "s"}.</>, fix: "guests.kibble.near" });
  for (const [a, h] of Object.entries(headroom)) if (toNear(h.free) < 1) attention.push({ text: <>{a} has <b>{fmt(h.free, 2)} NEAR</b> of storage headroom; every new pet, duel or job needs some.</>, fix: a });
  if (thoughtsLeft < 2000) attention.push({ text: <>brain.kibble.near has gas for about <b>{thoughtsLeft.toLocaleString("en-US")}</b> thoughts.</>, fix: "brain.kibble.near" });
  if (bal("players.kibble.near") < 0.3) attention.push({ text: <>players.kibble.near is low; the house pets cannot stake duels.</>, fix: "players.kibble.near" });
  if (relaysLeft < 300) attention.push({ text: <>relayer.kibble.near can pay for about <b>{relaysLeft}</b> more guest calls.</>, fix: "relayer.kibble.near" });
  if (hungry.length) attention.push({ text: <><b>{hungry.length} pet{hungry.length === 1 ? " is" : "s are"}</b> hungry or neglected: {hungry.slice(0, 6).map((p) => p.name).join(", ")}{hungry.length > 6 ? "…" : ""}.</> });
  const fixes = attention.filter((a) => a.fix).length;
  const suggested = (a: string) => topup[a] ?? "1";

  const accountNote: Record<string, { note: string; warn: boolean }> = {
    "guests.kibble.near": { note: `about ${adoptionsLeft} adoption${adoptionsLeft === 1 ? "" : "s"} left${adoptionsCapped <= adoptionsFunded ? " under the cap" : ""}`, warn: adoptionsFunded < 3 },
    "brain.kibble.near": { note: `about ${thoughtsLeft.toLocaleString("en-US")} thoughts of gas`, warn: thoughtsLeft < 2000 },
    "players.kibble.near": { note: "house pets and their stakes", warn: bal("players.kibble.near") < 0.3 },
    "relayer.kibble.near": { note: `about ${relaysLeft.toLocaleString("en-US")} relayed calls`, warn: relaysLeft < 300 },
    "kibble.near": { note: "you: admin of both contracts, where fees land", warn: false },
  };
  for (const [a, h] of Object.entries(headroom)) accountNote[a] = { note: `headroom ${fmt(h.free, 2)} · owes ${fmt(h.owed, 2)} · stake ${fmt(h.storageNear, 2)}`, warn: toNear(h.free) < 1 };
  const order = ["guests.kibble.near", "pets.kibble.near", "arena.kibble.near", "brain.kibble.near", "players.kibble.near", "relayer.kibble.near", "kibble.near"];
  const accounts = order.filter((a) => a in balances).concat(Object.keys(balances).filter((a) => !order.includes(a)));

  if (!isAdmin) {
    return (
      <main className="ad">
        <PageHero compact eyebrow="Owner's room" tone="gold" title="The owner's room." lede="This page is for the operator. Connect the admin wallet to read balances, fees and settings. Nothing here can touch a pet's money either way." >
          <Button onClick={() => wallet.connect().catch(() => undefined)}>Connect the admin wallet</Button>
        </PageHero>
      </main>
    );
  }

  return (
    <main className="ad">
      <PageHero
        compact
        eyebrow={`Owner's room · ${wallet.account ?? "preview"}`}
        tone="gold"
        title="The owner's room."
        lede="Every change here is a transaction you sign. No button on this page can move a pet's balance: no key exists that could. Read first, then act on what is red."
        aside={
          <div className="kb-tiles ad-tiles">
            <div className="kb-tile"><span className="kb-tile__v">{pets.length}</span><span className="kb-tile__k">pets</span><span className="kb-tile__n small muted">{totals.awake} awake{totals.ghosts ? ` · ${totals.ghosts} ghost${totals.ghosts === 1 ? "" : "s"}` : ""}</span></div>
            <div className="kb-tile"><span className="kb-tile__v">{totals.thoughts.toLocaleString("en-US")}</span><span className="kb-tile__k">thoughts</span><span className="kb-tile__n small muted">all paid by pets</span></div>
            <div className="kb-tile"><span className="kb-tile__v">{money(totals.bellies)}</span><span className="kb-tile__k">in bellies</span><span className="kb-tile__n small muted">the pets&apos; own money</span></div>
            <div className={`kb-tile ${withdrawable === 0n ? "kb-tile--warn" : ""}`}><span className="kb-tile__v">{fmt(withdrawable.toString(), 2)}</span><span className="kb-tile__k">NEAR to withdraw</span><span className="kb-tile__n small muted">of {fmt(cfg.treasury, 2)} in the treasury{withdrawable < treasury ? " · storage pins the rest" : ""}</span></div>
          </div>
        }
      >
        <Badge tone="money">both contracts live</Badge>
        <Badge tone="chain">pets.kibble.near · arena.kibble.near</Badge>
        <Badge tone="neutral">read {new Date(readAt).toUTCString().slice(5, 22)} UTC</Badge>
      </PageHero>

      {attention.length > 0 && (
        <section>
          <div className="kb-band kb-band--coral ad-attention">
            <div className="stack" style={{ gap: 2 }}>
              <span className="label" style={{ color: "var(--coral)" }}>Needs attention</span>
              <span className="small muted">{attention.length === 1 ? "One thing" : `${attention.length} things`}{fixes ? `, ${fixes} of them transfer${fixes === 1 ? "" : "s"} you can send from the Top up card` : ""}.</span>
            </div>
            <ul className="ad-attention__list">
              {attention.map((a, i) => (
                <li key={i}><span className="ad-attention__dot" aria-hidden="true" /><span className="small">{a.text}{a.fix ? <> Send {suggested(a.fix)} NEAR.</> : null}</span></li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {msg && <section><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      {/* money */}
      <section className="stack" style={{ gap: 14 }}>
        <div className="ad-head"><h2 className="display-md">Money</h2><span className="small muted">What is yours, what each account can still do, and the transfers that keep it running.</span></div>
        <div className="ad-money">
          <div className="card stack ad-card" style={{ gap: 12 }}>
            <span className="title">Revenue waiting</span>
            <div className="stack" style={{ gap: 8 }}>
              <Row k="Treasury, pets contract" v={`${fmt(cfg.treasury)} NEAR`} />
              <div className="ad-meter" role="img" aria-label={`${fmt(withdrawable.toString())} of ${fmt(cfg.treasury)} NEAR can leave now`}><span style={{ width: treasury > 0n ? `${Number((withdrawable * 1000n) / treasury) / 10}%` : "0%" }} /></div>
              <span className="small muted">{withdrawable < treasury ? `${fmt(withdrawable.toString())} NEAR can leave now. The rest is pinned as the storage stake until pets.kibble.near is topped up.` : "All of it can leave now."}</span>
              <Row k="Arena fees" v={`${fmt(cfg.fees, 4)} NEAR`} />
              <Row k="Intents fees" v={`${(Number(cfg.intents.polygonUsdc) / 1e6).toFixed(2)} USDC · ${fmt(cfg.intents.wnear)} wNEAR`} />
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Button size="sm" disabled={busy !== null || withdrawable <= 0n} onClick={() => run("wt", "Confirm in your wallet", () => wallet.call(PETS, "withdraw_treasury", { amount: withdrawable.toString() }), "Treasury withdrawn to your wallet")}>{withdrawable > 0n ? `Withdraw ${fmt(withdrawable.toString(), withdrawable < 10_000_000_000_000_000_000_000n ? 4 : 3)} NEAR` : room ? "Nothing free to withdraw" : "Headroom unread, reload"}</Button>
              <Button size="sm" variant="secondary" disabled={busy !== null || cfg.fees === "0"} onClick={() => run("wf", "Confirm in your wallet", () => wallet.call(ARENA, "withdraw_fees", { amount: cfg.fees }), "Arena fees withdrawn")}>Withdraw arena fees</Button>
            </div>
            <span className="small muted">Intents fees are withdrawn from the Intents interface to any chain.</span>
          </div>

          <div className="card stack ad-card" style={{ gap: 12 }}>
            <span className="title">Accounts</span>
            <table className="ad-accounts">
              <tbody>
                {accounts.map((a) => {
                  const n = accountNote[a];
                  return (
                    <tr key={a}>
                      <td><span className="small" style={{ fontWeight: 800 }}>{a}</span><br /><span className="small muted" style={{ color: n?.warn ? "var(--coral)" : undefined }}>{n?.note ?? ""}{n?.warn ? " · low" : ""}</span></td>
                      <td className="num" style={{ color: n?.warn ? "var(--coral)" : undefined }}>{fmt(balances[a], 2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <span className="small muted">Headroom is what a contract can still spend on storage after what it owes its pets. Below 1 NEAR, top it up. A thought costs the brain about {GAS_PER_THOUGHT} NEAR of gas; a guest adoption costs the sponsor {PER_ADOPTION} NEAR; a relayed call about {PER_RELAY}.</span>
          </div>

          <div className="card stack ad-card" style={{ gap: 12 }}>
            <span className="title">Top up</span>
            <span className="small muted">One transfer each, from your wallet. The suggested amounts cover a week of judging.</span>
            <div className="stack" style={{ gap: 8 }}>
              {order.filter((a) => a !== "kibble.near").map((a) => (
                <TopUp key={a} label={a} value={suggested(a)} onChange={(v) => setTopup({ ...topup, [a]: v })} busy={busy !== null} onSend={() => run(`t-${a}`, "Confirm in your wallet", () => wallet.transfer(a, nearToYocto(suggested(a))), `Sent ${suggested(a)} NEAR to ${a}`)} />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* pets */}
      <section className="stack" style={{ gap: 14 }}>
        <div className="ad-head">
          <h2 className="display-md">Pets · {pets.length}</h2>
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run("rm", "Confirm in your wallet", () => wallet.call(PETS, "refresh_media", { pet_ids: pets.map((p) => p.id) }, "0", "100000000000000"), "Media refreshed for every pet")}>Refresh media</Button>
        </div>
        <div className="card scroll-x ad-table">
          <table className="table">
            <thead><tr><th>#</th><th>Pet</th><th>Owner</th><th>Kibble</th><th>Level</th><th>Thoughts</th><th>Today</th><th>Mood</th><th>Active</th><th></th></tr></thead>
            <tbody>
              {pets.map((p) => { const v = byId.get(p.id); return (
                <tr key={p.id}>
                  <td className="num muted">{p.id}</td>
                  <td><b>{p.name}</b> <span className="small muted">{p.species}{p.trait ? ` · ${p.trait}` : ""}{p.outfit?.length ? ` · ${p.outfit.join(", ")}` : ""}{p.parents ? ` · born to ${p.parents[0]} and ${p.parents[1]}` : ""}</span></td>
                  <td className="num small">{p.owner || "?"}</td>
                  <td className="num">{money(p.balanceUsd)}</td>
                  <td className="num">{p.level} <span className="muted">({p.xp}/{p.xpToNext})</span></td>
                  <td className="num">{v?.thoughts ?? 0}</td>
                  <td className="num">{v ? fmt(v.daily_spent, 4) : "0"}</td>
                  <td><Badge tone={p.mood === "content" ? "money" : p.mood === "asleep" ? "neutral" : "warn"}>{p.mood}</Badge></td>
                  <td className="small muted" style={{ whiteSpace: "nowrap" }}>{v ? ago(v.last_active_at) : ""}</td>
                  <td className="small" style={{ whiteSpace: "nowrap" }}><a href={`/pet/${p.id}`}>page</a> · <a href={`/api/pet/${p.id}/verify`}>verify</a></td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
      </section>

      {/* settings + activity */}
      <section className="stack" style={{ gap: 14 }}>
        <div className="ad-head"><h2 className="display-md">Settings and activity</h2><span className="small muted">Each save is one signed call to set_config. The fixed fields are not on this page on purpose.</span></div>
        <div className="ad-three">
          <form className="card stack ad-card" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); run("pc", "Confirm in your wallet", () => wallet.call(PETS, "set_config", { config: { ...cfg.pets, mint_fee: nearToYocto(Number(pc.mint_fee)), min_food: nearToYocto(Number(pc.min_food)), feed_fee_bps: Number(pc.feed_fee_bps), base_uri: pc.base_uri, testnet_tools: pc.testnet_tools } }), "Pet contract settings saved"); }}>
            <span className="title">Pets contract</span>
            <Field label="Mint fee (NEAR)" value={pc.mint_fee} onChange={(v) => setPc({ ...pc, mint_fee: v })} />
            <Field label="Minimum first bowl (NEAR)" value={pc.min_food} onChange={(v) => setPc({ ...pc, min_food: v })} />
            <Field label="Feed fee (basis points, 200 = 2%)" value={pc.feed_fee_bps} onChange={(v) => setPc({ ...pc, feed_fee_bps: v })} />
            <Field label="Media base URL" value={pc.base_uri} onChange={(v) => setPc({ ...pc, base_uri: v })} />
            <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={pc.testnet_tools} onChange={(e) => setPc({ ...pc, testnet_tools: e.target.checked })} /> Demo tools on (XP, skip days, starve)</label>
            <span className="small muted">Fixed: admin {cfg.pets.admin}, brain {cfg.pets.brain}, arena {cfg.pets.arena}.</span>
            <div className="row"><Button size="sm" type="submit" disabled={busy !== null}>Save pets settings</Button></div>
          </form>
          <form className="card stack ad-card" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); run("ac", "Confirm in your wallet", () => wallet.call(ARENA, "set_config", { config: { ...cfg.arena, referee_fee_bps: Number(ac.referee_fee_bps), job_fee_bps: Number(ac.job_fee_bps), sale_fee_bps: Number(ac.sale_fee_bps) } }), "Arena settings saved"); }}>
            <span className="title">Arena contract</span>
            <Field label="Referee share of a duel pot (bps)" value={ac.referee_fee_bps} onChange={(v) => setAc({ ...ac, referee_fee_bps: v })} />
            <Field label="Job fee (bps)" value={ac.job_fee_bps} onChange={(v) => setAc({ ...ac, job_fee_bps: v })} />
            <Field label="Sale fee (bps)" value={ac.sale_fee_bps} onChange={(v) => setAc({ ...ac, sale_fee_bps: v })} />
            <span className="small muted">Not on chain: sponsored adoption cap {sponsoredCap} (MAX_SPONSORED_ADOPTIONS on Netlify), thought price 0.0008 NEAR (lib/brain.ts).</span>
            <div className="row"><Button size="sm" type="submit" disabled={busy !== null}>Save arena settings</Button></div>
          </form>
          <div className="card stack ad-card" style={{ gap: 0 }}>
            <span className="title" style={{ paddingBottom: 8 }}>Latest activity</span>
            {activity.length === 0 && <span className="body muted">Nothing yet.</span>}
            {activity.map((a, i) => (
              <div key={i} className="ad-act">
                <Badge>{a.kind}</Badge>
                <span className="small ad-act__text">{a.href ? <a href={a.href} style={{ color: "inherit" }}>{a.text}</a> : a.text}</span>
                <span className="small muted" style={{ whiteSpace: "nowrap" }}>{a.at ? ago(a.at * 1e6) : ""}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* how it works */}
      <section className="stack" style={{ gap: 14 }}>
        <div className="ad-head"><h2 className="display-md">How the machine works</h2></div>
        <div className="card ad-how">
          <Para title="Accounts">kibble.near is you: the admin of both contracts and where fees collect. pets.kibble.near is the NFT collection and the ledger that holds every pet&apos;s balance. arena.kibble.near runs duels, jobs and sales and may only move pet money through the pets contract&apos;s rules. brain.kibble.near is the AI&apos;s identity: keys limited to charging a thought, adding XP, demo tools, dressing, awards, settling a duel and delivering a job. players.kibble.near owns the house pets; guests.kibble.near makes guest accounts and pays their first bowl; relayer.kibble.near pays guests&apos; gas.</Para>
          <Para title="A thought">The pet pays 0.0008 NEAR from its own balance into the treasury. The compute runs on a Private TEE model at NEAR AI Cloud and is paid from your NEAR AI credits (about $0.001 to $0.003). The brain pays about {GAS_PER_THOUGHT} NEAR gas. The reply comes back signed by the enclave; the diary&apos;s hash and the prompt&apos;s hash are committed on the pet.</Para>
          <Para title="Where fees come from">Mint 0.1 NEAR and 2% of every feed go to the treasury, as do wardrobe purchases and 5% of every stud fee. 5% of a duel pot goes to the referee, which is the treasury while the house model referees. 5% of a job bounty and 3% of a sale go to the arena fees. Feeds through NEAR Intents carry a 2% app fee held inside intents.near.</Para>
          <Para title="What you cannot do">Move a pet&apos;s balance, read its chat, or change who owns it. Retiring a pet refunds its whole balance to its owner. Selling or linking moves the balance with the token. The only money that is yours is the fees above, and the only keys that touch pet money are the contracts&apos; own rules.</Para>
          <Para title="Where to look">Contracts on NearBlocks: pets.kibble.near and arena.kibble.near. The app on Netlify (site playkibble). The diary in Supabase (project Kibble, table docs). The code at github.com/isaacessuman/kibble; docs/ARCHITECTURE.md and docs/AUDIT-2026-10-22.md explain the rest.</Para>
        </div>
      </section>
    </main>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="ad-row">
      <span className="small muted">{k}</span>
      <span className="num">{v}</span>
    </div>
  );
}
function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="stack" style={{ gap: 4 }}><span className="small">{label}</span><input className="input" value={value} onChange={(e) => onChange(e.target.value)} style={{ padding: "8px 12px" }} /></label>;
}
function TopUp({ label, value, onChange, onSend, busy }: { label: string; value: string; onChange: (v: string) => void; onSend: () => void; busy: boolean }) {
  return (
    <div className="ad-topup">
      <span className="small" style={{ fontWeight: 800 }}>{label}</span>
      <input className="input num" value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" aria-label={`NEAR to send to ${label}`} />
      <Button size="sm" variant="secondary" onClick={onSend} disabled={busy || !(Number(value) > 0)}>Send</Button>
    </div>
  );
}
function Para({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="stack" style={{ gap: 4 }}><span className="title">{title}</span><p className="small muted" style={{ margin: 0, lineHeight: 1.55 }}>{children}</p></div>;
}
