/* How much of a pet's bowl it can stake in a duel, as the pets contract counts it in lock_stake_for (10 Nov:
   Judge challenged Paa Kofi, a free guest adoption whose whole 0.2 NEAR is sponsored food, for eating only;
   every accept then failed with "stake not locked"). The contract has no view for it, so this reads the two
   lock maps from its storage: `Sponsored` (pet → (amount, until), food a sponsor put in at mint) and `Gifts`
   (pet → [(amount, until)], Telegram Stars and other gifted food). Locked food is balance minus the free part:
   free = balance − min(balance, Σ live locks), a lock being live while it is above zero and not yet past `until`. */

/** The pets contract's StorageKey discriminants (contracts/pets/src/lib.rs, enum StorageKey; borsh, one byte). */
export const SPONSORED_KEY = 29;
export const GIFTS_KEY = 32;

/** A near-sdk store::LookupMap key for a String id: the prefix byte, then borsh (u32 LE length, the bytes). */
export function mapKey(prefix: number, id: string): Uint8Array {
  const b = new TextEncoder().encode(id);
  const out = new Uint8Array(5 + b.length);
  out[0] = prefix;
  new DataView(out.buffer).setUint32(1, b.length, true);
  out.set(b, 5);
  return out;
}

const u128 = (v: DataView, at: number) => v.getBigUint64(at, true) + (v.getBigUint64(at + 8, true) << 64n);
/** borsh (u128, u64) */
export function decodeLock(bytes: Uint8Array): [bigint, bigint] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [u128(v, 0), v.getBigUint64(16, true)];
}
/** borsh Vec<(u128, u64)> */
export function decodeLocks(bytes: Uint8Array): Array<[bigint, bigint]> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint32(0, true);
  return Array.from({ length: n }, (_, i) => [u128(v, 4 + i * 24), v.getBigUint64(4 + i * 24 + 16, true)] as [bigint, bigint]);
}

/** The part of a bowl the contract lets a stake take: balance less its live food locks (lock_stake_for's `free`). */
export function freeFood(balance: bigint, locks: Array<[bigint, bigint]>, nowNs: bigint): bigint {
  const locked = locks.filter(([a, until]) => a > 0n && nowNs < until).reduce((s, [a]) => s + a, 0n);
  return balance - (locked < balance ? locked : balance);
}
