import { NextResponse } from "next/server";
import { book, live, markets, ODDS } from "@/lib/odds";
import { getPetView } from "@/lib/near";
import { fromView } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import personalities from "@content/personalities.json";
import { formsIndex } from "@/lib/care";
import { FORMS } from "@/lib/care-rules";

export const runtime = "nodejs";

/* Kibble Odds for the Predict and Trade pages: every recent market, the house's book, and the pets
   in them (name, species, picture, record). { live: false } until odds.kibble.near is deployed. */

export async function GET() {
  try {
    if (!(await live())) return NextResponse.json({ live: false, contract: ODDS, markets: [], pets: {} });
    const [all, b] = await Promise.all([markets(false), book()]);
    const ids = Array.from(new Set(all.flatMap((m) => (m.kind.kind === "riddle" ? [m.kind.pet] : m.outcomes)))).filter((id) => id !== "draw");
    const views = await Promise.all(ids.map((id) => getPetView(id).catch(() => null)));
    const pets: Record<string, { id: string; name: string; species: string; level: number; wins: number; losses: number; art: string; personality: string; style?: string; age?: number; form?: string }> = {};
    const pers = (id: string) => personalities.personalities.find((x) => x.id === id);
    const forms = await formsIndex().catch(() => ({} as Record<string, keyof typeof FORMS>));
    // the profile a market shows for each pet: who it is, and how its personality answers a riddle
    views.forEach((v) => { if (v) { const p = fromView(v); const f = forms[v.id]; pets[v.id] = { id: v.id, name: v.name, species: v.species, level: v.level, wins: v.duel_wins, losses: v.duel_losses, art: renderFor(p), personality: pers(v.personality_id)?.name ?? v.personality_id, style: pers(v.personality_id)?.duel_style, age: v.age_days, form: f && FORMS[f] ? FORMS[f].name : undefined }; } });
    return NextResponse.json({ live: true, contract: ODDS, markets: all, book: b, pets }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Odds did not answer" }, { status: 502 });
  }
}
