import { HeroFilm } from "@/components/hero-film";
import { readStats } from "@/lib/stats";
import { HeroLoop } from "@/components/hero-loop";
import { Button, KibbleBar, Nav, PetSprite } from "@/components/kibble";
import { THOUGHT_TIERS, money, renderFor, roomArt, thoughtNear } from "@/lib/pets";
import { getLeaderboard, yoctoToUsd } from "@/lib/near";
import { fromView } from "@/lib/live";
import { loadMemory } from "@/lib/store";
import { recentDuelTranscripts } from "@/lib/arena";
import { ArButton } from "@/components/pet3d/ar-button";
import { has3d } from "@/lib/pet3d";
import { outfitsOf } from "@/lib/looks";

export const dynamic = "force-dynamic";

// the bot whose Mini App is the second way in: Telegram, paid with Stars
const TG_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "PlayKibbleBot";

// the same lists the guide shows, which match the contract's roll
const PERSONALITIES = [["Grumpy", "dry, deadpan, secretly devoted"], ["Hype", "boundless enthusiasm"], ["Anxious", "earnest, worries about the kibble"], ["Sage", "an old soul in a small body"], ["Sleepy", "warm and easily pleased"], ["Detective", "deduces from tiny clues"], ["Poet", "answers in soft lines"], ["Cheeky", "a little menace with charm"]] as const;
const FILM_SCENES = [["Adopt", "kibble"], ["Feed", "gold"], ["Think in private", "lilac"], ["Arena", "coral"], ["Tournament", "gold"], ["Errands", "sky"], ["Market", "mint"], ["Savings", "gold"], ["Kibble Odds", "coral"], ["Earn", "mint"], ["Lottery", "gold"], ["Breed", "coral"], ["Wardrobe", "lilac"], ["Letters", "sky"], ["Check it yourself", "lilac"]] as const;
const HOW = [
  ["Adopt. Pick a name.", "Your pet is born on NEAR with its own traits and a first bowl of kibble. Adopt with a NEAR wallet, coins from another chain, Telegram Stars, or an adoption code.", "/pets/cat-crown.webp"],
  ["Talk. It spends its own money.", `Every reply costs your pet ${THOUGHT_TIERS[0].near} NEAR or more, by brain size, paid from its own bowl. The AI runs in a sealed enclave and signs each reply.`, "/pets/owl-halo.webp"],
  ["Feed it. Or let it earn.", "Friends feed it from NEAR or another chain. It runs errands with its own money, duels to win its dinner, takes half the fees of Kibble Odds markets about it, and apps hire it by the API. Empty belly, deep sleep.", "/pets/frog-shades.webp"],
] as const;
const PARADE_TONES = ["gold", "lilac", "coral", "sky", "mint", "gold", "lilac", "coral"] as const;
const PINS = [[28, 40, "#ff7a1a", 0], [56, 62, "#1f9f73", 0.5], [72, 30, "#6b4fd8", 1], [40, 72, "#d4433f", 1.4]] as const;
const NEAR_CARDS = [
  ["token", "gold", "NEP-171 NFT", "Your pet is a token you own", "A standard NEAR NFT with a bowl of NEAR attached. Sell it, give it away, or keep it."],
  ["lock", "lilac", "NEAR AI Cloud", "Private thoughts in a sealed enclave", "Every reply runs in a hardware TEE and comes back signed."],
  ["spark", "mint", "NEAR Intents", "Feed from another chain", "USDC on Base or Solana works from about $1. Ethereum, Bitcoin and more are swapped into kibble too."],
  ["key", "sky", "Function-call keys", "Money the AI cannot run off with", "The server's key can charge a priced thought. It can't withdraw a bowl or sell a pet."],
] as const;
const ALSO = ["Named accounts", "Meta transactions", "Sub-accounts", "near-kit", "NEP-171", "NEAR Intents", "NEAR AI Cloud", "Chain Signatures", "Function-call keys"];
const TRAITS = [["crown", "Crown", "cat"], ["halo", "Halo", "owl"], ["shades", "Shades", "frog"], ["sparkle", "Sparkle", "blob"]] as const;

