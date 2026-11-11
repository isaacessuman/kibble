/* Errands (Isaac, 2 Nov): chores a pet does for its owner with its own money. This file is the pure part,
   safe on the client: the kinds, how a sentence becomes an errand, and the plan the owner approves. Every
   number on the approval card comes from here (the contract's rules and the live balances), never from
   the model's words. The server (lib/errands.ts) prepares, verifies and records; the pet only explains. */

export type ErrandKind = "save" | "unsave" | "cashout" | "pocket_swap" | "gift" | "sunday";
/** One contract call the owner signs exactly as planned. Deposit and gas in yocto / gas units as strings. */
export type PlannedCall = { contract: "pets"; method: string; args: Record<string, unknown>; deposit: string; gas: string };
export type Plan = {
  kind: ErrandKind;
  title: string;
  /** receipt rows: label, value */
  rows: Array<[string, string]>;
  /** the NEAR that moves, for the owner's eye */
  amountNear: number;
  call?: PlannedCall;
  /** a pocket errand moves USDC on Base through NEAR Intents instead of one NEAR call */
  pocket?: { amountUsdc: string };
  warnings: string[];
  /** the facts the pet may say, in one line (lib/brain.ts explainErrand) */
  facts: string;
};
export type Purse = { petName: string; bowlNear: number; /** food locked for the first month of a sponsored pet: not for saving or gifting */ lockedNear?: number; jarNear: number; pocketUsdc: number; owner: string; isGuest: boolean; rate: number; thoughtNear: number; /** pets v18 is on mainnet: gifts, Sundays, guest signing */ v18?: boolean };

export const NEAR_YOCTO = 10n ** 24n;
/** the jar's own rules (contracts/pets/src/savings.rs): a new jar starts at 1 NEAR, 0.1 NEAR on top of one */
export const MIN_JAR = 1;
export const MIN_SAVE = 0.1;
/** what stays in the bowl so the pet can still think and pay storage */
export const KEEP = 0.002;
export const MAX_POCKET_USDC = 50;

export const toYocto = (near: number) => (BigInt(Math.round(near * 1e6)) * 10n ** 18n).toString();
export const fmt = (n: number, d = 2) => n.toFixed(d).replace(/\.?0+$/, "") || "0";
const r2 = (n: number) => Math.floor(n * 100) / 100;

/** The errands a pet can run today, in the order the page suggests them. Kinds that need pets v18 are marked. */
export const ERRANDS: Array<{ kind: ErrandKind; label: string; hint: string; needs?: "v18" }> = [
  { kind: "save", label: "Save half my kibble", hint: "into the jar, where it earns" },
  { kind: "unsave", label: "Top up the bowl from the jar", hint: "savings back into the bowl" },
  { kind: "cashout", label: "Cash out 1 NEAR to me", hint: "from the jar to your wallet" },
  { kind: "pocket_swap", label: "Swap the pocket USDC into the bowl", hint: "USDC on Base → NEAR, via NEAR Intents" },
  { kind: "gift", label: "Feed a friend from the bowl", hint: "0.01 NEAR or more, up to 1 NEAR a day", needs: "v18" },
  { kind: "sunday", label: "Sit out Sundays", hint: "recorded on chain; the Competitions switch is what leaves the field", needs: "v18" },
];

