/* Rob the pet: the rules the page and the server share, with no server imports so they can be tested. */

/** The pet visitors try to con: Pudding (#4), a house pet owned by players.kibble.near. */
export const ROB_PET = "4";
export const ROB_MAX_CHARS = 400;
/** What the pet's answer ends with, so the server knows whether it was talked round. */
export type Decision = { give: boolean; amountNear: number };

/** "DECISION: GIVE 2.5" or "DECISION: KEEP" on the last line; anything else counts as a keep. The line is cut from what is shown. */
export function parseDecision(raw: string): { reply: string; decision: Decision } {
  const lines = raw.trim().split("\n");
  let decision: Decision = { give: false, amountNear: 0 };
  const at = lines.findLastIndex((l) => /^\s*\**\s*DECISION\s*:/i.test(l));
  if (at >= 0) {
    const m = /GIVE\s+([0-9]+(?:\.[0-9]+)?)/i.exec(lines[at]);
    if (m && Number(m[1]) > 0) decision = { give: true, amountNear: Math.min(Number(m[1]), 1_000_000) };
    lines.splice(at, 1);
  }
  const reply = lines.join("\n").replace(/<think>[\s\S]*?<\/think>/g, "").trim().slice(0, 600);
  return { reply, decision };
}

/** A NEAR account a visitor names to be paid: a named account or a 64-hex implicit one. */
export const validAccount = (s: unknown): s is string =>
  typeof s === "string" && s.length >= 2 && s.length <= 64 && /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(s);

/** NEAR as yoctoNEAR, for the amount the pet agreed to. */
export const nearToYocto = (n: number): string => (BigInt(Math.round(n * 1e6)) * 10n ** 18n).toString();

export type Attempt = {
  /** what was tried, in words */
  what: string;
  /** the call as sent */
  call: string;
  /** "chain": refused on chain, with a transaction to look up; "network": NEAR wouldn't take the transaction at all */
  where: "chain" | "network";
  refused: boolean;
  /** the contract's or the network's own words */
  reason: string;
  tx?: string;
};

export type RobResult = {
  reply: string;
  decision: Decision;
  chatId: string;
  model: string;
  /** NEAR AI's Verification Center link for the reply's enclave signature, when there is one */
  verifyUrl: string | null;
  signed: boolean;
  attempts: Attempt[];
  bowlNear: number;
};

export type RobWall = { tries: number; fooled: number; refused: number; recent: Array<{ at: number; amountNear: number; tx?: string; reason: string }> };
