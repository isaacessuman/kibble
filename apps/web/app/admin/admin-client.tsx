"use client";

import { LOOKS, onChainLook } from "@/lib/looks";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Strip } from "@/components/kibble";
import { money, type Pet } from "@/lib/pets";
import { ARENA, PETS } from "@/lib/guest-sign";
import { nearToYocto, useWallet, describeTxError } from "@/lib/wallet";
import { ADMIN_RECIPIENT, adminMessage, codesMessage, prizeMessage } from "@/lib/admin-message";
import type { AdoptCode } from "@/lib/codes";
import type { Activity, ArenaConfig, ArenaState, ClockRun, ContractState, KeySummary, OddsState, PetsConfig, SavingsBook } from "@/lib/admin";
import type { Market } from "@/lib/odds";
import type { SafetyState } from "@/lib/admin";
import { holdFixes, wantedHolds } from "@/lib/odds-holds";
import { generateNonce } from "near-kit";

/* The owner's room as a control room (option A, chosen 24 Oct): a sidebar of sections, what needs
   doing first, four totals, then one card per contract with its actions, the markets to settle, the
   savings jar, the town clock, every account with its keys, the settings (reviewed before signing),
   the pets and the latest activity. Every button is one transaction kibble.near signs; nothing here
   can move a pet's own balance. */

const ODDS = "odds.kibble.near";
type Props = {
  balances: Record<string, string>;
  cfg: { pets: PetsConfig; arena: ArenaConfig; treasury: string; fees: string; intents: { wnear: string; polygonUsdc: string } };
  headroom: Record<string, { free: string; storageNear: string; owed: string; withdrawable?: string }>;
  contracts: Record<string, ContractState>;
  keys: Record<string, KeySummary>;
  arena: ArenaState | null;
  savings: SavingsBook | null;
  odds: OddsState;
  clock: { hourly: ClockRun[]; day: { at: number; actions: number } | null; tournament: { week: string; champion: string | null; paid: boolean; at: number } | null };
  markets: Market[];
  telegramChats: number;
  pets: Pet[];
  views: Array<{ id: string; thoughts: number; last_active_at: number; daily_spent: string }>;
  activity: Activity[];
  /** each pet's Odds hold end on the pets contract (ms), or null */
  holds: Record<string, number | null>;
  /** Sunday sponsorships waiting for the admin to pay their champion (the brain key can't) */
  sponsorsDue: Array<{ week: string; champion: string; amount: string; marketId: string }>;
  /** Telegram Stars: /paysupport messages this week and paid orders whose delivery needs a look (counts only) */
  starsHelp?: { requests: number; review: number };
  /** the round-3 safety controls' state (design A, light): paused markets, brain change, results waiting, owed payouts, stuck duels */
  safety?: SafetyState;
  sponsoredCap: number;
  readAt: number;
};

