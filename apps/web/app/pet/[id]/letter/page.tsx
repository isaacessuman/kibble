import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, Button, Nav } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { validPetId } from "@/lib/ratelimit";
import { dailyLetter, recentLetters, today } from "@/lib/letter";
import { telegramConfigured } from "@/lib/telegram";
import "./letter.css";

export const dynamic = "force-dynamic";

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const pet = validPetId(id) ? await livePet(id) : null;
  return { title: pet ? `A letter from ${pet.name} · Kibble` : "Kibble", description: pet ? `${pet.name} writes to its owner every morning: what happened, how it feels, one small ask.` : undefined };
}

/* The daily letter page: a stable link per pet. Today's letter is written on the first visit of
   the day; the last week's letters sit below it. */
export default async function LetterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) notFound();
  const pet = await livePet(id);
  if (!pet) notFound();
  const day = today();
  const letter = await dailyLetter(id, day);
  const past = (await recentLetters(id, 7)).filter((l) => l.day !== day);
  const date = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  return (
    <>
      <Nav />
      <main className="lt">
        <section className="lt-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={renderFor(pet)} alt="" width={96} height={96} className="lt-head__img" />
          <div className="stack" style={{ gap: 6, minWidth: 0 }}>
            <span className="label" style={{ color: "var(--kibble-deep)" }}>The daily letter</span>
            <h1 className="display-lg" style={{ margin: 0 }}>{pet.name} writes every morning.</h1>
            <span className="body muted">What happened, how it feels, one small ask. Written from its diary inside the enclave after the town&apos;s daily round, and not charged to the pet: letters are a gift.</span>
          </div>
        </section>

        <section className="lt-letter">
          <span className="label muted">{date(day)}</span>
          {letter ? (
            <p className="lt-letter__text">{letter.text}</p>
          ) : (
            <p className="body muted" style={{ margin: 0 }}>{pet.name} is still thinking about what to write. Reload in a minute.</p>
          )}
          <div className="row" style={{ gap: 8 }}>
            <Badge tone="private" dot>written in a TEE</Badge>
            <Badge tone="neutral">not charged</Badge>
          </div>
        </section>

        <section className="lt-sub">
          <div className="stack" style={{ gap: 6, flex: 1, minWidth: 240 }}>
            <span className="title">Get it on Telegram</span>
            <span className="small muted">{telegramConfigured() && BOT ? `Open the bot and it subscribes you to ${pet.name}'s letters. One message a morning, with the links to feed or talk.` : "The Telegram bot is not switched on yet. This page is the stable link in the meantime; bookmark it."}</span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {telegramConfigured() && BOT && <Button href={`https://t.me/${BOT}?start=${pet.id}`}>Subscribe on Telegram</Button>}
            <Button variant="secondary" href={`/pet/${pet.id}`}>Visit {pet.name}</Button>
          </div>
        </section>

        {past.length > 0 && (
          <section className="stack" style={{ gap: 12 }}>
            <span className="label muted">Earlier letters</span>
            {past.map((l) => (
              <article key={l.day} className="card stack lt-past">
                <span className="label muted">{date(l.day)}</span>
                <p className="body" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{l.text}</p>
              </article>
            ))}
          </section>
        )}
      </main>
    </>
  );
}
