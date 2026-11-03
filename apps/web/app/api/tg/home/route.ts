import { NextResponse } from "next/server";
import { getDoc } from "@/lib/db";
import { getPetView, getPetsOf } from "@/lib/near";
import { fromView } from "@/lib/live";
import { renderFor, shownItem } from "@/lib/pets";
import { cutoutFor, outfitSlug } from "@/lib/looks";
import { streakOfPet } from "@/lib/streak";
import { chatOf, chatOwns } from "@/lib/telegram";
import { checkInitData } from "@/lib/tg-auth";
import { markets } from "@/lib/odds";
import { today, type Letter } from "@/lib/letter";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { tinted } from "@/lib/palette";

export const runtime = "nodejs";

/* The Telegram Mini App's home: the player's pets with what the big-pet screen needs. Which pets:
   the ones this Telegram user follows with the bot (proved by Telegram's signed initData), the guest
   pet this browser holds, and a linked wallet's pets. Pet data is public; the signature only decides
   whose list it is. */

type Body = { initData?: string; ids?: string[]; account?: string };

export async function POST(req: Request) {
  // public data, but each call fans out to several chain views and store reads
  try {
    await rateLimit("tg-home", callerIp(req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const body = (((await req.json().catch(() => null)) ?? {}) as Body) ?? {};
  const user = checkInitData(typeof body.initData === "string" ? body.initData : "");
  const ids = new Set<string>((Array.isArray(body.ids) ? body.ids : []).filter((x) => typeof x === "string" && validPetId(x)).slice(0, 6));
  const chat = user ? await chatOf(String(user.id)).catch(() => null) : null;
  for (const id of chat?.pets ?? []) ids.add(id);
  if (typeof body.account === "string" && /^[a-z0-9._-]{2,64}$/.test(body.account)) for (const v of (await getPetsOf(body.account).catch(() => [])).slice(0, 6)) ids.add(v.id);

  const open = await markets(true).catch(() => []);
  const day = today();
  const pets = (
    await Promise.all(
      [...ids].slice(0, 8).map(async (id) => {
        const v = await getPetView(id).catch(() => null);
        if (!v) return null;
        const pet = fromView(v);
        // letters are private: a line from one only for a pet this verified Telegram user owns (lib/telegram.ts)
        const mine = chat ? await chatOwns(chat, id) : false;
        const [st, letter] = await Promise.all([streakOfPet(id).catch(() => null), mine ? getDoc<Letter>(`misc-letter-${id}-${day}`).catch(() => null) : Promise.resolve(null)]);
        const riddle = open.find((m) => m.kind.kind === "riddle" && m.kind.pet === id && m.kind.day === day);
        // a line from today's letter for the speech bubble: the first real sentence, not the greeting
        const line = letter?.text?.split(/(?<=[.!?])\s+/).find((x) => x.length > 24 && !/^(hi|hello|hey|dear|greetings?)\b/i.test(x))?.slice(0, 96) ?? null;
        return {
          id: pet.id,
          name: pet.name,
          species: pet.species,
          level: pet.level,
          xp: pet.xp,
          xpToNext: pet.xpToNext,
          kibble: pet.kibble,
          mood: pet.mood,
          savingsNear: pet.savingsNear ?? 0,
          // the cut-out (no background) when it is content, so it stands on the stage; its mood render otherwise
          img: pet.mood === "content" ? (pet.looks?.dye ? cutoutFor(pet.species, outfitSlug(pet.looks ?? {}, shownItem(pet.outfit))) : tinted(cutoutFor(pet.species, outfitSlug(pet.looks ?? {}, shownItem(pet.outfit))), pet.species, pet.palette)) : renderFor(pet),
          streak: st?.streak ?? 0,
          week: st?.week.map((d) => d.state) ?? [],
          next: st?.next ? { name: st.next.name, left: st.next.left } : null,
          friends: st?.friends.feeders.length ?? 0,
          line,
          riddle: riddle ? { id: riddle.id, yes: Math.round((riddle.prices[0] ?? 0) / 1e4) } : null,
        };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => Boolean(x));
  return NextResponse.json({ user: user ? { id: user.id, name: user.first_name ?? "" } : null, pets }, { headers: { "Cache-Control": "no-store" } });
}