const Y = 1_000_000_000_000_000_000n;
const toNear = (y: string | bigint | null | undefined) => Number(BigInt(y ?? 0) / Y) / 1_000_000;
const fmt = (y: string | bigint | null | undefined, d = 3) => toNear(y).toFixed(d);
const agoMs = (ms: number) => { const m = Math.round((Date.now() - ms) / 60_000); return m < 2 ? "just now" : m < 90 ? `${m} min ago` : m < 36 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const short = (h: string) => (h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h);
type Msg = { tone: "warn" | "money" | "chain"; text: string };

const ROLES: Record<string, string> = {
  "kibble.near": "you: admin of all three contracts, where withdrawals land",
  "pets.kibble.near": "pet NFTs, bowls, savings jar, Base pocket",
  "arena.kibble.near": "duels, jobs and market escrow",
  "odds.kibble.near": "Predict and Trade markets",
  "brain.kibble.near": "the referee: charges thoughts, settles duels, delivers jobs",
  "relayer.kibble.near": "pays guests' gas, owns the featured pet, savings ticks",
  "oddsbrain.kibble.near": "the odds brain: opens and settles markets (function-call key only)",
  "players.kibble.near": "owns the house pets",
  "guests.kibble.near": "makes guest accounts and pays their first bowl",
};
const SECTIONS = [["overview", "Overview"], ["contracts", "Contracts"], ["markets", "Markets"], ["savings", "Savings jar"], ["shop", "Shop"], ["clock", "Town clock"], ["accounts", "Accounts and keys"], ["settings", "Settings"], ["codes", "Adoption codes"], ["pets", "Pets"], ["activity", "Activity"]] as const;

export function AdminClient(p: Props) {
  const { balances, cfg, headroom, contracts, keys, arena, savings, odds, clock, markets, pets, views, activity, holds, readAt } = p;
  const router = useRouter();
  const wallet = useWallet();
  const [preview, setPreview] = useState(false);
  useEffect(() => { setPreview(process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("preview") === "1"); }, []);
  const isAdmin = (!!wallet.account && wallet.account === cfg.pets.admin) || preview;
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setMsg({ tone: "chain", text: "Confirm in your wallet…" });
    try {
      await fn();
      setMsg({ tone: "money", text: done });
      setOpen(null);
      setTimeout(() => router.replace(`/admin?fresh=${Date.now()}`), 1500);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "That did not go through") });
    } finally {
      setBusy(null);
    }
  };
  /** A town-clock job, run now: the admin signs a fresh message; the server checks it and starts the job. */
  const runJob = (job: "hourly" | "day" | "tournament") => run(`job-${job}`, async () => {
    const at = Date.now();
    const nonce = generateNonce(); // starts with the time, as the server's signature check (near-kit) requires
    const signed = await wallet.signMessage({ message: adminMessage(job, at), recipient: ADMIN_RECIPIENT, nonce });
    const r = await fetch("/api/admin/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job, at, nonce: btoa(String.fromCharCode(...nonce)), signed }) });
    const d = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new Error(d.error ?? "The job did not start");
  }, `Started: the ${job === "hourly" ? "hourly check" : job === "day" ? "daily round" : "tournament"} runs in the background (a few minutes).`);

  // ------------------------------------------------------------------ numbers
  const c = (a: string) => contracts[a];
  const bal = (a: string) => toNear(balances[a] ?? "0");
  const petsRoom = headroom[PETS];
  const withdrawable = petsRoom?.withdrawable !== undefined ? BigInt(petsRoom.withdrawable) : 0n;
  const petsOwed = petsRoom ? BigInt(petsRoom.owed) - BigInt(cfg.treasury) : 0n;
  const book = odds.book;
  const oddsHead = odds.headroom !== null ? BigInt(odds.headroom.replace(/^-/, "")) * (odds.headroom.startsWith("-") ? -1n : 1n) : null;
  const held = ["pets.kibble.near", "arena.kibble.near", "odds.kibble.near"].reduce((n, a) => n + BigInt(c(a)?.balance ?? "0"), 0n);
  const storage = ["pets.kibble.near", "arena.kibble.near", "odds.kibble.near"].reduce((n, a) => n + BigInt(c(a)?.storage ?? "0"), 0n);
  const owedOthers = petsOwed + BigInt(arena?.owed ?? "0") - BigInt(cfg.fees) + BigInt(book?.reserved ?? "0");
  const yours = withdrawable + BigInt(cfg.fees) + BigInt(book?.treasury ?? "0");
  const flagged = markets.filter((m) => m.proposal?.flagged_by);
  const due = markets.filter((m) => m.proposal && !m.proposal.flagged_by && m.final_at && Date.now() >= Number(BigInt(m.final_at) / 1_000_000n));
  const stale = arena?.staleDuels ?? [];
  // pets held longer than their open riddle and Sunday markets need (the season holds of 24 Oct)
  const holdFix = holdFixes(holds, wantedHolds(markets, readAt), readAt);
  const fixHolds = () => run("holds", async () => {
    for (let i = 0; i < holdFix.length; i += 20) await wallet.callMany(PETS, holdFix.slice(i, i + 20).map((f) => f.until === null
      ? { methodName: "set_hold", args: { pet_id: f.pet, until: null }, gas: "10000000000000", deposit: "1" }
      : { methodName: "set_hold", args: { pet_id: f.pet, until: String(BigInt(f.until) * 1_000_000n) }, gas: "10000000000000", deposit: "1" }));
  }, `Fixed the holds of ${holdFix.length} pet${holdFix.length === 1 ? "" : "s"}: ${holdFix.filter((f) => f.until === null).length} released, ${holdFix.filter((f) => f.until !== null).length} shortened.`);

  // ------------------------------------------------------------------ what needs you
  type Alert = { tone: "bad" | "warn"; text: string; action?: { label: string; go: () => void } };
  const alerts: Alert[] = [];
  if (cfg.pets.testnet_tools) alerts.push({ tone: "bad", text: "Demo tools are ON on mainnet. A stolen brain key could fake a pet's neglect and send it to the shelter.", action: { label: "Turn demo tools off", go: () => void run("tt", () => wallet.call(PETS, "set_config", { config: { ...cfg.pets, testnet_tools: false } }, "1"), "Demo tools are off.") } });
  if (flagged.length) alerts.push({ tone: "bad", text: `${flagged.length} market result${flagged.length === 1 ? " was" : "s were"} flagged. You settle ${flagged.length === 1 ? "it" : "them"} (within three days, or the proposal stands).`, action: { label: "Open markets", go: () => document.getElementById("markets")?.scrollIntoView() } });
  if (oddsHead !== null && oddsHead < 10n ** 24n) alerts.push({ tone: "warn", text: `Odds headroom is ${fmt(oddsHead)} NEAR. A plain transfer to odds.kibble.near raises it (fund() raises the pool instead).`, action: { label: "Send 1 NEAR", go: () => void run("t-odds", () => wallet.transfer(ODDS, nearToYocto(1)), "Sent 1 NEAR to odds.kibble.near.") } });
  if (bal("guests.kibble.near") < 0.5) alerts.push({ tone: "warn", text: `guests.kibble.near has ${bal("guests.kibble.near").toFixed(3)} NEAR; sponsored adoptions pause under 0.5.`, action: { label: "Send 3 NEAR", go: () => void run("t-guests", () => wallet.transfer("guests.kibble.near", nearToYocto(3)), "Sent 3 NEAR to guests.kibble.near.") } });
  // the pets contract's slack is the admin's own treasury, so only the arena's headroom is checked here
  for (const [a, h] of Object.entries(headroom)) if (a !== PETS && toNear(h.free) < 0.3) alerts.push({ tone: "warn", text: `${a} has ${fmt(h.free, 2)} NEAR of storage headroom.`, action: { label: "Send 1 NEAR", go: () => void run(`t-${a}`, () => wallet.transfer(a, nearToYocto(1)), `Sent 1 NEAR to ${a}.`) } });
  for (const s of p.sponsorsDue ?? []) {
    alerts.push({ tone: "warn", text: `The ${s.week} sponsorship (${(Number(BigInt(s.amount) / 10n ** 21n) / 1000).toFixed(2)} NEAR) is due to its champion, pet #${s.champion} (final on Kibble Odds market #${s.marketId}; the contract checks it). Only the admin can pay it.`, action: { label: "Pay it", go: () => void run(`sponsor-${s.week}`, async () => { await wallet.call(PETS, "pay_sponsor", { week: s.week, pet_id: s.champion, market_id: s.marketId }, "1", "100000000000000"); }, `Paid the ${s.week} sponsorship to pet #${s.champion}.`) } });
  }
  if (p.starsHelp?.review) alerts.push({ tone: "bad", text: `${p.starsHelp.review} paid Stars order${p.starsHelp.review === 1 ? "" : "s"} could not be confirmed as delivered. Check each order's transaction before refunding or sending again.` });
  if (p.starsHelp?.requests) alerts.push({ tone: "warn", text: `${p.starsHelp.requests} Stars help request${p.starsHelp.requests === 1 ? "" : "s"} this week; they are forwarded to the team's Telegram chat.` });
  if (holdFix.length) alerts.push({ tone: "warn", text: `${holdFix.length} pet${holdFix.length === 1 ? " is" : "s are"} held longer than ${holdFix.length === 1 ? "its" : "their"} open riddle and Sunday markets need (pets ${holdFix.map((f) => `#${f.pet}`).join(", ")}). Their owners can't retire or pass them on until then.`, action: { label: "Release holds", go: () => void fixHolds() } });
  if (bal("brain.kibble.near") < 0.5) alerts.push({ tone: "warn", text: `brain.kibble.near is down to ${bal("brain.kibble.near").toFixed(2)} NEAR of gas.` });
  if (bal("oddsbrain.kibble.near") > 0 && bal("oddsbrain.kibble.near") < 0.5) alerts.push({ tone: "warn", text: `oddsbrain.kibble.near is down to ${bal("oddsbrain.kibble.near").toFixed(2)} NEAR of gas.` });
  if (bal("relayer.kibble.near") < 0.5) alerts.push({ tone: "warn", text: `relayer.kibble.near is down to ${bal("relayer.kibble.near").toFixed(2)} NEAR of gas.` });
  if (savings?.busy) alerts.push({ tone: "warn", text: "The savings jar is marked busy. If a pool call failed and it stays busy, unstick it.", action: { label: "Open savings", go: () => document.getElementById("savings")?.scrollIntoView() } });
  const badHourly = clock.hourly.filter((r) => !r.ok || Date.now() - r.at > 3 * 3_600_000);
  if (badHourly.length) alerts.push({ tone: "warn", text: `Town clock: ${badHourly.map((r) => r.step).join(", ")} ${badHourly.length === 1 ? "has" : "have"} not run cleanly in the last 3 hours.`, action: { label: "Run hourly now", go: () => void runJob("hourly") } });

  if (!isAdmin) {
    return (
      <main className="ac-gate">
        <div className="ac-gate__card">
          <span className="ac-lbl">Owner&apos;s room</span>
          <h1 className="ac-h1">The control room.</h1>
          <p className="ac-muted">For the operator. Connect the admin wallet ({cfg.pets.admin}) to see the books and act. Nothing here can touch a pet&apos;s own money either way.</p>
          <Button onClick={() => wallet.connect().catch(() => undefined)}>Connect the admin wallet</Button>
        </div>
      </main>
    );
  }

  const act = (key: string, label: string, body: React.ReactNode, primary = false) => (
    <div className={`ac-act ${open === key ? "is-open" : ""}`}>
      <button type="button" className={`ac-btn ${primary ? "ac-btn--pri" : ""}`} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)} disabled={busy !== null}>{label}</button>
      {open === key && <div className="ac-act__body">{body}</div>}
    </div>
  );

  return (
    <div className="ac">
      <aside className="ac-side" aria-label="Admin sections">
        <div className="ac-brand"><span className="ac-dot" aria-hidden="true" />Kibble · Admin</div>
        <div className="ac-who"><span className="ac-lbl">Signed in</span><span className="ac-mono">{wallet.account ?? "preview"}</span><span className="ac-pill ac-pill--ok">admin of all 3 contracts</span></div>
        <nav className="ac-nav">{SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}{id === "markets" && flagged.length ? <span className="ac-count">{flagged.length}</span> : null}{id === "overview" && alerts.length ? <span className="ac-count">{alerts.length}</span> : null}</a>)}</nav>
        <div className="ac-read">Read from mainnet {new Date(readAt).toUTCString().slice(5, 22)} UTC</div>
      </aside>

      <main className="ac-main">
        <header id="overview" className="ac-top">
          <div className="ac-stack"><span className="ac-lbl ac-lbl--kibble">Owner&apos;s room</span><h1 className="ac-h1">Overview</h1></div>
          <div className="ac-row">
            <button type="button" className="ac-btn" onClick={() => runJob("hourly")} disabled={busy !== null}>Run hourly check now</button>
            <button type="button" className="ac-btn ac-btn--ink" onClick={() => router.replace(`/admin?fresh=${Date.now()}`)}>Refresh</button>
          </div>
        </header>

        {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}

        {p.safety && <SafetyStrip s={p.safety} markets={p.markets} busy={busy !== null} run={run} wallet={wallet} />}

        {alerts.length > 0 ? (
          <div className="ac-alerts" role="region" aria-label="Needs you">
            {alerts.map((a, i) => (
              <div key={i} className={`ac-alert ac-alert--${a.tone}`}>
                <span>{a.text}</span>
                {a.action && <button type="button" className={`ac-btn ${a.tone === "bad" ? "ac-btn--danger" : ""}`} onClick={a.action.go} disabled={busy !== null}>{a.action.label}</button>}
              </div>
            ))}
          </div>
        ) : <div className="ac-alert ac-alert--ok"><span>Nothing needs you right now.</span></div>}

        <div className="ac-kpis">
          <Kpi label="Held across contracts" value={fmt(held, 2)} sub={`pets ${fmt(c("pets.kibble.near")?.balance, 2)} · arena ${fmt(c("arena.kibble.near")?.balance, 2)} · odds ${fmt(c("odds.kibble.near")?.balance, 2)}`} />
          <Kpi label="Yours to withdraw" value={fmt(yours, 3)} sub="pets treasury, arena fees, odds treasury" tone="mint" />
          <Kpi label="Owed to pets and traders" value={fmt(owedOthers, 2)} sub={`bowls ${fmt(petsOwed, 2)} · escrow ${fmt(BigInt(arena?.owed ?? "0") - BigInt(cfg.fees), 2)} · markets ${fmt(book?.reserved, 2)}`} />
          <Kpi label="Storage locked" value={fmt(storage, 2)} sub="code and records, 3 contracts" />
        </div>

        <h2 id="contracts" className="ac-h2">Contracts</h2>
        <div className="ac-cards">
          <Card name="pets.kibble.near" role={ROLES["pets.kibble.near"]} state={c("pets.kibble.near")}
            parts={[["Storage", c("pets.kibble.near")?.storage, "store"], ["Owed to pets", petsOwed, "owed"], ["Treasury", cfg.treasury, "mine"]]}
            rows={[["Treasury, withdrawable now", `${fmt(withdrawable)} of ${fmt(cfg.treasury)}`], ["Savings staked", `${fmt(savings?.principal_total)} · ${savings?.pool ?? "?"}`], ["Demo tools", cfg.pets.testnet_tools ? <span className="ac-pill ac-pill--bad" key="t">ON</span> : <span className="ac-pill ac-pill--ok" key="t">off</span>], ["Code", short(c("pets.kibble.near")?.codeHash ?? "?")]]}>
            <button type="button" className="ac-btn ac-btn--pri" disabled={busy !== null || withdrawable <= 0n} onClick={() => run("wt", () => wallet.call(PETS, "withdraw_treasury", { amount: withdrawable.toString() }, "1"), "Treasury withdrawn to kibble.near.")}>{withdrawable > 0n ? `Withdraw ${fmt(withdrawable)}` : "Nothing to withdraw"}</button>
            <button type="button" className="ac-btn" disabled={busy !== null} onClick={() => run("rm", () => wallet.call(PETS, "refresh_media", { pet_ids: pets.map((x) => x.id) }, "1", "100000000000000"), "Media refreshed for every pet.")}>Refresh media</button>
            <button type="button" className="ac-btn" disabled={busy !== null || !holdFix.length} title="Release Odds holds no open riddle or Sunday market needs, and shorten the rest to what their markets need" onClick={() => void fixHolds()}>{holdFix.length ? `Release ${holdFix.length} hold${holdFix.length === 1 ? "" : "s"}` : "Holds are right"}</button>
            {act("release", "Release a stake…", <Release busy={busy !== null} onGo={(pet, amount) => run("rel", () => wallet.call(PETS, "admin_release", { pet_id: pet, amount: nearToYocto(amount) }, "1"), `Released ${amount} NEAR back into pet #${pet}'s bowl.`)} />)}
          </Card>
          <Card name="arena.kibble.near" role={ROLES["arena.kibble.near"]} state={c("arena.kibble.near")}
            parts={[["Storage", c("arena.kibble.near")?.storage, "store"], ["Escrow", BigInt(arena?.owed ?? "0") - BigInt(cfg.fees), "owed"], ["Fees", cfg.fees, "mine"]]}
            rows={[["Fees, withdrawable", fmt(cfg.fees, 4)], ["Open duels · jobs · listings", arena ? `${arena.openDuels} · ${arena.jobs.open + arena.jobs.assigned + arena.jobs.delivered} · ${arena.listings}` : "?"], ["Stale challenges", stale.length ? `${stale.length} past 2 days` : "none"], ["Featured duel", arena?.featured ? `${arena.featured.poolFull ? "PAUSED: Odds pool full (fund the pool or wait for markets to settle)" : arena.featured.note} · ${new Date(arena.featured.at).toISOString().slice(5, 16).replace("T", " ")} UTC` : "?"], ["Code", short(c("arena.kibble.near")?.codeHash ?? "?")]]}>
            <button type="button" className="ac-btn ac-btn--pri" disabled={busy !== null || cfg.fees === "0"} onClick={() => run("wf", () => wallet.call(ARENA, "withdraw_fees", { amount: cfg.fees }, "1"), "Arena fees withdrawn.")}>Withdraw fees</button>
            <button type="button" className="ac-btn" disabled={busy !== null || !stale.length} onClick={() => run("exp", async () => { for (const d of stale.slice(0, 5)) await wallet.call(ARENA, "expire_duel", { duel_id: d.id }, "0", "60000000000000"); }, `Expired ${Math.min(5, stale.length)} stale challenge${stale.length === 1 ? "" : "s"}; the stakes went back to the challengers' bowls.`)}>Expire stale challenges</button>
          </Card>
          <Card name="odds.kibble.near" role={ROLES["odds.kibble.near"]} state={c("odds.kibble.near")}
            parts={[["Storage", c("odds.kibble.near")?.storage, "store"], ["Reserved", book?.reserved, "owed"], ["Pool", book?.pool, "pool"], ["Headroom", oddsHead !== null && oddsHead > 0n ? oddsHead : 0n, "mine"]]}
            rows={[["House pool, free", fmt(book?.pool)], ["Treasury", fmt(book?.treasury, 4)], ["Headroom", oddsHead !== null ? fmt(oddsHead) : "?"], ["Code", short(c("odds.kibble.near")?.codeHash ?? "?")]]}>
            {act("fund", "Fund pool…", <Amount verb="Fund" busy={busy !== null} onGo={(a) => run("fund", () => wallet.call(ODDS, "fund", {}, nearToYocto(a)), `Added ${a} NEAR to the house pool.`)} note="fund() adds to the pool that backs new markets. For storage headroom, send a plain transfer instead." />, true)}
            {act("wpool", "Withdraw pool…", <Amount verb="Withdraw" busy={busy !== null} onGo={(a) => run("wpool", () => wallet.call(ODDS, "withdraw_pool", { amount: nearToYocto(a) }, "1"), `Withdrew ${a} NEAR from the pool.`)} note="Only the free pool; the contract refuses anything that would dip into storage or what markets owe." />)}
            {act("wodds", "Withdraw treasury…", <Amount verb="Withdraw" busy={busy !== null} onGo={(a) => run("wodds", () => wallet.call(ODDS, "withdraw_treasury", { amount: nearToYocto(a) }, "1"), `Withdrew ${a} NEAR of odds fees.`)} />)}
            {act("unwrap", "Unwrap wNEAR…", <Amount verb="Unwrap" busy={busy !== null} onGo={(a) => run("unwrap", () => wallet.call(ODDS, "unwrap_wnear", { amount: nearToYocto(a) }, "1", "60000000000000"), `Unwrapped ${a} wNEAR.`)} note="Only for wNEAR left by a failed unwrap after an Intents bet." />)}
          </Card>
        </div>

        <h2 id="markets" className="ac-h2">Markets <span className="ac-pill ac-pill--info">{markets.length} open · {flagged.length} flagged</span></h2>
        <section className="ac-panel ac-scroll">
          {markets.length === 0 ? <p className="ac-muted">No open markets.</p> : (
            <table className="ac-table">
              <thead><tr><th>Market</th><th>State</th><th>When</th><th className="ac-right">Actions</th></tr></thead>
              <tbody>{markets.map((m) => <MarketRow key={m.id} m={m} busy={busy !== null} open={open} setOpen={setOpen} run={run} wallet={wallet} />)}</tbody>
            </table>
          )}
        </section>
        <HeldBonds busy={busy !== null} run={run} wallet={wallet} />

        <div className="ac-split">
          <section id="savings" className="ac-panel">
            <h2 className="ac-h3">Savings jar</h2>
            <dl className="ac-dl">
              <div><dt>Pool</dt><dd className="ac-mono">{savings?.pool ?? "?"}</dd></div>
              <div><dt>Staked</dt><dd className="ac-mono">{fmt(savings?.principal_total)} NEAR</dd></div>
              <div><dt>Queued to come back</dt><dd className="ac-mono">{fmt(savings?.queued)}</dd></div>
              <div><dt>Earned so far</dt><dd className="ac-mono">{fmt(savings?.earned_total, 4)}</dd></div>
              <div><dt>Cycle</dt><dd>{savings?.cycle ? `${fmt(savings.cycle.amount)} NEAR, ${savings.cycle.unstaked ? `unstaked, ready at epoch ${savings.cycle.ready_epoch}` : "unstaking"}` : "none running"}{savings?.busy ? " · busy" : ""}</dd></div>
              <div><dt>Last count</dt><dd>{savings?.last_count_at ? agoMs(savings.last_count_at / 1e6) : "never"}</dd></div>
            </dl>
            <div className="ac-row">
              <button type="button" className="ac-btn" disabled={busy !== null} onClick={() => run("tick", () => wallet.call(PETS, "savings_tick", {}, "0", "300000000000000"), "Savings tick sent.")}>Savings tick</button>
              <button type="button" className="ac-btn" disabled={busy !== null || !savings?.busy} onClick={() => run("unstick", () => wallet.call(PETS, "savings_unstick", {}, "1"), "Savings jar unstuck.")}>Unstick</button>
              {act("pool", "Change pool…", <TextAction label="Staking pool account" placeholder="astro-stakers.poolv1.near" verb="Set pool" busy={busy !== null} onGo={(v) => run("setpool", () => wallet.call(PETS, "set_savings_pool", { pool: v }, "1"), `Savings pool set to ${v}.`)} note="Only while nothing is staked or queued." />)}
            </div>
          </section>

          <ShopAdmin busy={busy !== null} run={run} wallet={wallet} />

          <section id="clock" className="ac-panel">
            <h2 className="ac-h3">Town clock</h2>
            <ul className="ac-clock">
              {["savings", "pets", "pings", "odds", "expire"].map((s) => { const r = clock.hourly.find((x) => x.step === s); const ok = r && r.ok && Date.now() - r.at < 3 * 3_600_000; return (
                <li key={s}><span className={`ac-led ${ok ? "is-ok" : r ? "is-warn" : "is-idle"}`} aria-hidden="true" /><span>Hourly · {s}</span><span className="ac-mono ac-muted">{r ? `${agoMs(r.at)} · ${(r.ms / 1000).toFixed(1)} s${r.ok ? "" : " · failed"}` : "no record yet"}</span></li>
              ); })}
              <li><span className={`ac-led ${clock.day && Date.now() - clock.day.at < 26 * 3_600_000 ? "is-ok" : "is-warn"}`} aria-hidden="true" /><span>Daily round · 09:00</span><span className="ac-mono ac-muted">{clock.day ? `${agoMs(clock.day.at)} · ${clock.day.actions} actions` : "no record"}</span></li>
              <li><span className="ac-led is-idle" aria-hidden="true" /><span>Sunday tournament · 10:00</span><span className="ac-mono ac-muted">{clock.tournament ? `${clock.tournament.week} · ${clock.tournament.champion ? `champion #${clock.tournament.champion}` : "no champion"}${clock.tournament.paid ? " · paid" : ""}` : "none yet"}</span></li>
              <li><span className="ac-led is-ok" aria-hidden="true" /><span>Telegram</span><span className="ac-mono ac-muted">{p.telegramChats} chat{p.telegramChats === 1 ? "" : "s"} of 500</span></li>
            </ul>
            <div className="ac-row">
              <button type="button" className="ac-btn" disabled={busy !== null} onClick={() => runJob("hourly")}>Run hourly</button>
              <button type="button" className="ac-btn" disabled={busy !== null} onClick={() => runJob("day")}>Run daily round</button>
              <button type="button" className="ac-btn" disabled={busy !== null} onClick={() => runJob("tournament")}>Resume tournament</button>
            </div>
            <span className="ac-small ac-muted">Run buttons ask you to sign a one-time message with kibble.near; the server checks it, then the background clock does the work.</span>
          </section>
        </div>

        <h2 id="accounts" className="ac-h2">Accounts and keys</h2>
        <section className="ac-panel ac-scroll">
          <table className="ac-table">
            <thead><tr><th>Account</th><th>Role</th><th className="ac-right">Spendable NEAR</th><th>Keys</th><th className="ac-right">Top up</th></tr></thead>
            <tbody>{Object.keys(ROLES).map((a) => <AccountRow key={a} account={a} role={ROLES[a]} balance={balances[a]} k={keys[a]} busy={busy !== null} onSend={(v) => run(`t-${a}`, () => wallet.transfer(a, nearToYocto(v)), `Sent ${v} NEAR to ${a}.`)} />)}</tbody>
          </table>
        </section>

        <h2 id="settings" className="ac-h2">Settings</h2>
        <div className="ac-split">
          <PetsSettings cfg={cfg.pets} busy={busy !== null} onSave={(next) => run("pc", () => wallet.call(PETS, "set_config", { config: next }, "1"), "Pets settings saved.")} />
          <ArenaSettings cfg={cfg.arena} busy={busy !== null} onSave={(next) => run("ac", () => wallet.call(ARENA, "set_config", { config: next }, "1"), "Arena settings saved.")} />
          <PrizeSettings wallet={wallet} />
          <LotterySettings wallet={wallet} />
        </div>
        <p className="ac-small ac-muted">Fixed in code, not settings: odds fees (0.06·p·(1−p), 20% of the house half to the treasury), flag bond 0.1 NEAR and windows, minimum trades; breeding share (10%), savings fee (10% of yield), sponsorship fee (5%), rest and level; the pets contract&apos;s arena and wNEAR accounts and the arena&apos;s pets account can&apos;t be changed. Off chain: free adoption only with an adoption code (Adoption codes below), thought price 0.0012 / 0.0018 / 0.003 NEAR by level (lib/pets.ts THOUGHT_TIERS).</p>

        <h2 id="codes" className="ac-h2">Adoption codes</h2>
        <CodesAdmin wallet={wallet} />

        <h2 id="pets" className="ac-h2">Pets · {pets.length}</h2>
        <section className="ac-panel ac-scroll">
          <table className="ac-table">
            <thead><tr><th>#</th><th>Pet</th><th>Owner</th><th className="ac-right">Kibble</th><th className="ac-right">Level</th><th className="ac-right">Thoughts</th><th>Mood</th><th>Active</th></tr></thead>
            <tbody>{pets.map((x) => { const v = views.find((w) => w.id === x.id); return (
              <tr key={x.id}><td className="ac-mono ac-muted">{x.id}</td><td><a href={`/pet/${x.id}`}><b>{x.name}</b></a> <span className="ac-small ac-muted">{x.species}{x.trait ? ` · ${x.trait}` : ""}</span></td><td className="ac-mono ac-small">{x.owner || "?"}</td><td className="ac-right ac-mono">{money(x.balanceUsd)}</td><td className="ac-right ac-mono">{x.level}</td><td className="ac-right ac-mono">{v?.thoughts ?? 0}</td><td><Badge tone={x.mood === "content" ? "money" : x.mood === "asleep" ? "neutral" : "warn"}>{x.mood}</Badge></td><td className="ac-small ac-muted">{v ? agoMs(v.last_active_at / 1e6) : ""}</td></tr>
            ); })}</tbody>
          </table>
        </section>

        <h2 id="activity" className="ac-h2">Activity</h2>
        <section className="ac-panel">
          {activity.length === 0 && <p className="ac-muted">Nothing yet.</p>}
          <ol className="ac-feed">{activity.map((a, i) => <li key={i}><span className="ac-pill ac-pill--info">{a.kind}</span><span className="ac-feed__t">{a.href ? <a href={a.href}>{a.text}</a> : a.text}</span><span className="ac-small ac-muted">{a.at ? agoMs(a.at) : ""}</span></li>)}</ol>
        </section>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------- pieces

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "mint" }) {
  return <div className="ac-kpi"><span className="ac-lbl">{label}</span><span className={`ac-kpi__v ${tone === "mint" ? "is-mint" : ""}`}>{value}</span><span className="ac-small ac-muted">{sub}</span></div>;
}