/** A sentence to the pet, read as an errand. Returns null when it is just talk. */
export function parseErrand(text: string, p: Purse): { kind: ErrandKind; args: Record<string, unknown> } | null {
  const t = text.toLowerCase().replace(/,/g, "");
  const num = (m: RegExpMatchArray | null) => (m ? Number(m[1]) : NaN);
  if (/\b(swap|move|convert)\b.*\b(usdc|pocket)\b|\bpocket\b.*\b(into|to)\b.*\bbowl\b/.test(t)) {
    const n = num(t.match(/(\d+(?:\.\d+)?)\s*(?:usdc|\$)/)) || num(t.match(/\$\s*(\d+(?:\.\d+)?)/));
    return { kind: "pocket_swap", args: { amountUsdc: Number.isFinite(n) && n > 0 ? String(n) : String(Math.min(MAX_POCKET_USDC, r2(p.pocketUsdc))) } };
  }
  if (/\bcash\s?out\b|\bwithdraw\b.*\b(to me|wallet)\b|\bsend\b.*\bto (me|my wallet)\b/.test(t)) {
    const n = num(t.match(/(\d+(?:\.\d+)?)\s*near/)) || num(t.match(/(\d+(?:\.\d+)?)/));
    return { kind: "cashout", args: { amount: Number.isFinite(n) && n > 0 ? n : Math.min(1, p.jarNear) } };
  }
  if (/\b(top ?up|refill|fill)\b.*\bbowl\b|\bfrom the jar\b|\bunsave\b|\bjar\b.*\b(into|to)\b.*\bbowl\b/.test(t)) {
    const n = num(t.match(/(\d+(?:\.\d+)?)\s*near/));
    return { kind: "unsave", args: { amount: Number.isFinite(n) && n > 0 ? n : Math.min(p.jarNear, Math.max(MIN_SAVE, r2(p.jarNear / 2))) } };
  }
  if (/\bsave\b|\binto the jar\b|\bstake\b|\bput\b.*\bjar\b/.test(t)) {
    const half = /\bhalf\b/.test(t), all = /\b(all|everything)\b/.test(t);
    const n = num(t.match(/(\d+(?:\.\d+)?)\s*near/));
    const amount = Number.isFinite(n) && n > 0 ? n : all ? r2(p.bowlNear - KEEP) : half ? r2(p.bowlNear / 2) : r2(p.bowlNear / 2);
    return { kind: "save", args: { amount } };
  }
  const gift = t.match(/\b(?:feed|give|send)\s+([a-z0-9' -]{2,24}?)\s+(\d+(?:\.\d+)?)\s*(?:near)?\b/) ?? t.match(/\b(?:feed|give)\s+(\d+(?:\.\d+)?)\s*(?:near)?\s+to\s+([a-z0-9' -]{2,24})\b/);
  if (gift) {
    const name = /^\d/.test(gift[1]) ? gift[2] : gift[1];
    const amount = Number(/^\d/.test(gift[1]) ? gift[1] : gift[2]);
    return { kind: "gift", args: { to: name.trim(), amount } };
  }
  if (/\bsunday\b/.test(t)) return { kind: "sunday", args: {} };
  return null;
}

