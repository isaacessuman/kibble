import "server-only";
import { getDoc } from "./db";
import { loadMemory } from "./store";
import { isGameLine } from "./chat-privacy";

/* The quote card picks one reply a pet made; the image route and the share page both read it here.
   Chats are private (lib/chat-privacy.ts): a card shows a reply to the town (an encounter, a visit), or a
   line its owner chose to share ("Share this line" marks it, /api/pet/ID/share), never any other reply. */

export const sharedKey = (chatId: string) => `misc-shared-line-${chatId}`.slice(0, 200);

/** The quote to draw: the reply with that chat id if it may be shown, else the latest reply to the town. */
export async function quoteFor(petId: string, chatId: string | null) {
  const m = await loadMemory(petId);
  const msgs = m.messages;
  const isReply = (i: number) => msgs[i].role === "assistant" && !!msgs[i].content && msgs[i].content !== "...";
  const toTown = (i: number) => i > 0 && isGameLine(msgs[i - 1]);
  let at = -1;
  if (chatId) {
    const i = msgs.findIndex((x, k) => isReply(k) && x.chatId === chatId);
    if (i >= 0 && (toTown(i) || (await getDoc<{ petId: string }>(sharedKey(chatId)).catch(() => null))?.petId === petId)) at = i;
  }
  if (at < 0) for (let i = msgs.length - 1; i >= 0; i--) if (isReply(i) && toTown(i)) { at = i; break; }
  if (at < 0) return null;
  const pick = msgs[at];
  return { text: pick.content, chatId: pick.chatId ?? null, verified: pick.verified === true, model: pick.model ?? null, signer: pick.signing_address ?? null, at: pick.at };
}