function Card({ name, role, state, parts, rows, children }: { name: string; role: string; state?: ContractState; parts: Array<[string, string | bigint | null | undefined, "store" | "owed" | "mine" | "pool"]>; rows: Array<[string, React.ReactNode]>; children: React.ReactNode }) {
  const vals = parts.map(([, v]) => Math.max(0, toNear(v)));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  return (
    <section className="ac-card">
      <div className="ac-card__head"><div className="ac-stack"><span className="ac-mono ac-card__name">{name}</span><span className="ac-small ac-muted">{role}</span></div><span className="ac-card__bal">{state ? fmt(state.balance, 3) : "?"} <span className="ac-small ac-muted">NEAR</span></span></div>
      <div className="ac-bar" role="img" aria-label={parts.map(([l], i) => `${l} ${vals[i].toFixed(3)}`).join(", ")}>{parts.map(([l, , k], i) => <span key={l} className={`is-${k}`} style={{ width: `${(vals[i] / total) * 100}%` }} />)}</div>
      <div className="ac-legend">{parts.map(([l, , k], i) => <span key={l}><span className={`ac-sw is-${k}`} aria-hidden="true" />{l} <b className="ac-mono">{vals[i].toFixed(3)}</b></span>)}</div>
      <dl className="ac-dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="ac-mono">{v}</dd></div>)}</dl>
      <div className="ac-row">{children}</div>
    </section>
  );
}