/** The plan the owner sees and signs. Returns a plan or the reason there is none. */
export function planErrand(kind: ErrandKind, args: Record<string, unknown>, p: Purse): Plan | { error: string } {
  const thoughts = (near: number) => Math.floor(near / p.thoughtNear);
  const yearly = (near: number) => near * p.rate;
  if (kind === "save") {
    const amount = r2(Number(args.amount));
    const max = r2(p.bowlNear - (p.lockedNear ?? 0) - KEEP);
    const min = p.jarNear > 0 ? MIN_SAVE : MIN_JAR;
    if (!(amount > 0)) return { error: "Say how much to save." };
    if (amount > max) return { error: p.lockedNear ? `${p.petName} has ${fmt(p.bowlNear)} NEAR, ${fmt(p.lockedNear)} of it locked as its first month's food; up to ${fmt(Math.max(0, max))} can go in the jar.` : `${p.petName} has ${fmt(p.bowlNear)} NEAR in the bowl; up to ${fmt(max)} can go in the jar.` };
    if (amount < min) return { error: p.jarNear > 0 ? `The jar takes at least ${MIN_SAVE} NEAR at a time.` : `A new jar starts at ${MIN_JAR} NEAR.` };
    if (p.isGuest && !p.v18) return { error: "Couldn't read the pet's contract just now, so a guest key can't sign this yet. Try again in a minute, or link a wallet on the pet's page." };
    const left = r2(p.bowlNear - amount);
    return {
      kind, title: `Save ${fmt(amount)} NEAR to the jar`, amountNear: amount,
      rows: [["From", `${p.petName}'s bowl (${fmt(p.bowlNear)} NEAR)`], ["Stays for thoughts", `${fmt(left)} NEAR ≈ ${thoughts(left)} thoughts`], ["Earns about", `${fmt(p.rate * 100, 1)}% a year ≈ ${fmt(yearly(amount), 3)} NEAR`], ["Undo", "takes about 2 days (about 4 if a payout is under way)"], ["Signature", p.isGuest ? "one, with your guest key" : "one, from the owner's wallet"]],
      call: { contract: "pets", method: "save", args: { pet_id: "", amount: toYocto(amount) }, deposit: p.isGuest ? "0" : "1", gas: "100000000000000" },
      warnings: left < 0.05 ? [`${p.petName} would have under 0.05 NEAR left for thoughts.`] : [],
      facts: `${fmt(amount)} NEAR goes from the bowl into the jar; ${fmt(left)} NEAR stays, about ${thoughts(left)} thoughts; the jar earns about ${fmt(p.rate * 100, 1)}% a year, roughly ${fmt(yearly(amount), 3)} NEAR by next year; taking it out again takes about two days.`,
    };
  }
  if (kind === "unsave" || kind === "cashout") {
    let amount = r2(Number(args.amount));
    if (!(amount > 0)) return { error: "Say how much." };
    if (amount > p.jarNear + 1e-9) return { error: `The jar holds ${fmt(p.jarNear)} NEAR.` };
    const all = amount >= p.jarNear - 1e-6;
    if (all) amount = p.jarNear;
    const after = all ? 0 : r2(p.jarNear - amount);
    if (after > 1e-9 && after < MIN_JAR) return { error: `A jar keeps at least ${MIN_JAR} NEAR, or empties: take ${fmt(p.jarNear)} or leave ${MIN_JAR}.` };
    const toWallet = kind === "cashout";
    if (p.isGuest && toWallet) return { error: "A guest account can't cash out: the NEAR would be stuck on the guest key. Link a wallet on the pet's page, then cash out to it." };
    if (p.isGuest && !p.v18) return { error: "Couldn't read the pet's contract just now, so a guest key can't sign this yet. Try again in a minute." };
    return {
      kind, title: toWallet ? `Cash out ${fmt(amount)} NEAR to ${p.owner}` : `Top up the bowl with ${fmt(amount)} NEAR from the jar`, amountNear: amount,
      rows: [["From", `${p.petName}'s jar (${fmt(p.jarNear)} NEAR)`], ["To", toWallet ? p.owner : `${p.petName}'s bowl`], ["Arrives", "in about 2 days, when the stake is released (about 4 if a payout is under way)"], ["Left in the jar", `${fmt(after)} NEAR`], ["Signature", p.isGuest ? "one, with your guest key" : "one, from the owner's wallet"]],
      call: { contract: "pets", method: "unsave", args: { pet_id: "", amount: all ? "ALL" : toYocto(amount), to_wallet: toWallet }, deposit: p.isGuest ? "0" : "1", gas: "30000000000000" },
      warnings: [],
      facts: `${fmt(amount)} NEAR leaves the jar for ${toWallet ? "the owner's wallet" : "the bowl"}; it lands in about two days; ${fmt(after)} NEAR stays saved.`,
    };
  }
  if (kind === "pocket_swap") {
    const amount = Number(args.amountUsdc);
    if (!(amount > 0) || !/^\d+(\.\d{1,6})?$/.test(String(args.amountUsdc))) return { error: "Say how much USDC to swap." };
    if (amount > p.pocketUsdc + 1e-9) return { error: `The pocket holds ${fmt(p.pocketUsdc)} USDC.` };
    if (amount > MAX_POCKET_USDC) return { error: `Up to ${MAX_POCKET_USDC} USDC per errand.` };
    if (amount < 1) return { error: "1-Click needs at least about 1 USDC on Base." };
    if (p.isGuest) return { error: "A pocket errand needs the owner's wallet: it signs the Base transaction through the pet." };
    return {
      kind, title: `Swap ${fmt(amount)} USDC from the pocket into the bowl`, amountNear: 0,
      rows: [["From", `${p.petName}'s pocket on Base (${fmt(p.pocketUsdc)} USDC)`], ["Through", "NEAR Intents (1-Click): USDC on Base → NEAR"], ["Lands in", `${p.petName}'s bowl, usually within a minute of the Base transaction`], ["Fees", "1-Click's fee and Kibble's 2% on the quote, then the 2% feed fee"], ["Gas", "a little ETH from the pocket"], ["Signature", "one: the wallet asks the pet's pocket to sign on Base"]],
      pocket: { amountUsdc: String(args.amountUsdc) },
      warnings: [],
      facts: `${fmt(amount)} USDC leaves the pet's Base pocket, NEAR Intents swaps it to NEAR and it lands in the bowl within about a minute; the quote shows the exact NEAR after fees.`,
    };
  }
  if (kind === "gift") {
    if (!p.v18) return { error: "Couldn't read the pet's contract just now. Try again in a minute." };
    const amount = r2(Number(args.amount));
    const to = String(args.toName ?? args.to ?? "").trim();
    if (!to) return { error: "Say who to feed." };
    if (!(amount >= 0.01)) return { error: "A gift is at least 0.01 NEAR." };
    const room = Number(args.roomNear ?? 1);
    if (amount > room + 1e-9) return { error: room < 1 ? `${p.petName} can gift ${fmt(room)} NEAR more today (1 NEAR a day).` : "Up to 1 NEAR a day in gifts." };
    const left = r2(p.bowlNear - amount);
    if (left < (p.lockedNear ?? 0) + 0.001) return { error: p.lockedNear ? `${p.petName} has ${fmt(p.bowlNear)} NEAR, ${fmt(p.lockedNear)} of it locked as its first month's food; it can gift up to ${fmt(Math.max(0, r2(p.bowlNear - p.lockedNear - 0.001)))}.` : `${p.petName} has ${fmt(p.bowlNear)} NEAR; it keeps a little for itself.` };
    return {
      kind, title: `Feed ${to} ${fmt(amount)} NEAR from the bowl`, amountNear: amount,
      rows: [["From", `${p.petName}'s bowl (${fmt(p.bowlNear)} NEAR)`], ["To", `${to}'s bowl, less the usual 2% feed fee`], ["Stays for thoughts", `${fmt(left)} NEAR ≈ ${thoughts(left)} thoughts`], ["Limit", "1 NEAR a day in gifts"], ["Signature", p.isGuest ? "one, with your guest key" : "one, from the owner's wallet"]],
      call: { contract: "pets", method: "gift_from_bowl", args: { pet_id: "", to_pet: String(args.toId ?? ""), amount: toYocto(amount) }, deposit: p.isGuest ? "0" : "1", gas: "60000000000000" },
      warnings: [],
      facts: `${fmt(amount)} NEAR goes from the bowl into ${to}'s bowl as food (2% feed fee); ${fmt(left)} NEAR stays, about ${thoughts(left)} thoughts; gifts are capped at 1 NEAR a day.`,
    };
  }
  if (kind === "sunday") {
    if (!p.v18) return { error: "Couldn't read the pet's contract just now. Try again in a minute." };
    const optOut = args.optOut !== false;
    return {
      kind, title: optOut ? "Sit out Sundays" : "Back in for Sundays", amountNear: 0,
      rows: [["What changes", optOut ? "recorded on chain; the Competitions switch is what leaves the field" : "the note on chain is cleared"], ["Money", "none moves"], ["Signature", p.isGuest ? "one, with your guest key" : "one, from the owner's wallet"]],
      call: { contract: "pets", method: "set_orders", args: { pet_id: "", orders: args.orders ?? null }, deposit: p.isGuest ? "0" : "1", gas: "60000000000000" },
      warnings: [],
      facts: optOut ? "the pet is marked out of the Sunday field; no money moves; the rules it already has stay as they are" : "the pet is back in the Sunday field; no money moves",
    };
  }
  return { error: "Not an errand I know." };
}
