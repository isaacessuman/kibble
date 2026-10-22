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
};

const toNear = (y: string) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;
const fmt = (y: string, d = 3) => toNear(y).toFixed(d);
const ago = (ns: number) => { const h = Math.round((Date.now() - ns / 1e6) / 3_600_000); return h < 1 ? "just now" : h < 36 ? `${h} h ago` : `${Math.round(h / 24)} d ago`; };
type Msg = { tone: "warn" | "money" | "chain"; text: string };

export function AdminClient({ balances, cfg, pets, views, activity, sponsoredCap, headroom }: Props) {
  // what the treasury can actually pay out: the contract keeps the storage stake and the pets'
  // own money first; `owed` already counts the treasury, so add it back
  const room = headroom[PETS];
  const treasury = BigInt(cfg.treasury);
  // without a fresh headroom read, offer nothing rather than an amount the contract will refuse
  const withdrawable = room?.withdrawable !== undefined ? BigInt(room.withdrawable) : 0n;
  const router = useRouter();
  const wallet = useWallet();
  const [preview, setPreview] = useState(false);
  useEffect(() => { setPreview(process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("preview") === "1"); }, []);
  const isAdmin = (!!wallet.account && wallet.account === cfg.pets.admin) || preview;
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pc, setPc] = useState({ mint_fee: fmt(cfg.pets.mint_fee, 2), min_food: fmt(cfg.pets.min_food, 2), feed_fee_bps: String(cfg.pets.feed_fee_bps), base_uri: cfg.pets.base_uri, testnet_tools: cfg.pets.testnet_tools });
  const [ac, setAc] = useState({ referee_fee_bps: String(cfg.arena.referee_fee_bps), job_fee_bps: String(cfg.arena.job_fee_bps), sale_fee_bps: String(cfg.arena.sale_fee_bps) });
  const [topup, setTopup] = useState({ brain: "1.5", players: "1", guests: "2" });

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

  // What the balances buy, measured on chain: a thought costs the brain about 0.00025 NEAR of gas
  // (charge_inference, 25 recent calls, 22 Oct); a guest adoption costs the sponsor 0.4 NEAR
  // (0.1 to fund the account, 0.3 for the mint and first bowl). Each keeps a 0.1 NEAR reserve for storage.
  const thoughtsLeft = Math.max(0, Math.floor((toNear(balances["brain.kibble.near"] ?? "0") - 0.1) / 0.00025));
  const adoptionsFunded = Math.max(0, Math.floor((toNear(balances["guests.kibble.near"] ?? "0") - 0.1) / 0.4));
  const adoptionsCapped = Math.max(0, sponsoredCap - pets.length);
  const adoptionsLeft = Math.min(adoptionsFunded, adoptionsCapped);
  const spare = (a: string, what: string) => (a === "brain.kibble.near" ? `about ${thoughtsLeft.toLocaleString("en-US")} ${what}` : a === "guests.kibble.near" ? `about ${adoptionsLeft} ${what}` : "");
  const byId = new Map(views.map((v) => [v.id, v]));

  const totals = {
    thoughts: views.reduce((n, v) => n + v.thoughts, 0),
    bellies: pets.reduce((n, p) => n + p.balanceUsd, 0),
    awake: pets.filter((p) => p.mood !== "asleep").length,
    hungry: pets.filter((p) => p.mood === "hungry" || p.mood === "sad").length,
  };
  const attention: string[] = [];
  if (adoptionsFunded < 3) attention.push(`guests.kibble.near can sponsor ${adoptionsFunded} more adoption${adoptionsFunded === 1 ? "" : "s"}: top it up (0.4 NEAR each)`);
  if (thoughtsLeft < 2000) attention.push(`brain.kibble.near has gas for about ${thoughtsLeft.toLocaleString("en-US")} thoughts`);
  if (toNear(balances["players.kibble.near"] ?? "0") < 0.3) attention.push("players.kibble.near is low; the house pets cannot stake duels");
  for (const [a, h] of Object.entries(headroom)) if (toNear(h.free) < 1) attention.push(`${a} has ${fmt(h.free, 2)} NEAR of storage headroom; every new pet, duel or job needs some`);
  if (totals.hungry) attention.push(`${totals.hungry} ${totals.hungry === 1 ? "pet is" : "pets are"} hungry or neglected`);

  if (!wallet.account && !preview) {
    return (
      <PageHero eyebrow="Owner's room" tone="gold" art="/brand/mark@2x.webp" artAlt="The Kibble mark" title="Connect the admin wallet." lede={`This page is for ${cfg.pets.admin}. Everyone else can read the contracts on NearBlocks; nothing here can move a pet's money, because no key exists that could.`}>
        <Button onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>
        <Button href="https://nearblocks.io/address/pets.kibble.near" variant="secondary">pets.kibble.near on NearBlocks</Button>
      </PageHero>
    );
  }
  if (!isAdmin) {
    return (
      <PageHero eyebrow="Owner's room" tone="gold" title="Not the admin." lede={`${wallet.account} is connected; the admin is ${cfg.pets.admin}. Nothing here would work for you anyway: the contracts check the caller.`} />
    );
  }

  return (
    <>
      <PageHero
        compact
        eyebrow={`Owner's room · ${wallet.account ?? "preview"}`}
        tone="gold"
        title="The owner's room."
        lede="Every change here is a transaction you sign. No button on this page can move a pet's balance: no key exists that could."
        aside={
          <div className="kb-tiles" style={{ gridTemplateColumns: "repeat(2, 1fr)" }}>
            <div className="kb-tile"><span className="kb-tile__v">{pets.length}</span><span className="kb-tile__k">pets</span><span className="kb-tile__n">{totals.awake} awake</span></div>
            <div className="kb-tile"><span className="kb-tile__v">{totals.thoughts.toLocaleString("en-US")}</span><span className="kb-tile__k">thoughts</span><span className="kb-tile__n">all paid by pets</span></div>
            <div className="kb-tile"><span className="kb-tile__v">{money(totals.bellies)}</span><span className="kb-tile__k">in bellies</span><span className="kb-tile__n">the pets&apos; own money</span></div>
            <div className={`kb-tile ${withdrawable === 0n ? "kb-tile--warn" : ""}`}><span className="kb-tile__v">{fmt(withdrawable.toString(), 2)}</span><span className="kb-tile__k">NEAR to withdraw</span><span className="kb-tile__n">of {fmt(cfg.treasury, 2)} in the treasury</span></div>
          </div>
        }
      />
      {attention.length > 0 && (
        <section className="wrap" style={{ paddingBottom: 20 }}>
          <div className="kb-band kb-band--coral stack" style={{ gap: 6 }}>
            <span className="label" style={{ color: "var(--coral)" }}>Needs attention</span>
            {attention.map((a) => <span key={a} className="small">{a}</span>)}
          </div>
        </section>
      )}
      <section className="wrap stack" style={{ gap: 8, paddingBottom: 20 }}>
      </section>
      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      {/* money */}
      <section className="wrap stack" style={{ gap: 12, paddingBottom: 32 }}>
        <span className="label muted">Money</span>
        <div className="grid cols-3" style={{ gap: 16, alignItems: "start" }}>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="title">Revenue waiting</span>
            <Row k="Treasury (pets contract)" v={`${fmt(cfg.treasury)} NEAR`} note={withdrawable < BigInt(cfg.treasury) ? `${fmt(withdrawable.toString())} NEAR can leave now; the rest is pinned as the storage stake until the account is topped up` : undefined} />
            <Row k="Arena fees" v={`${fmt(cfg.fees, 4)} NEAR`} />
            <Row k="Intents fees" v={`${(Number(cfg.intents.polygonUsdc) / 1e6).toFixed(2)} USDC · ${fmt(cfg.intents.wnear)} wNEAR`} />
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Button size="sm" disabled={busy !== null || withdrawable <= 0n} onClick={() => run("wt", "Confirm in your wallet", () => wallet.call(PETS, "withdraw_treasury", { amount: withdrawable.toString() }), "Treasury withdrawn to your wallet")}>{withdrawable > 0n ? `Withdraw ${fmt(withdrawable.toString())} NEAR` : room ? "Nothing free to withdraw" : "Headroom unread, reload"}</Button>
              <Button size="sm" variant="secondary" disabled={busy !== null || cfg.fees === "0"} onClick={() => run("wf", "Confirm in your wallet", () => wallet.call(ARENA, "withdraw_fees", { amount: cfg.fees }), "Arena fees withdrawn")}>Withdraw arena fees</Button>
            </div>
            <span className="small muted">Intents fees are withdrawn from the Intents interface to any chain.</span>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="title">Accounts</span>
            {Object.entries(balances).map(([a, y]) => (
              <Row key={a} k={a} v={`${fmt(y, 2)} NEAR`} note={a === "brain.kibble.near" ? spare(a, "thoughts of gas left") : a === "guests.kibble.near" ? spare(a, adoptionsCapped <= adoptionsFunded ? "adoptions left under the cap" : "adoptions left") : a === "players.kibble.near" ? "house pets and their duel stakes" : undefined} warn={(a === "brain.kibble.near" && thoughtsLeft < 2000) || (a === "guests.kibble.near" && adoptionsFunded < 3) || (a === "players.kibble.near" && toNear(balances[a] ?? "0") < 0.3)} />
            ))}
            {Object.entries(headroom).map(([a, h]) => (
              <Row key={`room-${a}`} k={`${a} storage headroom`} v={`${fmt(h.free, 2)} NEAR`} note={`owes ${fmt(h.owed, 2)} NEAR, storage stake ${fmt(h.storageNear, 2)} NEAR`} warn={toNear(h.free) < 1} />
            ))}
            <span className="small muted">Headroom is what a contract can still spend on storage after what it owes its pets and players. Below 1 NEAR, top the contract account up: every new pet, duel or job costs it a little storage. A thought costs the brain about 0.00025 NEAR of gas; a guest adoption costs the sponsor 0.4 NEAR.</span>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="title">Top up</span>
            <span className="small muted">The brain pays gas for every thought; guests.kibble.near pays for guest adoptions (about 0.4 NEAR each, cap {sponsoredCap}); players.kibble.near owns the house pets and stakes their duels.</span>
            <TopUp label="brain.kibble.near" value={topup.brain} onChange={(v) => setTopup({ ...topup, brain: v })} busy={busy !== null} onSend={() => run("tb", "Confirm in your wallet", () => wallet.transfer("brain.kibble.near", nearToYocto(topup.brain)), `Sent ${topup.brain} NEAR to the brain`)} />
            <TopUp label="guests.kibble.near" value={topup.guests} onChange={(v) => setTopup({ ...topup, guests: v })} busy={busy !== null} onSend={() => run("tg", "Confirm in your wallet", () => wallet.transfer("guests.kibble.near", nearToYocto(topup.guests)), `Sent ${topup.guests} NEAR to the sponsor`)} />
            <TopUp label="players.kibble.near" value={topup.players} onChange={(v) => setTopup({ ...topup, players: v })} busy={busy !== null} onSend={() => run("tp", "Confirm in your wallet", () => wallet.transfer("players.kibble.near", nearToYocto(topup.players)), `Sent ${topup.players} NEAR to the house`)} />
          </div>
        </div>
      </section>

      {/* settings */}
      <section className="wrap stack" style={{ gap: 12, paddingBottom: 32 }}>
        <span className="label muted">Settings</span>
        <div className="grid cols-2" style={{ gap: 16, alignItems: "start" }}>
          <form className="card stack" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); run("pc", "Confirm in your wallet", () => wallet.call(PETS, "set_config", { config: { ...cfg.pets, mint_fee: nearToYocto(Number(pc.mint_fee)), min_food: nearToYocto(Number(pc.min_food)), feed_fee_bps: Number(pc.feed_fee_bps), base_uri: pc.base_uri, testnet_tools: pc.testnet_tools } }), "Pet contract settings saved"); }}>
            <span className="title">Pets contract</span>
            <Field label="Mint fee (NEAR)" value={pc.mint_fee} onChange={(v) => setPc({ ...pc, mint_fee: v })} />
            <Field label="Minimum first bowl (NEAR)" value={pc.min_food} onChange={(v) => setPc({ ...pc, min_food: v })} />
            <Field label="Feed fee (basis points, 200 = 2%)" value={pc.feed_fee_bps} onChange={(v) => setPc({ ...pc, feed_fee_bps: v })} />
            <Field label="Media base URL" value={pc.base_uri} onChange={(v) => setPc({ ...pc, base_uri: v })} />
            <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={pc.testnet_tools} onChange={(e) => setPc({ ...pc, testnet_tools: e.target.checked })} /> Demo tools on (XP, skip days, starve)</label>
            <span className="small muted">Fixed: admin {cfg.pets.admin}, brain {cfg.pets.brain}, arena {cfg.pets.arena}.</span>
            <div className="row"><Button size="sm" type="submit" disabled={busy !== null}>Save pets settings</Button></div>
          </form>
          <form className="card stack" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); run("ac", "Confirm in your wallet", () => wallet.call(ARENA, "set_config", { config: { ...cfg.arena, referee_fee_bps: Number(ac.referee_fee_bps), job_fee_bps: Number(ac.job_fee_bps), sale_fee_bps: Number(ac.sale_fee_bps) } }), "Arena settings saved"); }}>
            <span className="title">Arena contract</span>
            <Field label="Referee share of a duel pot (bps)" value={ac.referee_fee_bps} onChange={(v) => setAc({ ...ac, referee_fee_bps: v })} />
            <Field label="Job fee (bps)" value={ac.job_fee_bps} onChange={(v) => setAc({ ...ac, job_fee_bps: v })} />
            <Field label="Sale fee (bps)" value={ac.sale_fee_bps} onChange={(v) => setAc({ ...ac, sale_fee_bps: v })} />
            <span className="small muted">App settings that are not on chain: sponsored adoption cap {sponsoredCap} (MAX_SPONSORED_ADOPTIONS on Netlify), thought price 0.0008 NEAR (lib/brain.ts).</span>
            <div className="row"><Button size="sm" type="submit" disabled={busy !== null}>Save arena settings</Button></div>
          </form>
        </div>
      </section>

      {/* pets */}
      <section className="wrap stack" style={{ gap: 12, paddingBottom: 32 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="label muted">Pets · {pets.length}</span>
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run("rm", "Confirm in your wallet", () => wallet.call(PETS, "refresh_media", { pet_ids: pets.map((p) => p.id) }, "0", "100000000000000"), "Media refreshed for every pet")}>Refresh media</Button>
        </div>
        <div className="card scroll-x" style={{ padding: "8px 16px" }}>
          <table className="table">
            <thead><tr><th>#</th><th>Pet</th><th>Owner</th><th>Kibble</th><th>Level</th><th>Thoughts</th><th>Spent today</th><th>Mood</th><th>Last active</th><th></th></tr></thead>
            <tbody>
              {pets.map((p) => { const v = byId.get(p.id); return (
                <tr key={p.id}>
                  <td className="num muted">{p.id}</td>
                  <td><span className="title">{p.name}</span> <span className="small muted">{p.species}{p.trait ? ` · ${p.trait}` : ""}</span></td>
                  <td className="num small">{p.owner || "?"}</td>
                  <td className="num">{money(p.balanceUsd)}</td>
                  <td className="num">{p.level} <span className="muted">({p.xp}/{p.xpToNext})</span></td>
                  <td className="num">{v?.thoughts ?? 0}</td>
                  <td className="num">{v ? fmt(v.daily_spent, 4) : "0"} NEAR</td>
                  <td><Badge tone={p.mood === "content" ? "money" : p.mood === "asleep" ? "neutral" : "warn"}>{p.mood}</Badge></td>
                  <td className="small muted">{v ? ago(v.last_active_at) : ""}</td>
                  <td className="row" style={{ gap: 6 }}><a className="small" href={`/pet/${p.id}`}>page</a><a className="small" href={`/api/pet/${p.id}/verify`}>verify</a></td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
      </section>

      {/* activity */}
      <section className="wrap stack" style={{ gap: 12, paddingBottom: 32 }}>
        <span className="label muted">Latest activity</span>
        <div className="card stack" style={{ gap: 0 }}>
          {activity.length === 0 && <span className="body muted">Nothing yet.</span>}
          {activity.map((a, i) => (
            <div key={i} className="row" style={{ gap: 12, padding: "10px 0", borderTop: i ? "1px solid var(--cream-200)" : 0, alignItems: "start" }}>
              <Badge>{a.kind}</Badge>
              <span className="small" style={{ flex: 1 }}>{a.href ? <a href={a.href} style={{ color: "inherit" }}>{a.text}</a> : a.text}</span>
              <span className="small muted" style={{ whiteSpace: "nowrap" }}>{a.at ? ago(a.at * 1e6) : ""}</span>
            </div>
          ))}
        </div>
      </section>

      {/* how it works */}
      <section className="wrap stack" style={{ gap: 12, paddingBottom: 72 }}>
        <span className="label muted">How the machine works</span>
        <div className="card stack" style={{ gap: 16 }}>
          <Para title="Accounts">kibble.near is you: the admin of both contracts and where fees collect. pets.kibble.near is the NFT collection and the ledger that holds every pet&apos;s balance. arena.kibble.near runs duels, jobs and sales and may only move pet money through the pets contract&apos;s rules. brain.kibble.near is the AI&apos;s identity: keys limited to charging a thought, adding XP, demo tools, settling a duel and delivering a job. players.kibble.near creates guest accounts, pays their first bowl and owns the house pets.</Para>
          <Para title="A thought">The pet pays 0.0008 NEAR from its own balance into the treasury. The compute runs on a Private TEE model at NEAR AI Cloud and is paid from your NEAR AI credits (about $0.001 to $0.003). The brain pays about 0.0003 NEAR gas. The reply comes back signed by the enclave; the diary&apos;s hash is committed as the pet&apos;s memory_root.</Para>
          <Para title="Where fees come from">Mint 0.1 NEAR and 2% of every feed go to the treasury. 5% of a duel pot goes to the referee, which is the treasury while the house model referees. 5% of a job bounty and 3% of a sale go to the arena fees. Feeds through NEAR Intents also carry a 2% app fee held inside intents.near. Pay-to-talk and API hiring pay the pet itself, which turns into thoughts, which turns into treasury.</Para>
          <Para title="What you cannot do">Move a pet&apos;s balance, read its chat, or change who owns it. Retiring a pet refunds its whole balance to its owner. Selling or linking moves the balance with the token. The only money that is yours is the fees above, and the only keys that touch pet money are the contracts&apos; own rules.</Para>
          <Para title="Where to look">Contracts on NearBlocks: pets.kibble.near and arena.kibble.near. The app on Netlify (site playkibble). The diary in Supabase (project Kibble, table docs). The code at github.com/isaacessuman/kibble; docs/ARCHITECTURE.md and docs/AUDIT-2026-10-21.md explain the rest.</Para>
        </div>
      </section>
    </>
  );
}

function Row({ k, v, note, warn }: { k: string; v: string; note?: string; warn?: boolean }) {
  return (
    <div className="row" style={{ justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
      <span className="small muted">{k}</span>
      <span className="stack" style={{ gap: 0, alignItems: "flex-end" }}>
        <span className="num small" style={{ color: warn ? "var(--coral)" : undefined }}>{v}{warn ? " · low" : ""}</span>
        {note ? <span className="small muted" style={{ color: warn ? "var(--coral)" : undefined }}>{note}</span> : null}
      </span>
    </div>
  );
}
function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="stack" style={{ gap: 4 }}><span className="small">{label}</span><input className="input" value={value} onChange={(e) => onChange(e.target.value)} style={{ padding: "8px 12px" }} /></label>;
}
function TopUp({ label, value, onChange, onSend, busy }: { label: string; value: string; onChange: (v: string) => void; onSend: () => void; busy: boolean }) {
  return (
    <div className="row" style={{ gap: 8, alignItems: "center" }}>
      <span className="small" style={{ flex: 1 }}>{label}</span>
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" style={{ width: 80, padding: "8px 10px" }} aria-label={`NEAR to send to ${label}`} />
      <Button size="sm" variant="secondary" onClick={onSend} disabled={busy || !(Number(value) > 0)}>Send</Button>
    </div>
  );
}
function Para({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="stack" style={{ gap: 4 }}><span className="title">{title}</span><p className="body muted" style={{ margin: 0 }}>{children}</p></div>;
}