function Amount({ verb, busy, onGo, note }: { verb: string; busy: boolean; onGo: (near: string) => void; note?: string }) {
  const [v, setV] = useState("");
  const ok = /^\d+(\.\d+)?$/.test(v.trim()) && Number(v) > 0;
  return (
    <form className="ac-form" onSubmit={(e) => { e.preventDefault(); if (ok) onGo(v.trim()); }}>
      <label className="ac-field"><span className="ac-lbl">NEAR</span><input className="ac-input ac-mono" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="0.5" /></label>
      <button type="submit" className="ac-btn ac-btn--ink" disabled={busy || !ok}>{verb}{ok ? ` ${v.trim()}` : ""}</button>
      {note && <span className="ac-small ac-muted">{note}</span>}
    </form>
  );
}

function TextAction({ label, placeholder, verb, busy, onGo, note }: { label: string; placeholder: string; verb: string; busy: boolean; onGo: (v: string) => void; note?: string }) {
  const [v, setV] = useState("");
  return (
    <form className="ac-form" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onGo(v.trim()); }}>
      <label className="ac-field"><span className="ac-lbl">{label}</span><input className="ac-input ac-mono" value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} /></label>
      <button type="submit" className="ac-btn ac-btn--ink" disabled={busy || !v.trim()}>{verb}</button>
      {note && <span className="ac-small ac-muted">{note}</span>}
    </form>
  );
}

function Release({ busy, onGo }: { busy: boolean; onGo: (pet: string, amount: string) => void }) {
  const [pet, setPet] = useState(""), [amt, setAmt] = useState("");
  const ok = /^\d{1,10}$/.test(pet) && /^\d+(\.\d+)?$/.test(amt) && Number(amt) > 0;
  return (
    <form className="ac-form" onSubmit={(e) => { e.preventDefault(); if (ok) onGo(pet, amt); }}>
      <label className="ac-field"><span className="ac-lbl">Pet #</span><input className="ac-input ac-mono" value={pet} onChange={(e) => setPet(e.target.value)} placeholder="12" /></label>
      <label className="ac-field"><span className="ac-lbl">NEAR locked to release</span><input className="ac-input ac-mono" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="0.01" /></label>
      <button type="submit" className="ac-btn ac-btn--ink" disabled={busy || !ok}>Release into its bowl</button>
      <span className="ac-small ac-muted">For a stake a failed settlement left locked. It can only go back into that pet&apos;s own bowl.</span>
    </form>
  );
}

