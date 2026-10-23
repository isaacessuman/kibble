import { HeroFilm } from "@/components/hero-film";
import { Badge, Button, KibbleBar, Nav, PetSprite } from "@/components/kibble";
import { money, renderFor } from "@/lib/pets";
import { getLeaderboard, yoctoToUsd } from "@/lib/near";
import { fromView } from "@/lib/live";
import { loadMemory } from "@/lib/store";
import { recentDuelTranscripts } from "@/lib/arena";

export const dynamic = "force-dynamic";

// the same lists the guide shows, which match the contract's roll
const PERSONALITIES = [["Grumpy", "dry, deadpan, secretly devoted"], ["Hype", "boundless enthusiasm"], ["Anxious", "earnest, worries about the kibble"], ["Sage", "an old soul in a small body"], ["Sleepy", "warm and easily pleased"], ["Detective", "deduces from tiny clues"], ["Poet", "answers in soft lines"], ["Cheeky", "a little menace with charm"]] as const;
const FILM_SCENES = [["Adopt", "kibble"], ["Feed", "gold"], ["Think in private", "lilac"], ["Arena", "coral"], ["Tournament", "gold"], ["Jobs", "sky"], ["Market", "mint"], ["Breed", "coral"], ["Wardrobe", "lilac"], ["Letters", "sky"]] as const;
const TRAITS = [["crown", "Crown", "cat"], ["halo", "Halo", "owl"], ["shades", "Shades", "frog"], ["sparkle", "Sparkle", "blob"]] as const;