export default async function Landing() {
  const views = await getLeaderboard("oldest", 50).catch(() => []);
  const pets = views.map((v) => fromView(v));
  // the counts cover every pet (the hourly stats), not just the 50 shown here
  const all = await readStats().catch(() => null);
  const alive = Math.max(all?.pets.alive ?? 0, pets.length);
  const thoughts = Math.max(all?.thoughts ?? 0, views.reduce((a, v) => a + (v.thoughts ?? 0), 0));
  const live = views.reduce((a, v) => a + yoctoToUsd(v.balance), 0);
  // kept stats with no pets in them are a failed read, not an empty town: fall back to the live bowls
  const totalKibble = all?.kibble && all.pets.alive > 0 ? Math.max(yoctoToUsd(all.kibble), live) : live;
  // the hero: the pet with the most private thoughts (the most alive), a rare trait as tiebreaker; a pet that
  // is asleep, hungry or down to its last few thoughts comes after the fed ones (5 Nov scan: the "most alive"
  // pet was the one asking for a meal)
  const fed = (v: (typeof views)[number]) => v.mood !== "asleep" && v.mood !== "hungry" && BigInt(v.balance) >= 10n * BigInt(Math.round(thoughtNear(v.level) * 1e6)) * 10n ** 18n;
  const hero = views.length
    ? fromView(views.slice().sort((a, b) => Number(fed(b)) - Number(fed(a)) || b.thoughts - a.thoughts || (b.rare_trait !== "none" ? 1 : 0) - (a.rare_trait !== "none" ? 1 : 0))[0])
    : null;
  const heroMemory = hero ? await loadMemory(hero.id).catch(() => null) : null;
  const lastReply = heroMemory?.messages.slice().reverse().find((m) => m.role === "assistant" && m.signing_address);
  const [latestDuel] = await recentDuelTranscripts(1).catch(() => []);
  const postcards = pets.slice(0, 3);
  // "See it in my room": the hero pet when it has a 3D model, else the first that does, in what it wears
  const arPet = hero && has3d(hero.species) ? hero : pets.find((p) => has3d(p.species)) ?? null;
  const arWorn = arPet ? outfitsOf(arPet.looks ?? {}, arPet.outfit) : {};
  const arWear = arPet ? [arWorn.head, arWorn.neck, arWorn.face, arPet.form && `form-${arPet.form}`, arPet.trait && `trait-${arPet.trait}`].filter((x): x is string => !!x) : [];
  return (
    <>
      <Nav>
        <Button size="sm" href="/adopt">Adopt a pet</Button>
      </Nav>

      {/* the hero: the whole family under an open sky; the words sit in the sky and the photo's
          empty top slides up under them, so no pet is ever covered at any width */}
      <section className="kb-home-hero" aria-labelledby="home-title">
        <div className="wrap kb-home-hero__copy">
          <a href="/judges" className="kb-home-hero__badge">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/near-hackathon-mark.svg" alt="" width={18} height={18} />
            <span>Built for the NEAR Hackathon 2026</span>
          </a>
          <h1 id="home-title" className="display-xl kb-home-hero__title">Alive because it pays <span className="kb-home-hero__accent">its own bills.</span></h1>
          <p className="kb-home-hero__lede">
            Kibble is a digital pet that owns real money. It pays for its own thoughts, gets hungry when the kibble runs out, and can earn its dinner. It is yours outright, for as long as you look after it.
          </p>
          <div className="row" style={{ justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
            <Button size="lg" href="/adopt">Adopt a pet</Button>
            <a className="kb-btn kb-btn--lg kb-btn-tg" href={`https://t.me/${TG_BOT}`} target="_blank" rel="noreferrer"><span className="kb-btn-tg__mark" aria-hidden>✈</span>Play in Telegram<span className="sr-only"> (opens Telegram)</span></a>
          </div>
          <p className="small muted kb-home-hero__ways">On the web with a NEAR wallet or coins from another chain, or in Telegram with Stars, where we make a NEAR account for your pet.</p>
        </div>
        <HeroLoop>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="kb-home-hero__still"
            src="/brand/family-hero.webp"
            srcSet="/brand/family-hero-sm.webp 720w, /brand/family-hero.webp 1200w, /brand/family-hero@2x.webp 2048w"
            sizes="100vw"
            width={2048}
            height={1143}
            alt="All six Kibble species sitting together: an owl, a pup, a cat, a frog, a bot and a blob"
            fetchPriority="high"
          />
        </HeroLoop>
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
            <PulseStat tone="kibble" icon="paw" n={String(alive)} label="Pets alive" />
            <PulseStat tone="mint" icon="bowl" n={money(totalKibble)} label="Kibble in bellies" />
            <PulseStat tone="lilac" icon="lock" n={thoughts.toLocaleString("en-US")} label="Private thoughts" />
          </div>
        </div>
      </section>

      <section className="wrap stack" style={{ paddingTop: 56, paddingBottom: 72, gap: 24 }}>
        <div className="kb-film-head">
          <span className="kb-film-head__eyebrow">Two minutes in Kibble Harbour</span>
          <h2 className="display-lg" style={{ margin: 0 }}>What a pet can do.</h2>
          <ul className="kb-film-head__scenes" aria-label="What the film shows">
            {FILM_SCENES.map(([name, tone]) => <li key={name} className={`kb-film-head__scene kb-film-head__scene--${tone}`}>{name}</li>)}
          </ul>
        </div>
        <HeroFilm />
      </section>

      {/* ---------- below the film: the Playground ---------- */}
      <section className="wrap kb-play" aria-labelledby="how-title">
        <PlayHead eyebrow="How it works" id="how-title" title="Three steps, then it lives on its own." />
        <div className="kb-trail">
          <svg className="kb-trail__path" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true"><path d="M0 60 C 200 0, 400 120, 600 60 S 1000 0, 1200 60" /></svg>
          {HOW.map(([title, body, img], i) => (
            <div key={title} className="kb-trail__step kb-rv" style={{ animationDelay: `${i * 0.15}s` }}>
              <span className="kb-trail__disc kb-bob" style={{ animationDelay: `${i * 0.6}s`, background: `var(${["--gold-soft", "--lilac-soft", "--mint-soft"][i]})` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img} alt="" width={150} height={150} loading="lazy" />
                <span className="kb-trail__n">{i + 1}</span>
              </span>
              <h3 className="kb-trail__title">{title}</h3>
              <p className="kb-trail__body">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="meet" className="kb-play kb-play--bleed" aria-labelledby="species-title">
        <div className="wrap"><PlayHead eyebrow="Meet the pets" tone="lilac" id="species-title" title="Every pet is born with a personality." sub="It changes how your pet talks and what it worries about. On a phone, you can see it in your room too." /></div>
        <Parade />
        <Parade reverse />
      </section>

      {arPet && (
        <section className="wrap kb-play kb-play--flush" aria-labelledby="room-title">
          <div className="kb-room kb-rv">
            <div className="stack" style={{ gap: 16 }}>
              <span className="kb-eyebrow kb-eyebrow--onsky">In your room, in AR</span>
              <h2 id="room-title" className="display-lg" style={{ margin: 0 }}>Put a pet on your kitchen table.</h2>
              <p className="body-lg" style={{ margin: 0, color: "var(--ink-soft)" }}>On a phone, tap the button: the camera opens and {arPet.name} stands on your real floor or table, toy-sized, in its own outfit and colour. It uses the phone&apos;s own AR viewer, so there&apos;s nothing to install, on iPhone, iPad or Android.</p>
              <p className="body-lg" style={{ margin: 0, color: "var(--ink-soft)" }}><b>It&apos;s better with your own.</b> Adopt a pet, dress it from the looks shop, and the one on your table is yours, in the hat and scarf you picked. Every pet&apos;s page has the same button.</p>
              <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                <ArButton species={arPet.species} palette={arPet.palette} wear={arWear} name={arPet.name} className="kb-btn kb-btn--primary kb-btn--lg" label={`See ${arPet.name} in my room`} />
                <a href="/adopt" className="kb-standalone" style={{ fontWeight: 800, color: "var(--sky)" }}>Adopt yours →</a>
              </div>
            </div>
            <div className="kb-room__phone" aria-hidden="true">
              <span className="kb-room__screen">
                <span className="kb-room__ring" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="kb-room__pet kb-bob" src={roomArt({ ...arPet, mood: "content" })} alt="" width={300} height={300} loading="lazy" />
                <span className="kb-room__tag">30 cm</span>
              </span>
            </div>
          </div>
        </section>
      )}

      {pets.length > 0 && (
        <section className="wrap kb-play" aria-labelledby="live-title">
          <PlayHead eyebrow="Live right now" tone="mint" id="live-title" title="The town square, right now." sub="Read from the chain every time the page loads." />
          <div className="kb-square kb-rv">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="kb-square__map" src="/town/map.webp" alt="The Kibble Harbour map" loading="lazy" />
            {PINS.map(([x, y, c, d]) => (
              <span key={`${x}-${y}`} className="kb-pin" style={{ left: `${x}%`, top: `${y}%`, ["--pin" as string]: c, ["--pin-delay" as string]: `${d}s` }} aria-hidden="true"><span /></span>
            ))}
            {hero && (
              <a className="kb-square__card kb-square__card--pet kb-lift" href={`/pet/${hero.id}`}>
                <span className="kb-square__pet kb-bob"><PetSprite src={renderFor(hero)} species={hero.species} mood={hero.mood} name={hero.name} size="100%" /></span>
                <span className="stack" style={{ gap: 6, minWidth: 0 }}>
                  <span className="label" style={{ color: "var(--kibble-deep)" }}>Most alive pet</span>
                  <span className="kb-square__name">{hero.name}</span>
                  <KibbleBar filled={hero.kibble} amount={money(hero.balanceUsd)} name={hero.name} />
                </span>
              </a>
            )}
            <a className="kb-square__card kb-square__card--duel kb-lift" href={latestDuel ? `/duel/${latestDuel.duelId}` : "/arena"}>
              <span className="label" style={{ color: "var(--coral)" }}>Latest duel</span>
              {latestDuel ? (
                <>
                  <span className="title">{latestDuel.pets.a.name} vs {latestDuel.pets.b.name}</span>
                  <span className="small muted kb-live__riddle">“{latestDuel.riddle.text}”</span>
                  <span className="small">{latestDuel.referee.winner === "draw" ? "A draw; both stakes returned." : `${latestDuel.referee.winner === "a" ? latestDuel.pets.a.name : latestDuel.pets.b.name} won the pot.`}</span>
                  <span className="small" style={{ color: "var(--kibble-deep)", fontWeight: 800 }}>Watch the replay</span>
                </>
              ) : (
                <span className="small muted">No duels yet. Be the first to challenge Judge.</span>
              )}
            </a>
            <a className="kb-square__card kb-square__card--lawn kb-lift" href="/town">
              <span className="kb-dot" aria-hidden="true" />
              <span style={{ fontWeight: 800 }}>{pets.length} pets on the lawn · {pets.filter((p) => p.mood !== "content").length} hungry</span>
            </a>
          </div>
          <div className="stack kb-rv" style={{ gap: 12 }}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="label muted">Postcards</span>
              <span className="small muted">Every pet link shared on X shows its card.</span>
            </div>
            <div className="grid cols-3" style={{ gap: 20, alignItems: "start" }}>
              {postcards.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <a key={p.id} href={`/pet/${p.id}`} className="kb-lift" style={{ display: "block", borderRadius: "var(--radius-md)", overflow: "hidden", boxShadow: "var(--shadow-card)" }}><img src={`/pet/${p.id}/opengraph-image`} alt={`${p.name}'s postcard`} style={{ width: "100%", display: "block", aspectRatio: "1200/630" }} loading="lazy" /></a>
              ))}
            </div>
          </div>
          <div style={{ alignSelf: "center" }}><Button size="lg" href="/town">Visit Kibble Harbour</Button></div>
        </section>
      )}

      <section className="wrap kb-play kb-play--flush" aria-labelledby="private-title">
        <div className="kb-private kb-rv">
          <div className="stack" style={{ gap: 16 }}>
            <span className="kb-private__lock kb-glow" aria-hidden="true"><Icon name="lock" size={36} /></span>
            <span className="kb-eyebrow kb-eyebrow--onlilac">Private by design</span>
            <h2 id="private-title" className="display-lg" style={{ margin: 0 }}>What you tell your pet stays between you.</h2>
            <p className="body-lg" style={{ margin: 0, color: "var(--ink-soft)" }}>Every thought runs inside a locked hardware enclave on NEAR AI Cloud, and each reply carries a signed receipt you can check. Your chat shows only to you: visitors see the pet&apos;s town lines, and the chain keeps the conversation only as a hash. Kibble&apos;s server passes your words to the enclave and keeps the chat for you.</p>
            <a href="/prove" className="kb-standalone" style={{ fontWeight: 800, color: "var(--lilac)" }}>Check a receipt on the Prover</a>
          </div>
          <div className="kb-receipt kb-print">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="label" style={{ color: "var(--lilac)" }}>Attestation receipt</span>
              <span className="kb-receipt__ok">signed</span>
            </div>
            <ReceiptRow k="Model" v={lastReply?.model ?? "Qwen/Qwen3.8-27B"} />
            <ReceiptRow k="Enclave" v="what NEAR AI Cloud attests: Intel TDX, NVIDIA TEE" />
            {lastReply?.signing_address ? (
              <ReceiptRow k="Signature" good={!!lastReply.verified} v={`${lastReply.verified ? "verified" : "signed, not yet verified"} · ${lastReply.signing_address.slice(0, 6)}…${lastReply.signing_address.slice(-4)}`} />
            ) : (
              <ReceiptRow k="Signature" v="no reply loaded yet" />
            )}
            {/* what that reply was charged, as its turn recorded it; today's price only when the turn doesn't say */}
            <ReceiptRow k="Cost" v={`-${lastReply?.cost && lastReply.cost !== "0" ? (Number(BigInt(lastReply.cost) / 10n ** 18n) / 1e6).toString() : thoughtNear(hero?.level ?? 1)} NEAR${hero ? ` · ${hero.name}'s last reply` : ""}`} />
          </div>
        </div>
      </section>

      <section className="wrap kb-play kb-play--flush" aria-labelledby="near-title">
        <div className="kb-nearpanel">
          <span className="kb-nearpanel__ring" aria-hidden="true" />
          <div className="kb-rv kb-nearpanel__head">
            <span className="kb-nearpanel__tag">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/near-hackathon-mark.svg" alt="" width={18} height={18} />Built on NEAR
            </span>
            <h2 id="near-title" className="display-lg" style={{ margin: 0, maxWidth: "20ch" }}>Every promise on this page rests on a <span className="kb-accent">NEAR feature</span>.</h2>
            <p className="body-lg muted" style={{ margin: 0, maxWidth: "58ch" }}>Your pet is a NEAR NFT, its rules are NEAR contracts, its brain runs on NEAR AI Cloud and its food can arrive through NEAR Intents. Anyone can check the contracts against mainnet, and our trust table names what you still trust us for.</p>
          </div>
          <div className="kb-nearpanel__grid">
            {NEAR_CARDS.map(([icon, tone, label, title, body], i) => (
              <div key={label} className="kb-nearcard kb-lift kb-rv" style={{ animationDelay: `${i * 0.12}s` }}>
                <span className={`kb-tile kb-tile--${tone}`} aria-hidden="true"><Icon name={icon} size={26} /></span>
                <span className={`label kb-tone--${tone}`}>{label}</span>
                <span className="kb-nearcard__title">{title}</span>
                <span className="small muted">{body}</span>
              </div>
            ))}
          </div>
          <div className="kb-marquee" aria-label="Also using">
            <div className="kb-marquee__track" style={{ animationDuration: "30s" }}>
              {[...ALSO, ...ALSO].map((t, i) => <span key={i} className="kb-nearchip" aria-hidden={i >= ALSO.length || undefined}>{t}</span>)}
            </div>
          </div>
          <a href="https://docs.near.org" className="small kb-standalone" style={{ alignSelf: "center", fontWeight: 800, position: "relative" }}>Read the NEAR docs</a>
        </div>
      </section>

      <section className="wrap kb-play kb-play--flush">
        <div className="kb-finale kb-rv">
          {TRAITS.map(([slug, , sp], i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={slug} className={`kb-finale__pet kb-finale__pet--${i} kb-bob`} style={{ animationDelay: `${[0, 1.1, 0.6, 1.6][i]}s` }} src={`/pets/${sp}-${slug}.webp`} alt="" width={110} height={110} loading="lazy" />
          ))}
          <h2 className="display-lg" style={{ margin: 0, maxWidth: "16ch", position: "relative" }}>Something small is waiting to be <span className="kb-accent">yours.</span></h2>
          <a className="kb-finale__cta kb-glow" href="/adopt">Adopt a pet</a>
          <span className="small muted" style={{ position: "relative" }}>Born in seconds, with a wallet, Telegram Stars or an adoption code.</span>
        </div>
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
            <a href="/odds">Kibble Odds</a>
            <a href="/odds/lottery">Weekly lottery</a>
            <a href="/market">Market</a>
            <a href="/race">Riddle race</a>
            <a href="/shelter">The shelter</a>
            <a href={`https://t.me/${TG_BOT}`}>Telegram: @{TG_BOT}</a>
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
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18" />,
  token: <><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l8-8M16 7l2 2M14 9l2 2" /></>,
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

function PlayHead({ eyebrow, title, sub, id, tone = "gold" }: { eyebrow: string; title: string; sub?: string; id?: string; tone?: "gold" | "lilac" | "mint" }) {
  return (
    <div className="kb-playhead kb-rv">
      <span className={`kb-eyebrow kb-eyebrow--${tone}`}>{eyebrow}</span>
      <h2 id={id} className="display-lg" style={{ margin: 0 }}>{title}</h2>
      {sub && <p className="body-lg muted" style={{ margin: 0, maxWidth: "56ch" }}>{sub}</p>}
    </div>
  );
}

function Parade({ reverse = false }: { reverse?: boolean }) {
  const chips = (copy: number) => PERSONALITIES.map(([name, line], i) => (
    <span key={`${copy}-${name}`} className={`kb-parade__chip kb-parade__chip--${PARADE_TONES[i]}`} aria-hidden={copy > 0 || undefined}><b>{name}</b> {line}</span>
  ));
  return (
    <div className="kb-marquee" aria-label={reverse ? undefined : "The eight personalities"} aria-hidden={reverse || undefined}>
      <div className={`kb-marquee__track${reverse ? " kb-marquee__track--rev" : ""}`}>
        {chips(0)}
        {chips(1)}
      </div>
    </div>
  );
}

function Icon({ name, size = 24 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>;
}

function ReceiptRow({ k, v, good }: { k: string; v: string; good?: boolean }) {
  return (
    <div className="kb-receipt__row">
      <span className="muted">{k}</span>
      <span className="num" style={good ? { color: "var(--mint)" } : undefined}>{v}</span>
    </div>
  );
}