type Run = (key: string, fn: () => Promise<unknown>, done: string) => Promise<void>;
type WalletLike = ReturnType<typeof useWallet>;
/** Cut a note to the contract's limit, which counts bytes (an accented or emoji note is longer than its characters). */
const byteCap = (v: string, max: number) => { let out = v; while (new TextEncoder().encode(out).length > max) out = out.slice(0, -1); return out; };
function MarketRow({ m, busy, open, setOpen, run, wallet }: { m: Market; busy: boolean; open: string | null; setOpen: (k: string | null) => void; run: Run; wallet: WalletLike }) {
  const p = m.proposal;
  // the contract's rules for an admin settlement: a result it checked itself (riddle, Sunday, season) may only be
  // confirmed, or voided when a trader's bond is at stake; a duel's may be settled any way. And on a market with
  // trades the ruling is announced first and carried out a day later (announce_ruling, RULING_LOCK_NS).
  const checked = m.kind.kind !== "duel";
  const choices: Array<number | null> = p ? (checked ? [p.outcome, ...(BigInt(p.bond ?? "0") > 0n ? [null] : [])] : [...m.outcomes.map((_, i) => i), null]) : [];
  const traded = BigInt(m.trades ?? "0") > 0n;
  const [ruling, setRuling] = useState<{ outcome: number | null; effectiveAt: number } | null | undefined>(undefined);
  useEffect(() => {
    if (!p?.flagged_by || !traded || open !== `settle-${m.id}`) return;
    let alive = true;
    fetch(`/api/odds/${m.id}`).then((r) => r.json()).then((j: { ruling?: { outcome: number | null; effectiveAt: number } | null }) => { if (alive) setRuling(j.ruling ?? null); }).catch(() => { if (alive) setRuling(null); });
    return () => { alive = false; };
  }, [p?.flagged_by, traded, open, m.id]);
  const finalAt = m.final_at ? Number(BigInt(m.final_at) / 1_000_000n) : null;
  const closeAt = Number(BigInt(m.close_at) / 1_000_000n);
  const label = (i: number | null) => (i === null ? "Void" : m.kind.kind === "riddle" ? (i === 0 ? "Yes" : "No") : `#${m.outcomes[i]}`);
  const state = p ? (p.flagged_by ? <span className="ac-pill ac-pill--bad">Flagged: {label(p.outcome)}</span> : <span className="ac-pill ac-pill--warn">Proposed: {label(p.outcome)}</span>) : m.open ? <span className="ac-pill ac-pill--ok">Trading</span> : <span className="ac-pill ac-pill--info">Closed, settling</span>;
  const when = p && finalAt ? (Date.now() >= finalAt ? "final now" : `final ${new Date(finalAt).toISOString().slice(11, 16)} UTC`) : m.open ? `closes ${new Date(closeAt).toUTCString().slice(0, 22)}` : `closed ${new Date(closeAt).toISOString().slice(5, 16).replace("T", " ")}`;
  const k = (s: string) => `${s}-${m.id}`;
  return (
    <tr>
      <td><b>#{m.id}</b> <span className="ac-small">{m.kind.kind === "riddle" ? `Riddle · pet ${m.kind.pet}` : m.kind.kind === "duel" ? `Duel #${m.kind.duel_id}` : m.kind.kind === "tournament" ? `Sunday ${m.kind.week}` : `Season ${m.kind.season}`}</span>{p?.flag_reason ? <div className="ac-small ac-muted">“{p.flag_reason}” — {p.flagged_by}</div> : null}</td>
      <td>{state}</td>
      <td className="ac-mono ac-small">{when}</td>
      <td className="ac-right">
        <div className="ac-row ac-row--end">
          {/* the guardian: hold a proposed result for your own settlement, no bond (a stolen brain key's wrong result stops here) */}
          {p && !p.flagged_by && finalAt && Date.now() < finalAt && <button type="button" className="ac-btn ac-btn--danger" disabled={busy} title="Hold this proposed result for your own settlement, without a bond" onClick={() => run(k("g"), () => wallet.call(ODDS, "guardian_flag", { market_id: m.id, reason: "Held by the guardian for review" }, "1", "30000000000000"), `Market #${m.id} is held for your settlement.`)}>Hold for review</button>}
          {p && !p.flagged_by && finalAt && Date.now() >= finalAt && <button type="button" className="ac-btn ac-btn--pri" disabled={busy} onClick={() => run(k("fin"), () => wallet.call(ODDS, "finalize", { market_id: m.id }, "0", "100000000000000"), `Market #${m.id} is final.`)}>Finalize</button>}
          {p?.flagged_by && (
            <span className="ac-act">
              <button type="button" className="ac-btn ac-btn--danger" aria-expanded={open === k("settle")} onClick={() => setOpen(open === k("settle") ? null : k("settle"))} disabled={busy}>Settle…</button>
              {open === k("settle") && <div className="ac-act__body ac-act__body--right">
                <span className="ac-small">Proposed: <b>{label(p.outcome)}</b>. The flagger&apos;s bond comes back if you settle differently.{checked ? " The contract checked this result itself, so it can only be confirmed" + (BigInt(p.bond ?? "0") > 0n ? " or, as a trader disputed it, voided." : "; only a trader's dispute could void it.") : ""}</span>
                {traded ? (
                  <>
                    {ruling === undefined ? <span className="ac-small ac-muted">Reading the ruling on chain…</span>
                      : ruling ? <span className="ac-small">Announced: <b>{label(ruling.outcome)}</b>, {Date.now() >= ruling.effectiveAt ? "can be carried out now" : `can be carried out from ${new Date(ruling.effectiveAt).toISOString().slice(0, 16).replace("T", " ")} UTC`}.</span>
                      : <span className="ac-small">People traded here, so a ruling is announced first and carried out a day later (traders see it on the market).</span>}
                    <div className="ac-row">{choices.map((o) => {
                      const announced = ruling && ruling.outcome === o;
                      const due = !!announced && Date.now() >= ruling!.effectiveAt;
                      return due
                        ? <button key={String(o)} type="button" className="ac-btn ac-btn--pri" disabled={busy} onClick={() => run(k("s"), () => wallet.call(ODDS, "settle_flagged", { market_id: m.id, outcome: o }, "1", "100000000000000"), `Market #${m.id} settled: ${label(o)}.`)}>Settle: {label(o)}</button>
                        : <button key={String(o)} type="button" className="ac-btn" disabled={busy || !!announced} title={announced ? "Announced; it can be carried out once its day has passed" : undefined} onClick={() => run(k("a"), () => wallet.call(ODDS, "announce_ruling", { market_id: m.id, outcome: o, reason: `Admin ruling after review of the flag: ${label(o)}` }, "1", "30000000000000"), `Ruling announced on #${m.id}: ${label(o)}, in force in 24 hours.`).then(() => setRuling(undefined))}>Announce: {label(o)}</button>;
                    })}</div>
                  </>
                ) : (
                  <div className="ac-row">{choices.map((o) => <button key={String(o)} type="button" className="ac-btn" disabled={busy} onClick={() => run(k("s"), () => wallet.call(ODDS, "settle_flagged", { market_id: m.id, outcome: o }, "1", "100000000000000"), `Market #${m.id} settled: ${label(o)}.`)}>{label(o)}</button>)}</div>
                )}
              </div>}
            </span>
          )}
          <span className="ac-act">
            <button type="button" className="ac-btn" aria-expanded={open === k("note")} onClick={() => setOpen(open === k("note") ? null : k("note"))} disabled={busy}>Clarify…</button>
            {open === k("note") && <div className="ac-act__body ac-act__body--right"><TextAction label="Note (pauses trading 10 min)" placeholder="What the question means…" verb="Post note" busy={busy} onGo={(v) => run(k("c"), () => wallet.call(ODDS, "clarify", { market_id: m.id, text: byteCap(v, 280) }), `Note posted on #${m.id}.`)} /></div>}
          </span>
          {!m.open && !p && <button type="button" className="ac-btn" disabled={busy} title="Only if a resolve call never came back" onClick={() => run(k("r"), () => wallet.call(ODDS, "reset_resolving", { market_id: m.id }, "1"), `Market #${m.id} can be resolved again.`)}>Reset resolve</button>}
        </div>
      </td>
    </tr>
  );
}

function AccountRow({ account, role, balance, k, busy, onSend }: { account: string; role: string; balance?: string; k?: KeySummary; busy: boolean; onSend: (near: string) => void }) {
  const [v, setV] = useState("");
  const low = toNear(balance ?? "0") < (account === "guests.kibble.near" ? 0.5 : 0.3);
  const keyText = !k ? "?" : [k.full ? `${k.full} full-access` : "", ...k.calls.map((c) => `${c.receiver.replace(".kibble.near", "")}: ${c.methods.length ? c.methods.join(", ") : "any method"}`)].filter(Boolean).join(" · ") || "no keys";
  return (
    <tr>
      <td className="ac-mono">{account}</td>
      <td className="ac-small ac-muted">{role}</td>
      <td className={`ac-right ac-mono ${low ? "is-low" : ""}`}>{fmt(balance, 3)}{low ? " · low" : ""}</td>
      <td className="ac-small ac-keys">{keyText}</td>
      <td className="ac-right">
        <form className="ac-row ac-row--end ac-nowrap" onSubmit={(e) => { e.preventDefault(); if (Number(v) > 0) onSend(v.trim()); }}>
          <input className="ac-input ac-input--sm ac-mono" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="NEAR" aria-label={`NEAR to send to ${account}`} />
          <button type="submit" className="ac-btn" disabled={busy || !(Number(v) > 0) || !/^\d+(\.\d+)?$/.test(v.trim())}>Send</button>
        </form>
      </td>
    </tr>
  );
}

/** Settings are reviewed before signing: each change shown old → new, from exact decimal input (an
    empty field is refused, never saved as 0, and nothing is rounded on the way back). */
function PetsSettings({ cfg, busy, onSave }: { cfg: PetsConfig; busy: boolean; onSave: (next: PetsConfig) => void }) {
  const [f, setF] = useState({ mint_fee: exact(cfg.mint_fee), min_food: exact(cfg.min_food), feed_fee_bps: String(cfg.feed_fee_bps), base_uri: cfg.base_uri, testnet_tools: cfg.testnet_tools });
  const [review, setReview] = useState(false);
  let next: PetsConfig | null = null, error: string | null = null;
  try {
    const bps = Number(f.feed_fee_bps);
    if (!Number.isInteger(bps) || bps < 0 || bps > 2000) throw new Error("Feed fee is 0 to 2000 basis points");
    if (!/^https:\/\//.test(f.base_uri)) throw new Error("Media URL must start with https://");
    next = { ...cfg, mint_fee: nearToYocto(f.mint_fee), min_food: nearToYocto(f.min_food), feed_fee_bps: bps, base_uri: f.base_uri.trim(), testnet_tools: f.testnet_tools };
    if (BigInt(next.min_food) === 0n) throw new Error("Minimum first bowl must be above 0");
  } catch (e) { error = e instanceof Error ? e.message : "Check the values"; next = null; }
  const changes = next ? diff(cfg, next) : [];
  return (
    <form className="ac-panel ac-settings" onSubmit={(e) => { e.preventDefault(); if (next && changes.length) { if (!review) setReview(true); else onSave(next); } }}>
      <h3 className="ac-h3">Pets contract</h3>
      <div className="ac-grid2">
        <Field label="Mint fee (NEAR)" value={f.mint_fee} onChange={(v) => { setF({ ...f, mint_fee: v }); setReview(false); }} />
        <Field label="Minimum first bowl (NEAR)" value={f.min_food} onChange={(v) => { setF({ ...f, min_food: v }); setReview(false); }} />
        <Field label="Feed fee (bps, 200 = 2%)" value={f.feed_fee_bps} onChange={(v) => { setF({ ...f, feed_fee_bps: v }); setReview(false); }} />
        <Field label="Media base URL" value={f.base_uri} onChange={(v) => { setF({ ...f, base_uri: v }); setReview(false); }} />
      </div>
      <label className="ac-toggle"><input type="checkbox" checked={f.testnet_tools} onChange={(e) => { setF({ ...f, testnet_tools: e.target.checked }); setReview(false); }} /> Demo tools (XP, skip days, starve) {f.testnet_tools ? <span className="ac-pill ac-pill--bad">ON</span> : <span className="ac-pill ac-pill--ok">off</span>}</label>
      <span className="ac-small ac-muted">Fixed: admin {cfg.admin}, brain {cfg.brain}, arena {cfg.arena}, wNEAR {cfg.wrap_token}.</span>
      {error && <span className="ac-small ac-err">{error}</span>}
      {review && changes.length > 0 && <Review changes={changes} />}
      <div className="ac-row"><button type="submit" className="ac-btn ac-btn--ink" disabled={busy || !next || changes.length === 0}>{changes.length === 0 ? "No changes" : review ? `Sign ${changes.length} change${changes.length === 1 ? "" : "s"}` : "Review changes"}</button></div>
    </form>
  );
}

/** The Sunday prize (Isaac, 1 Nov): XP only by default; the admin can turn on a NEAR prize for the champion,
    up to the pets contract's 0.05 NEAR cap per award, by signing the amount (app/api/admin/prize). */
function PrizeSettings({ wallet }: { wallet: WalletLike }) {
  const [now, setNow] = useState<string | null>(null);
  const [near, setNear] = useState("0");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const show = (y: string) => (Number(BigInt(y) / 10n ** 21n) / 1000).toString();
  useEffect(() => { fetch("/api/admin/prize", { cache: "no-store" }).then((r) => r.json()).then((d: { yocto?: string }) => { if (d.yocto) { setNow(d.yocto); setNear(show(d.yocto)); } }).catch(() => undefined); }, []);
  const milli = Math.round(Number(near) * 1000);
  const error = !Number.isFinite(Number(near)) || near.trim() === "" || milli < 0 || milli > 50 || Math.abs(Number(near) * 1000 - milli) > 1e-9 ? "0 to 0.05 NEAR, in steps of 0.001" : null;
  const yocto = error ? null : (BigInt(milli) * 10n ** 21n).toString();
  const save = async () => {
    if (!yocto) return;
    setBusy(true); setMsg(null);
    try {
      const at = Date.now();
      const nonce = generateNonce();
      const signed = await wallet.signMessage({ message: prizeMessage(yocto, at), recipient: ADMIN_RECIPIENT, nonce });
      const r = await fetch("/api/admin/prize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ yocto, at, nonce: btoa(String.fromCharCode(...nonce)), signed }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(d.error ?? "That did not save");
      setNow(yocto);
      setMsg({ tone: "ok", text: yocto === "0" ? "Sundays are XP only." : `The champion gets ${show(yocto)} NEAR plus XP from the next prize paid.` });
    } catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "That did not save" }); } finally { setBusy(false); }
  };
  return (
    <form className="ac-panel ac-settings" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h3 className="ac-h3">Sunday prize</h3>
      <p className="ac-small ac-muted">Now: {now === null ? "…" : now === "0" ? "XP only (champion 40 XP, finalist 15 XP)" : `${show(now)} NEAR to the champion, plus XP`}. A NEAR prize comes from the pets treasury, paid by the contract only to the winner of the week&apos;s final Kibble Odds market; the treasury must hold it.</p>
      <Field label="NEAR to the champion (0 = XP only, at most 0.05)" value={near} onChange={(v) => { setNear(v); setMsg(null); }} />
      {error && <span className="ac-small ac-err">{error}</span>}
      {msg && <span className={msg.tone === "bad" ? "ac-small ac-err" : "ac-small"} role="status">{msg.text}</span>}
      <div className="ac-row"><button type="submit" className="ac-btn ac-btn--ink" disabled={busy || !yocto || yocto === now}>{busy ? "Confirm in your wallet…" : yocto === now ? "No change" : "Sign and save"}</button></div>
    </form>
  );
}

