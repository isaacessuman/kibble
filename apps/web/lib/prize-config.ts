import "server-only";
import { getDoc, putDoc } from "./db";

/* The Sunday prize (Isaac, 1 Nov): XP only by default (the champion 40 XP, the finalist 15), with a NEAR
   prize the admin can turn on from the control room and size, up to the pets contract's cap per award
   (0.05 NEAR, `award`). A week pays what was set when its bracket started (lib/tournament.ts keeps it on the week's record). */

export const PRIZE_CAP = 50_000_000_000_000_000_000_000n; // 0.05 NEAR, the contract's cap per award
const KEY = "misc-config-sunday-prize";
export type PrizeSetting = { yocto: string; at?: number; by?: string };

/** The NEAR the Sunday champion gets, in yocto ("0": XP only), written plainly ("00" reads as "0"). A read
    is tried twice; one that still fails counts as XP only. */
export async function sundayPrize(): Promise<string> {
  const s = await getDoc<PrizeSetting>(KEY).catch(() => getDoc<PrizeSetting>(KEY)).catch(() => null);
  return s && validPrize(s.yocto) ? BigInt(s.yocto).toString() : "0";
}

/** 0 to the cap, in whole thousandths of a NEAR. */
export function validPrize(yocto: string): boolean {
  if (!/^\d{1,30}$/.test(yocto)) return false;
  const v = BigInt(yocto);
  return v >= 0n && v <= PRIZE_CAP && v % 10n ** 21n === 0n;
}

export async function setSundayPrize(yocto: string, by: string): Promise<void> {
  if (!validPrize(yocto)) throw new Error("The prize is 0 to 0.05 NEAR, in steps of 0.001");
  await putDoc(KEY, "misc", { yocto: BigInt(yocto).toString(), at: Date.now(), by } satisfies PrizeSetting);
}