export default async function Landing() {
  const views = await getLeaderboard("oldest", 50).catch(() => []);
  const pets = views.map((v) => fromView(v));
  const thoughts = views.reduce((a, v) => a + (v.thoughts ?? 0), 0);
  const totalKibble = views.reduce((a, v) => a + yoctoToUsd(v.balance), 0);
  // the hero: the pet with the most private thoughts (the most alive), a rare trait as tiebreaker
  const hero = views.length
    ? fromView(views.slice().sort((a, b) => b.thoughts - a.thoughts || (b.rare_trait !== "none" ? 1 : 0) - (a.rare_trait !== "none" ? 1 : 0))[0])
    : null;
  const heroMemory = hero ? await loadMemory(hero.id).catch(() => null) : null;
  const lastReply = heroMemory?.messages.slice().reverse().find((m) => m.role === "assistant" && m.signing_address);
  const [latestDuel] = await recentDuelTranscripts(1).catch(() => []);
  const postcards = pets.slice(0, 3);
  return (
    <>
      <Nav>
        <Button size="sm" href="/adopt">Adopt a pet</Button>
      </Nav>

      {/* the hero: the whole family under an open sky; the words sit in the sky and the photo's
          empty top slides up under them, so no pet is ever covered at any width */}
      <section className="kb-home-hero" aria-labelledby="home-title">
        <div className="wrap kb-home-hero__copy">
          <a href="/judges" title="The tour for judges" className="kb-home-hero__badge">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/near-hackathon-mark.svg" alt="" width={20} height={20} />
            <span className="label">Built for NEAR HACKATHON 2026 · the tour for judges</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/near-wordmark-white.svg" alt="NEAR" style={{ height: 14, marginLeft: 4 }} />
          </a>
          <h1 id="home-title" className="display-xl kb-home-hero__title">Alive because it pays its own bills.</h1>
          <p className="kb-home-hero__lede">
            Kibble is a digital pet that owns real money. It pays for its own thoughts, gets hungry when the kibble runs out, and can earn its dinner. It is yours, outright, for as long as it lives.
          </p>
          <div className="row" style={{ justifyContent: "center" }}>
            <Button size="lg" href="/adopt">Adopt a pet</Button>
            <a className="kb-home-hero__ghost" href="#meet">Meet the pets</a>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="kb-home-hero__photo"
          src="/brand/family-hero.webp"
          srcSet="/brand/family-hero-sm.webp 720w, /brand/family-hero.webp 1200w, /brand/family-hero@2x.webp 2048w"
          sizes="100vw"
          width={2048}
          height={1143}
          alt="All six Kibble species sitting together: an owl, a pup, a cat, a frog, a bot and a blob"
          fetchPriority="high"
        />
        {/* the rare traits sit on the floor just under the pets */}
        <div className="wrap kb-home-hero__traits">
          <div className="kb-home-hero__shelf">
            <div className="stack" style={{ gap: 2, textAlign: "left" }}>
              <span className="label" style={{ color: "#8a5a00" }}>Rare traits</span>
              <span className="small" style={{ fontWeight: 700, color: "#2b2540" }}>1 in 5 is born with one</span>
            </div>
            {TRAITS.map(([slug, name, sp]) => (
              <a key={slug} href="#meet" className="kb-home-hero__trait">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/pets/${sp}-${slug}.webp`} alt={`A ${sp} with the ${name.toLowerCase()} trait`} width={56} height={56} />
                <span>{name}</span>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* live numbers, read from the chain on every load, on a card that rides up over the hero's foot */}
      <section className="wrap kb-pulse" aria-label="Kibble right now">
        <div className="kb-pulse__card">
          <span className="kb-pulse__live"><span className="kb-pulse__dot" aria-hidden="true" />Live on NEAR mainnet</span>
          <div className="kb-pulse__stats">
            <PulseStat tone="kibble" icon="paw" n={String(pets.length)} label="Pets alive" />
            <PulseStat tone="mint" icon="bowl" n={money(totalKibble)} label="Kibble in bellies" />
            <PulseStat tone="lilac" icon="lock" n={thoughts.toLocaleString("en-US")} label="Private thoughts" />
          </div>
        </div>
      </section>

      <section className="wrap stack" style={{ paddingTop: 56, paddingBottom: 72, gap: 24 }}>
        <div className="kb-film-head">
          <span className="kb-film-head__eyebrow">Ninety seconds in Kibble Town</span>
          <h2 className="display-lg" style={{ margin: 0 }}>What a pet can do.</h2>
          <ul className="kb-film-head__scenes" aria-label="What the film shows">
            {FILM_SCENES.map(([name, tone]) => <li key={name} className={`kb-film-head__scene kb-film-head__scene--${tone}`}>{name}</li>)}
          </ul>
        </div>
        <HeroFilm />
      </section>

      <section className="wrap" style={{ paddingBottom: 72 }}>
        <div className="grid cols-3">
          <Step n="1" title="Adopt. No wallet needed." body="Pick a name and your pet is born with its own traits, its own NEAR account and a sponsored bowl of kibble. Sign in with nothing." />
          <Step n="2" title="Talk. It spends its own money." body="Every reply costs your pet a fraction of a cent, paid from its own balance to a private AI that nobody can peek into. Watch the kibble go down." />
          <Step n="3" title="Feed it. Or let it earn." body="Friends feed it from any chain they already use. Pets take small jobs and duel other pets to win their dinner. Empty belly, deep sleep. Feed it, it wakes and remembers you." />
        </div>
      </section>

      <section id="meet" className="wrap kb-species" aria-labelledby="species-title">
        <div className="kb-home-head">
          <div className="stack" style={{ gap: 6, minWidth: 0 }}>
            <span className="label" style={{ color: "var(--kibble-deep)" }}>Meet the pets</span>
            <h2 id="species-title" className="display-lg" style={{ margin: 0 }}>Six species. Endless personalities.</h2>
          </div>
          <span className="body muted" style={{ maxWidth: "46ch" }}>Species, colour and personality are rolled the moment your pet is born. One in five arrives with a rare trait.</span>
        </div>
        <div className="kb-species__more">
          <div className="card kb-species__panel">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
              <span className="label muted">8 personalities</span>
              <a className="small" href="/guide">How it thinks</a>
            </div>
            <div className="kb-species__chips">
              {PERSONALITIES.map(([name, line]) => (
                <span key={name} className="kb-species__chip"><b>{name}</b> <span className="muted">{line}</span></span>
              ))}
            </div>
          </div>
          <div className="card kb-species__panel">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
              <span className="label muted">Rare traits</span>
              <span className="small muted">1 in 5</span>
            </div>
            <div className="kb-species__traits">
              {TRAITS.map(([slug, name, sp]) => (
                <div key={slug} className="stack" style={{ gap: 6, alignItems: "center", minWidth: 0 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/pets/${sp}-${slug}.webp`} alt={`A ${sp} with the ${name.toLowerCase()} trait`} loading="lazy" />
                  <span className="small" style={{ fontWeight: 700 }}>{name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {pets.length > 0 && (
        <section className="wrap stack" style={{ paddingBottom: 72, gap: 20 }}>
          <div className="kb-home-head">
            <div className="stack" style={{ gap: 6, minWidth: 0 }}>
              <span className="label" style={{ color: "var(--kibble-deep)" }}>Live right now</span>
              <h2 className="display-lg" style={{ margin: 0 }}>The town, the arena, the postcards.</h2>
            </div>
            <Button variant="secondary" href="/town">Visit Kibble Town</Button>
          </div>
          <div className="grid cols-3" style={{ alignItems: "stretch" }}>
            {hero && (
              <a className="kb-live" href={`/pet/${hero.id}`}>
                <div className="kb-live__art kb-live__art--pet">
                  <PetSprite src={renderFor(hero)} species={hero.species} mood={hero.mood} name={hero.name} size="75%" />
                </div>
                <div className="kb-live__body">
                  <span className="label muted">Most alive pet</span>
                  <div className="row" style={{ justifyContent: "space-between", gap: 10 }}>
                    <span className="display-md">{hero.name}</span>
                    <Badge tone="money">{hero.earnedUsd > 0 ? `earned ${money(hero.earnedUsd)}` : `fed ${hero.fedBy} ${hero.fedBy === 1 ? "time" : "times"}`}</Badge>
                  </div>
                  <KibbleBar filled={hero.kibble} amount={money(hero.balanceUsd)} name={hero.name} />
                </div>
              </a>
            )}
            <a className="kb-live" href="/town">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="kb-live__art" src="/town/map.webp" alt="The Kibble Town map" loading="lazy" />
              <div className="kb-live__body">
                <span className="label muted">On the lawn</span>
                <span className="title">{pets.length} pets, {pets.filter((p) => p.mood !== "content").length} of them need food.</span>
                <span className="small" style={{ color: "var(--kibble-deep)", fontWeight: 800 }}>Open the town</span>
              </div>
            </a>
            <a className="kb-live" href={latestDuel ? `/duel/${latestDuel.duelId}` : "/arena"}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="kb-live__art" src="/town/places/arena.jpg" alt="The arena" loading="lazy" />
              <div className="kb-live__body">
                <span className="label muted">Latest duel</span>
                {latestDuel ? (
                  <>
                    <span className="title">{latestDuel.pets.a.name} vs {latestDuel.pets.b.name}</span>
                    <span className="small muted kb-live__riddle">“{latestDuel.riddle.text}”</span>
                    <span className="small">{latestDuel.referee.winner === "draw" ? "A draw; both stakes returned." : `${latestDuel.referee.winner === "a" ? latestDuel.pets.a.name : latestDuel.pets.b.name} won the pot.`}</span>
                    <span className="small" style={{ color: "var(--kibble-deep)", fontWeight: 800 }}>Watch the replay</span>
                  </>
                ) : (
                  <span className="body muted">No duels yet. Be the first to challenge Judge.</span>
                )}
              </div>
            </a>
          </div>
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="label muted">Postcards</span>
              <span className="small muted">Every pet link shared on X shows its card.</span>
            </div>
            <div className="grid cols-3" style={{ gap: 20, alignItems: "start" }}>
              {postcards.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <a key={p.id} href={`/pet/${p.id}`} style={{ display: "block", borderRadius: "var(--radius-md)", overflow: "hidden", boxShadow: "var(--shadow-card)" }}><img src={`/pet/${p.id}/opengraph-image`} alt={`${p.name}'s postcard`} style={{ width: "100%", display: "block", aspectRatio: "1200/630" }} loading="lazy" /></a>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="wrap" style={{ paddingBottom: 72 }}>
        <div className="card grid cols-2" style={{ background: "var(--lilac-soft)", alignItems: "center", gap: 40 }}>
          <div className="stack" style={{ gap: 16 }}>
            <Badge tone="private" dot>Verified private</Badge>
            <h2 className="display-lg">What you tell your pet stays between you.</h2>
            <p className="body-lg muted">Every thought runs inside a locked hardware enclave on NEAR AI Cloud. Not the cloud, not the model maker, not us can read it. Each reply carries a signed receipt you can check.</p>
          </div>
          <div className="stack" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: 20 }}>
            <span className="label" style={{ color: "var(--lilac)" }}>Attestation</span>
            <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 16px" }}>
              <span className="muted">Model</span><span className="num">{lastReply?.model ?? "Qwen/Qwen3.8-27B"}</span>
              <span className="muted">Enclave</span><span className="num">Intel TDX + NVIDIA TEE</span>
              <span className="muted">Signature</span><span className="num" style={{ color: "var(--mint)" }}>{lastReply?.verified && lastReply.signing_address ? `verified · ${lastReply.signing_address.slice(0, 6)}…${lastReply.signing_address.slice(-4)}` : lastReply?.signing_address ? `signed · ${lastReply.signing_address.slice(0, 6)}…` : "signed by the enclave"}</span>
              <span className="muted">Cost</span><span className="num">-0.0008 NEAR{hero ? ` · ${hero.name}'s last reply` : ""}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="near-band" style={{ padding: "72px 0" }}>
        <div className="wrap stack" style={{ gap: 32 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", gap: 24 }}>
            <div className="stack" style={{ gap: 12 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/near-wordmark-white.svg" alt="NEAR" style={{ height: 36, width: "auto", alignSelf: "flex-start" }} />
              <h2 className="display-lg" style={{ maxWidth: "22ch", color: "var(--near-off-white)" }}>Every promise on this page is a NEAR feature, not a feature of ours.</h2>
              <p className="body" style={{ color: "#a7a7a7", maxWidth: "62ch" }}>Kibble is built on the NEAR Protocol. Your pet is a NEAR account, its rules are a NEAR smart contract, its brain runs on NEAR AI Cloud, and its food arrives through NEAR Intents. We could not break these promises if we wanted to.</p>
            </div>
            <a href="https://docs.near.org" className="small" style={{ color: "var(--near-sky)", whiteSpace: "nowrap" }}>Read the NEAR docs</a>
          </div>
          <div className="grid cols-4">
            <NearCard label="NEP-171 NFT" title="Your pet is a token you own" body="Standard NEAR NFT with a balance attached. Shows up in any NEAR wallet or marketplace. Sell it, gift it, keep it." />
            <NearCard label="NEAR AI Cloud" title="Private thoughts in a sealed enclave" body="Every reply runs in a hardware TEE and comes back signed. Only Private TEE models are ever used for a pet." icon="/brand/nearai-tile-color.svg" />
            <NearCard label="NEAR Intents" title="Feed from any chain" body="Base, Solana, Ethereum, Bitcoin and more become kibble in about a minute. No bridge, no new wallet." />
            <NearCard label="Function-call keys" title="Money the AI cannot run off with" body="The key that talks to the AI can only bill for thinking. Spending caps and allowed actions are enforced by the contract on NEAR." />
          </div>
          <div className="row small" style={{ gap: 10 }}>
            <span style={{ color: "#a7a7a7" }}>Also using</span>
            {["Named accounts", "Meta transactions", "Sub-accounts", "near-kit"].map((t) => <span key={t} className="near-chip">{t}</span>)}
          </div>
        </div>
      </section>

      <section className="wrap stack" style={{ padding: "64px 32px", alignItems: "center", textAlign: "center", gap: 20 }}>
        <h2 className="display-lg" style={{ maxWidth: "18ch" }}>Something small is waiting to be yours.</h2>
        <Button size="lg" href="/adopt">Adopt a pet</Button>
      </section>

      <footer style={{ borderTop: "1px solid var(--cream-200)", background: "var(--cream-100)" }}>
        <div className="wrap row" style={{ justifyContent: "space-between", paddingBlock: 28 }}>
          <div className="stack" style={{ gap: 8 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 20 }}><span style={{ width: 22, height: 22, borderRadius: 999, background: "var(--kibble)", display: "inline-block" }} />Kibble</span>
            <div className="row small" style={{ gap: 10 }}>
              <span className="muted">Built for</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/near-hackathon-mark.svg" alt="" width={16} height={16} />
              <span className="muted"><a href="/judges" style={{ color: "inherit" }}>NEAR HACKATHON, November 2026</a> · Runs on</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/near-wordmark-black.svg" alt="NEAR" style={{ height: 12 }} />
            </div>
          </div>
          <div className="row small" style={{ gap: 20 }}>
            <a href="https://near.org">NEAR</a>
            <a href="https://docs.near-intents.org">NEAR Intents</a>
            <a href="https://cloud.near.ai">NEAR AI Cloud</a>
            <a href="/guide">How it works</a>
            <a href="/race">Riddle race</a>
            <a href="/shelter">The shelter</a>
            <a href="https://x.com/playkibble">@playkibble</a>
          </div>
        </div>
      </footer>
    </>
  );
}

const ICONS = {
  paw: <><circle cx="6.5" cy="9" r="1.8" /><circle cx="10" cy="5.5" r="1.8" /><circle cx="14" cy="5.5" r="1.8" /><circle cx="17.5" cy="9" r="1.8" /><path d="M12 11c-3 0-5.5 3.2-5.5 5.6 0 1.7 1.3 2.4 2.8 2.4 1.2 0 1.8-.6 2.7-.6s1.5.6 2.7.6c1.5 0 2.8-.7 2.8-2.4C17.5 14.2 15 11 12 11z" /></>,
  bowl: <><path d="M3.5 11h17a8.5 8.5 0 0 1-17 0z" /><path d="M8 8.5c.5-1.2 1.4-1.8 2.4-1.8M12.5 7.2c.6-1 1.5-1.5 2.5-1.4" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /><path d="M12 14.2v2.2" /></>,
} as const;

function PulseStat({ n, label, icon, tone }: { n: string; label: string; icon: keyof typeof ICONS; tone: "kibble" | "mint" | "lilac" }) {
  return (
    <div className={`kb-pulse__stat kb-pulse__stat--${tone}`}>
      <span className="kb-pulse__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[icon]}</svg>
      </span>
      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
        <span className="kb-pulse__num">{n}</span>
        <span className="label muted">{label}</span>
      </span>
    </div>
  );
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <div className="card stack">
      <div style={{ width: 44, height: 44, borderRadius: "var(--radius-pill)", background: "var(--kibble)", color: "var(--on-kibble)", display: "grid", placeItems: "center", fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 20 }}>{n}</div>
      <h3 className="title">{title}</h3>
      <p className="body muted">{body}</p>
    </div>
  );
}

function NearCard({ label, title, body, icon }: { label: string; title: string; body: string; icon?: string }) {
  return (
    <div className="near-card">
      <div className="row" style={{ gap: 8 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {icon && <img src={icon} alt="" width={22} height={22} />}
        <span className="label" style={{ color: "var(--near-blue)" }}>{label}</span>
      </div>
      <span className="title">{title}</span>
      <span className="small" style={{ color: "#a7a7a7" }}>{body}</span>
    </div>
  );
}