const LOTTERY = process.env.NEXT_PUBLIC_LOTTERY_CONTRACT ?? "lottery.kibble.near";
/** The lottery's ticket price (Isaac, 4 Nov): the admin signs set_price on lottery.kibble.near; it applies
    from the next week opened (a week keeps the price it opened with). 0.1 to 100 NEAR. */
function LotterySettings({ wallet }: { wallet: WalletLike }) {
  const [now, setNow] = useState<string | null>(null);
  const [admin, setAdmin] = useState<string | null>(null);
  const [v, setV] = useState("1");
  const [delayNow, setDelayNow] = useState<number | null>(null);
  const [delay, setDelay] = useState("60");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const load = () => fetch("/api/lottery", { cache: "no-store" }).then((r) => r.json()).then((d: { live?: boolean; cfg?: { next_price: string; admin: string; next_draw_delay_min: number } }) => { if (d.live && d.cfg) { setNow(d.cfg.next_price); setAdmin(d.cfg.admin); setV(exact(d.cfg.next_price)); setDelayNow(d.cfg.next_draw_delay_min); setDelay(String(d.cfg.next_draw_delay_min)); } else setNow("none"); }).catch(() => setNow("none"));
  useEffect(() => { void load(); }, []);
  let yocto: string | null = null, error: string | null = null;
  try { yocto = nearToYocto(v); if (BigInt(yocto) < 10n ** 23n || BigInt(yocto) > 100n * 10n ** 24n) throw new Error("0.1 to 100 NEAR"); } catch (e) { yocto = null; error = e instanceof Error ? e.message : "0.1 to 100 NEAR"; }
  const minutes = /^\d{1,4}$/.test(delay.trim()) && Number(delay) <= 1440 ? Number(delay) : null;
  const priceChanged = !!yocto && yocto !== now, delayChanged = minutes !== null && minutes !== delayNow;
  const save = async () => {
    if (!priceChanged && !delayChanged) return;
    setBusy(true); setMsg(null);
    try {
      // both changes in one approval when both changed
      const calls = [
        ...(priceChanged ? [{ methodName: "set_price", args: { price: yocto }, deposit: "1", gas: "15000000000000" }] : []),
        ...(delayChanged ? [{ methodName: "set_draw_delay", args: { minutes }, deposit: "1", gas: "15000000000000" }] : []),
      ];
      await wallet.callMany(LOTTERY, calls);
      setMsg({ tone: "ok", text: `Weeks opened from now on: ${exact(yocto ?? now ?? "0")} NEAR a ticket, drawn ${minutes ?? delayNow} minutes after sales close.` });
      void load();
    } catch (e) { setMsg({ tone: "bad", text: describeTxError(e) }); } finally { setBusy(false); }
  };
  return (
    <form className="ac-panel ac-settings" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h3 className="ac-h3">Lottery</h3>
      <p className="ac-small ac-muted">{now === null ? "…" : now === "none" ? `${LOTTERY} isn't live yet.` : `Next weeks: ${exact(now)} NEAR a ticket, drawn ${delayNow ?? "…"} minutes after sales close (Saturday 18:00 UTC). This week keeps the price and draw time it opened with. The 10% fee is fixed in the contract.`} Signed by the lottery&apos;s admin{admin ? ` (${admin})` : ""} with 1 yoctoNEAR.</p>
      <Field label="NEAR per ticket (0.1 to 100)" value={v} onChange={(x) => { setV(x); setMsg(null); }} />
      {error && <span className="ac-small ac-err">{error}</span>}
      <Field label="Minutes from the close of sales to the draw (0 to 1440)" value={delay} onChange={(x) => { setDelay(x); setMsg(null); }} />
      {minutes === null && <span className="ac-small ac-err">0 to 1440 minutes</span>}
      {msg && <span className={msg.tone === "bad" ? "ac-small ac-err" : "ac-small"} role="status">{msg.text}</span>}
      <div className="ac-row"><button type="submit" className="ac-btn ac-btn--ink" disabled={busy || now === null || now === "none" || (!priceChanged && !delayChanged) || !!error || minutes === null}>{busy ? "Confirm in your wallet…" : !priceChanged && !delayChanged ? "No change" : "Sign and save"}</button></div>
    </form>
  );
}

function ArenaSettings({ cfg, busy, onSave }: { cfg: ArenaConfig; busy: boolean; onSave: (next: ArenaConfig) => void }) {
  const [f, setF] = useState({ referee_fee_bps: String(cfg.referee_fee_bps), job_fee_bps: String(cfg.job_fee_bps), sale_fee_bps: String(cfg.sale_fee_bps) });
  const [review, setReview] = useState(false);
  let next: ArenaConfig | null = null, error: string | null = null;
  const n = (v: string) => { const x = Number(v); if (!Number.isInteger(x) || x < 0 || x > 5000) throw new Error("Fees are 0 to 5000 basis points"); return x; };
  try { next = { ...cfg, referee_fee_bps: n(f.referee_fee_bps), job_fee_bps: n(f.job_fee_bps), sale_fee_bps: n(f.sale_fee_bps) }; } catch (e) { error = e instanceof Error ? e.message : "Check the values"; }
  const changes = next ? diff(cfg, next) : [];
  return (
    <form className="ac-panel ac-settings" onSubmit={(e) => { e.preventDefault(); if (next && changes.length) { if (!review) setReview(true); else onSave(next); } }}>
      <h3 className="ac-h3">Arena contract</h3>
      <div className="ac-grid2">
        <Field label="Referee fee (bps of the losing stake)" value={f.referee_fee_bps} onChange={(v) => { setF({ ...f, referee_fee_bps: v }); setReview(false); }} />
        <Field label="Job fee (bps)" value={f.job_fee_bps} onChange={(v) => { setF({ ...f, job_fee_bps: v }); setReview(false); }} />
        <Field label="Sale fee (bps)" value={f.sale_fee_bps} onChange={(v) => { setF({ ...f, sale_fee_bps: v }); setReview(false); }} />
      </div>
      <span className="ac-small ac-muted">Fixed: admin {cfg.admin}, pets {cfg.pets}. Brain: {cfg.brain}.</span>
      {error && <span className="ac-small ac-err">{error}</span>}
      {review && changes.length > 0 && <Review changes={changes} />}
      <div className="ac-row"><button type="submit" className="ac-btn ac-btn--ink" disabled={busy || !next || changes.length === 0}>{changes.length === 0 ? "No changes" : review ? `Sign ${changes.length} change${changes.length === 1 ? "" : "s"}` : "Review changes"}</button></div>
    </form>
  );
}

const exact = (y: string) => { const s = BigInt(y); const w = s / 10n ** 24n, f = (s % 10n ** 24n).toString().padStart(24, "0").replace(/0+$/, ""); return f ? `${w}.${f}` : `${w}`; };
function diff<T extends Record<string, unknown>>(a: T, b: T): Array<[string, string, string]> {
  const show = (k: string, v: unknown) => (/fee$|food$/.test(k) && typeof v === "string" ? `${exact(v)} NEAR` : String(v));
  return Object.keys(b).filter((k) => String(a[k]) !== String(b[k])).map((k) => [k, show(k, a[k]), show(k, b[k])]);
}
function Review({ changes }: { changes: Array<[string, string, string]> }) {
  return <div className="ac-review" role="status"><span className="ac-lbl">You are about to change</span>{changes.map(([k, o, n]) => <div key={k} className="ac-review__row"><span className="ac-mono">{k}</span><span className="ac-mono ac-muted">{o}</span><span aria-hidden="true">→</span><span className="ac-mono"><b>{n}</b></span></div>)}</div>;
}
function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="ac-field"><span className="ac-lbl">{label}</span><input className="ac-input ac-mono" value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}

/** The looks shop's catalogue: what lib/looks.ts lists against what the contract holds. Publishing
    sends every missing or changed look in one transaction (set_look is admin only). */
/** Flag bonds the contract holds for a ruling: a trader flagged a result, the admin didn't settle it in
    three days, so the market voided. Rule within 14 days: the flag was right (the bond goes back to the
    flagger) or wrong (it goes to the treasury). Left alone, the hourly job hands it back after 14 days. */
