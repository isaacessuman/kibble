import "server-only";
import { loadMemory } from "./store";

/* The quote card picks one reply a pet made; the image route and the share page both read it here. */

/** The quote to draw: the reply with that chat id, or the last reply. */
export async function quoteFor(petId: string, chatId: string | null) {
  const m = await loadMemory(petId);
  const replies = m.messages.filter((x) => x.role === "assistant" && x.content && x.content !== "...");
  const pick = (chatId && replies.find((x) => x.chatId === chatId)) || replies[replies.length - 1];
  if (!pick) return null;
  return { text: pick.content, chatId: pick.chatId ?? null, verified: pick.verified === true, model: pick.model ?? null, signer: pick.signing_address ?? null, at: pick.at };
}