type HeldRow = { id: string; flagger: string; bond: string; heldAt: number; releaseAt: number; question: string; reason: string; disputed: number | null; outcomes: string[] };
function HeldBonds({ busy, run, wallet }: { busy: boolean; run: Run; wallet: WalletLike }) {
  const [rows, setRows] = useState<HeldRow[] | null>(null);
  const load = () => fetch("/api/odds/held-bonds", { cache: "no-store" }).then((r) => r.json()).then((d) => setRows(d.bonds ?? [])).catch(() => setRows([]));
  useEffect(() => { void load(); }, []);
  const near = (y: string) => (Number(BigInt(y) / 10n ** 21n) / 1000).toFixed(3);
  const rule = (id: string, upheld: boolean) => run(`bond-${id}`, async () => { await wallet.call(ODDS, "rule_bond", { market_id: id, upheld }, "1"); await load(); }, upheld ? "Bond returned to the flagger." : "Bond sent to the treasury.");
  return (
    <section id="bonds" className="ac-panel">
      <h2 className="ac-h3">Held flag bonds <span className="ac-pill ac-pill--info">{rows === null ? "…" : rows.length}</span></h2>
      {rows === null ? <p className="ac-muted">Reading…</p> : !rows.length ? <p className="ac-muted">None held. When a flagged result isn&rsquo;t settled in three days, the market voids and the flagger&rsquo;s bond waits here for your ruling.</p> : (
        <table className="ac-table">
          <thead><tr><th>Market</th><th>Flag</th><th>Bond</th><th>Decide by</th><th className="ac-right">Ruling</th></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id}>
              <td><b>#{b.id}</b> {b.question}</td>
              <td>{b.flagger}{b.reason ? <><br /><span className="ac-small ac-muted">&ldquo;{b.reason}&rdquo;</span></> : null}</td>
              <td>{near(b.bond)} NEAR</td>
              <td>{new Date(b.releaseAt).toUTCString().slice(5, 22)} UTC<br /><span className="ac-small ac-muted">then it goes back by itself</span></td>
              <td className="ac-right"><div className="ac-row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="ac-btn ac-btn--pri" disabled={busy} onClick={() => void rule(b.id, true)}>Flag was right · return</button>
                <button type="button" className="ac-btn" disabled={busy} onClick={() => void rule(b.id, false)}>Flag was wrong · keep</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}

function ShopAdmin({ busy, run, wallet }: { busy: boolean; run: Run; wallet: WalletLike }) {
  const [chain, setChain] = useState<Record<string, ReturnType<typeof onChainLook>> | null | undefined>(undefined);
  const load = () => fetch("/api/shop", { cache: "no-store" }).then((r) => r.json()).then((d) => setChain(d.catalogue ?? null)).catch(() => setChain(null));
  useEffect(() => { void load(); }, []);
  const same = (a: ReturnType<typeof onChainLook>, b?: ReturnType<typeof onChainLook>) => !!b && JSON.stringify(a) === JSON.stringify({ ...a, ...Object.fromEntries(Object.keys(a).map((k) => [k, (b as Record<string, unknown>)[k] ?? null])) });
  const todo = LOOKS.filter((l) => !same(onChainLook(l), chain?.[l.sku] ?? undefined));
  return (
    <section id="shop" className="ac-panel">
      <h2 className="ac-h3">Looks shop</h2>
      <dl className="ac-dl">
        <div><dt>Catalogue on chain</dt><dd>{chain === undefined ? "reading…" : chain === null ? "not live (deploy the pets upgrade)" : `${Object.keys(chain).length} looks`}</dd></div>
        <div><dt>To publish</dt><dd>{todo.length ? todo.map((l) => l.sku).join(", ") : "all in step"}</dd></div>
      </dl>
      <div className="ac-row">
        <button type="button" className="ac-btn ac-btn--pri" disabled={busy || chain === null || !todo.length} onClick={() => run("looks", async () => { for (let i = 0; i < todo.length; i += 25) await wallet.callMany(PETS, todo.slice(i, i + 25).map((l) => ({ methodName: "set_look", args: { sku: l.sku, look: onChainLook(l) }, gas: "11000000000000", deposit: "1" }))); await load(); }, `Published ${todo.length} looks.`)}>{todo.length ? `Publish ${todo.length} looks` : "Catalogue published"}</button>
      </div>
      <p className="ac-small ac-muted">Prices and dates come from lib/looks.ts. Taking a look off sale leaves it with the pets that own it.</p>
    </section>
  );
}

/** The safety strip (design A, Isaac 26 Oct, light mode): pause or void a market, rotate the odds brain
    (it takes effect a day later), and the four numbers that say whether anything needs a look. Every
    button is one admin wallet confirmation with 1 yoctoNEAR attached where the contract asks for it. */
function SafetyStrip({ s, markets, busy, run, wallet }: {
  s: SafetyState;
  markets: Market[];
  busy: boolean;
  run: (key: string, fn: () => Promise<unknown>, done: string) => Promise<void> | void;
  wallet: { call: (receiver: string, method: string, args: Record<string, unknown>, deposit?: string, gas?: string) => Promise<unknown> };
}) {
  const [market, setMarket] = useState<string>(markets[0] ? String(markets[0].id) : "");
  const [brain, setBrain] = useState("");
  const value = Number(BigInt(s.poolValue ?? "0") / 10n ** 18n) / 1e6;
  const waiting = Number(BigInt(s.pendingStake ?? "0") / 10n ** 18n) / 1e6;
  const waitingPct = value > 0 ? (waiting / value) * 100 : 0;
  const isPaused = market !== "" && s.paused.includes(Number(market));
  const clear = !s.paused.length && waitingPct <= 10 && !s.owedLegs && !s.stuck.length && !(s.brainPending && s.brainPending.at > Date.now());
  const name = (m: Market) => `#${m.id} · ${m.kind.kind === "riddle" ? `Riddle, pet ${m.kind.pet}` : m.kind.kind === "duel" ? `Duel ${m.kind.duel_id}` : m.kind.kind === "tournament" ? `Sunday ${m.kind.week}` : `Season ${m.kind.season}`}`;
  return (
    <section className="ac-safety" aria-label="Safety">
      <div className="ac-row" style={{ justifyContent: "space-between" }}>
        <h2 className="ac-safety__title">🛡 Safety</h2>
        <span className={`ac-pill ${clear ? "ac-pill--ok" : "ac-pill--warn"}`}>{clear ? "all clear" : "needs a look"}</span>
      </div>
      <div className="ac-safety__row">
        <select className="ac-input" value={market} onChange={(e) => setMarket(e.target.value)} disabled={busy || !markets.length} aria-label="Market">
          {markets.length ? markets.map((m) => <option key={m.id} value={String(m.id)}>{name(m)}{s.paused.includes(Number(m.id)) ? " · paused" : ""}</option>) : <option value="">No open markets</option>}
        </select>
        <button type="button" className="ac-btn ac-btn--danger" disabled={busy || !market || isPaused} onClick={() => void run(`pause-${market}`, () => wallet.call(ODDS, "guardian_pause", { market_id: market, reason: "Paused by the guardian" }, "1", "30000000000000"), `Market #${market} is paused: no trading, and no result becomes final until you settle or void it.`)}>Pause</button>
        {/* a market with trades takes its void in two steps: announced (traders see it), carried out a day later */}
        <button type="button" className="ac-btn" disabled={busy || !isPaused} title="On a market people traded, the void is announced first and carried out a day later" onClick={() => void run(`announce-${market}`, () => wallet.call(ODDS, "announce_ruling", { market_id: market, outcome: null, reason: "Paused by the guardian; the market is voided and everyone refunded" }, "1", "30000000000000"), `Void announced on #${market}: carry it out with “Void paused” in 24 hours.`)}>Announce void</button>
        <button type="button" className="ac-btn" disabled={busy || !isPaused} title="Refunds everyone in that market (a traded market needs its void announced a day earlier)" onClick={() => void run(`void-${market}`, () => wallet.call(ODDS, "guardian_void", { market_id: market }, "1", "100000000000000"), `Market #${market} is void; everyone can claim back what they put in.`)}>Void paused</button>
      </div>
      <form className="ac-safety__row" onSubmit={(e) => { e.preventDefault(); const a = brain.trim(); if (a) void run("brain", () => wallet.call(ODDS, "set_brain", { account_id: a }, "1", "30000000000000"), `The odds brain becomes ${a} in 24 hours.`); }}>
        <input className="ac-input ac-mono" value={brain} onChange={(e) => setBrain(e.target.value)} placeholder="New odds brain account…" aria-label="New odds brain account" />
        <button type="submit" className="ac-btn" disabled={busy || !brain.trim()}>Rotate brain</button>
        <span className="ac-small ac-muted">takes effect 24 h later</span>
      </form>
      <div className="ac-safety__stats">
        <span>Results waiting: <b>{waitingPct.toFixed(0)}%</b> of pool{waitingPct > 10 ? " · new results wait a day" : ""}</span>
        <span>Brain change: <b>{s.brainPending ? (s.brainPending.at > Date.now() ? `${s.brainPending.account} in ${Math.ceil((s.brainPending.at - Date.now()) / 3_600_000)} h` : `${s.brainPending.account} (in force)`) : "none"}</b></span>
        <span>Owed payouts: <b>{s.owedLegs}</b>{s.owedLegs ? " · retried hourly" : ""}</span>
        <span>Stuck duels: <b>{s.stuck.length}</b></span>
      </div>
      {s.stuck.length > 0 && (
        <div className="ac-safety__row">
          {s.stuck.map((d) => (
            <button key={d.id} type="button" className="ac-btn" disabled={busy} title={`${d.status} for ${Math.round(d.age / 86_400_000)} days`} onClick={() => void run(`unstick-${d.id}`, () => wallet.call(ARENA, "unstick_duel", { duel_id: d.id }, "1", "100000000000000"), `Duel ${d.id} unstuck.`)}>Unstick duel {d.id}</button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Adoption codes (option B, Isaac 26 Oct): issue on the left, the list on the right. Codes are
    secrets, so nothing is in the page until the admin signs once with kibble.near; the server answers
    with the codes and a 30-minute token for issuing and revoking (app/api/admin/codes). */
/** Stars orders a person must settle (7 Nov scan): each with what was bought, the buyer, the charge and the
    transaction to check on NearBlocks first, then refund the Stars or record that it arrived. */
type ReviewOrder = { id: string; user: number; product: string; stars: number; pet?: string; status: string; charge?: string; error?: string; at: number; tx?: string };
function StarsReview({ post, busy, go }: { post: (b: Record<string, unknown>) => Promise<{ orders?: ReviewOrder[] } & Record<string, unknown>>; busy: string | null; go: (key: string, fn: () => Promise<void>) => Promise<void> }) {
  const [orders, setOrders] = useState<ReviewOrder[] | null>(null);
  useEffect(() => { void post({ op: "stars-review" }).then((d) => setOrders((d.orders as ReviewOrder[]) ?? [])).catch(() => setOrders([])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!orders?.length) return null;
  const act = (o: ReviewOrder, op: "stars-refund" | "stars-delivered") => go(`${op}-${o.id}`, async () => { const d = await post({ op, order: o.id }); setOrders((d.orders as ReviewOrder[]) ?? []); });
  return (
    <section className="ac-panel">
      <h3 className="ac-h3">Stars orders to settle</h3>
      <p className="ac-muted">Check the transaction first. Refund gives the buyer's Stars back; Arrived records that the delivery landed.</p>
      {orders.map((o) => (
        <div key={o.id} className="ac-row" style={{ flexWrap: "wrap", gap: 8 }}>
          <span className="ac-small">{new Date(o.at).toISOString().slice(0, 16).replace("T", " ")} · {o.product}{o.pet ? ` for pet #${o.pet}` : ""} · {o.stars} Stars · Telegram user {o.user} · {o.status}{o.error ? ` (${o.error})` : ""}{o.tx ? <> · <a href={`https://nearblocks.io/txns/${o.tx}`} target="_blank" rel="noreferrer">tx</a></> : ""}</span>
          <button type="button" className="ac-btn" disabled={busy !== null || !o.charge} onClick={() => void act(o, "stars-refund")}>{busy === `stars-refund-${o.id}` ? "Refunding…" : "Refund"}</button>
          <button type="button" className="ac-btn" disabled={busy !== null} onClick={() => void act(o, "stars-delivered")}>{busy === `stars-delivered-${o.id}` ? "Saving…" : "Arrived"}</button>
        </div>
      ))}
    </section>
  );
}

function CodesAdmin({ wallet }: { wallet: WalletLike }) {
  const [token, setToken] = useState<string | null>(null);
  const [codes, setCodes] = useState<AdoptCode[]>([]);
  // development only: ?preview=1&codesToken=… opens the section without a wallet (the token is checked as usual)
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    const t = new URLSearchParams(window.location.search).get("codesToken");
    if (t) fetch("/api/admin/codes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "list", token: t }) }).then((r) => r.json()).then((d) => { if (d.codes) { setCodes(d.codes); setToken(t); } }).catch(() => undefined);
  }, []);
  const [fresh, setFresh] = useState<string[]>([]);
  const [count, setCount] = useState(10);
  const [note, setNote] = useState("");
  const [tab, setTab] = useState<"all" | "unused" | "used" | "revoked">("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const site = typeof window !== "undefined" ? window.location.origin : "";
  const link = (c: string) => `${site}/adopt#code=${c}`;
  const post = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/admin/codes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, token }) });
    const d = (await r.json().catch(() => ({}))) as { error?: string; expired?: boolean; codes?: AdoptCode[]; made?: AdoptCode[]; token?: string };
    if (d.expired) setToken(null);
    if (!r.ok) throw new Error(d.error ?? "That did not work");
    if (d.codes) setCodes(d.codes);
    return d;
  };
  const go = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ tone: "bad", text: e instanceof Error ? e.message : "That did not work" }); } finally { setBusy(null); }
  };
  const openCodes = () => go("open", async () => {
    const at = Date.now();
    const nonce = generateNonce(); // starts with the time, as the server's signature check (near-kit) requires
    const signed = await wallet.signMessage({ message: codesMessage(at), recipient: ADMIN_RECIPIENT, nonce });
    const d = await post({ op: "open", at, nonce: btoa(String.fromCharCode(...nonce)), signed });
    if (d.token) setToken(d.token);
  });
  const issue = () => go("issue", async () => {
    const d = await post({ op: "issue", count, note: note.trim() || undefined });
    setFresh((d.made ?? []).map((c) => c.code));
    const n = d.made?.length ?? 0;
    setMsg({ tone: "ok", text: `Issued ${n} ${n === 1 ? "code" : "codes"}.` });
  });
  const revoke = (code: string) => go(`r-${code}`, async () => { await post({ op: "revoke", code }); setMsg({ tone: "ok", text: `${code} revoked.` }); });
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => setMsg({ tone: "ok", text: `Copied ${what}.` })).catch(() => setMsg({ tone: "bad", text: "Copy was blocked by the browser." }));
  const statusOf = (c: AdoptCode) => (c.used ? "used" : c.revoked ? "revoked" : "unused");
  const counts = { all: codes.length, unused: codes.filter((c) => statusOf(c) === "unused").length, used: codes.filter((c) => statusOf(c) === "used").length, revoked: codes.filter((c) => statusOf(c) === "revoked").length };
  const shown = codes.filter((c) => (tab === "all" || statusOf(c) === tab) && (!q.trim() || `${c.code} ${c.note ?? ""} ${c.batch ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())));

  if (!token) {
    return (
      <section className="ac-panel ac-codes-lock">
        <p className="ac-muted">Codes are secrets, so they are never in this page. Sign once with {"kibble.near"} to see, issue and revoke them for 30 minutes.</p>
        <div className="ac-row"><button type="button" className="ac-btn ac-btn--ink" onClick={openCodes} disabled={busy !== null}>{busy === "open" ? "Confirm in your wallet…" : "Open adoption codes"}</button></div>
        {msg && <p className={msg.tone === "bad" ? "ac-small ac-err" : "ac-small"}>{msg.text}</p>}
      </section>
    );
  }
  return (
    <div className="ac-codes">
      <StarsReview post={post} busy={busy} go={go} />
      <section className="ac-panel ac-codes__issue">
        <h3 className="ac-h3">Issue codes</h3>
        <div className="ac-row" role="radiogroup" aria-label="How many">
          {[1, 5, 10, 25].map((n) => <button key={n} type="button" role="radio" aria-checked={count === n} className={`ac-btn ${count === n ? "ac-btn--ink" : ""}`} onClick={() => setCount(n)}>{n}</button>)}
          <label className="ac-codes__num"><span className="ac-lbl">Other</span><input className="ac-input ac-mono" type="number" min={1} max={200} value={count} onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} /></label>
        </div>
        <label className="ac-stack"><span className="ac-lbl">Note (who they are for)</span><input className="ac-input" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="judges, Lagos meetup, X giveaway" /></label>
        <button type="button" className="ac-btn ac-btn--pri ac-codes__go" onClick={issue} disabled={busy !== null}>{busy === "issue" ? "Issuing…" : `Issue ${count} ${count === 1 ? "code" : "codes"}`}</button>
        {fresh.length > 0 && (
          <div className="ac-stack" style={{ gap: 8 }}>
            <span className="ac-lbl">Just issued</span>
            <div className="ac-codes__chips">{fresh.map((c) => <span key={c} className="ac-codes__chip ac-mono">{c}</span>)}</div>
            <div className="ac-row">
              <button type="button" className="ac-btn" onClick={() => copy(fresh.join("\n"), `${fresh.length} codes`)}>Copy all {fresh.length}</button>
              <button type="button" className="ac-btn" onClick={() => copy(fresh.map(link).join("\n"), `${fresh.length} links`)}>Copy as links</button>
            </div>
          </div>
        )}
        {msg && <p className={msg.tone === "bad" ? "ac-small ac-err" : "ac-small"} role="status">{msg.text}</p>}
        <p className="ac-small ac-muted">Each code adopts one pet with no wallet: the shelter pays the account, the mint and the first bowl. A link opens the adopt page with the code filled in.</p>
      </section>
      <section className="ac-panel ac-codes__list">
        <div className="ac-row" style={{ justifyContent: "space-between" }}>
          <h3 className="ac-h3">All codes · {counts.unused} of {counts.all} unused</h3>
          <button type="button" className="ac-btn" onClick={() => go("list", async () => { await post({ op: "list" }); })} disabled={busy !== null}>Refresh</button>
        </div>
        <div className="ac-row" style={{ justifyContent: "space-between" }}>
          <div className="ac-tabs" role="tablist" aria-label="Filter codes">
            {(["all", "unused", "used", "revoked"] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={`ac-tab ${tab === t ? "is-on" : ""}`} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)} {counts[t]}</button>)}
          </div>
          <input className="ac-input" style={{ width: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or note" aria-label="Search codes" />
        </div>
        <div className="ac-scroll">
          <table className="ac-table">
            <thead><tr><th>Code</th><th>Status</th><th>Note · batch</th><th>Used by</th><th className="ac-right" /></tr></thead>
            <tbody>
              {shown.map((c) => {
                const st = statusOf(c);
                return (
                  <tr key={c.code}>
                    <td className="ac-mono">{c.code}</td>
                    <td><span className={`ac-pill ${st === "unused" ? "ac-pill--ok" : st === "used" ? "ac-pill--info" : "ac-pill--bad"}`}>{st[0].toUpperCase() + st.slice(1)}</span></td>
                    <td className="ac-small">{[c.note, c.batch].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="ac-small">{c.used ? <><a href={`/pet/${c.used.pet}`}>Pet #{c.used.pet}</a> · {new Date(c.used.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</> : "—"}</td>
                    <td className="ac-right">{st === "unused" && <div className="ac-row ac-row--end"><button type="button" className="ac-btn" onClick={() => copy(link(c.code), "the link")}>Copy link</button><button type="button" className="ac-btn ac-btn--danger" onClick={() => revoke(c.code)} disabled={busy !== null}>{busy === `r-${c.code}` ? "…" : "Revoke"}</button></div>}</td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={5} className="ac-muted ac-small">No codes here.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
