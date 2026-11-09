# Breeding: the pre-build sketch (21 Oct)

> Historical. Breeding shipped on 22 Oct as pets v7; the record of what was deployed is `docs/DEPLOY-V7.md` and the code is `contracts/pets/src/lib.rs` (constants `BREED_FEE_BPS`, `BREED_COOLDOWN`, `BREED_MIN_LEVEL`; views `family_of(pet_id)` and `studs(from_index, limit)`; guests may `set_stud_fee`, breeding itself needs a wallet). Names and fields below are the sketch, not the contract. What shipped differs in its numbers: 10% of the stud fee to the treasury (not 5%), a 2-day rest for both parents (not 7), level 2 for both, 20 XP to each parent, and the breeder attaches the stud fee plus the full mint fee (0.3 NEAR) and the first bowl (at least 0.2 NEAR), naming the fee it expects (`expected_fee`) so the stud's owner can't raise it mid-sale. The inheritance odds below (5/25/50, a comet 1 in 100, a fresh personality 1 in 5) are what the contract rolls: from pets v18.2 (3 Nov) each roll is unbiased, so they come out at exactly those weights.

Design agreed 21 Oct (BUILD-PLAN November item 11, economics in ECONOMICS.md). This is the shape of the code, written before the build window so the November work is typing, not deciding. Written before the build; what shipped is in the note above.

## Rules (from the plan)

- No gender. Any two pets of **different owners**, both awake (balance > 0, not retired), both **level 2 or higher**.
- The lending owner lists their pet "open to breeding" with a **stud fee**. The proposing owner picks it and pays stud fee + 0.3 NEAR (0.1 mint fee to the treasury, 0.2 into the child's bowl). The proposer keeps the child.
- Stud fee goes **into the lent pet's bowl**, minus a 5% fee to the treasury (`breed_fee_bps = 500`).
- **7-day cooldown** per pet after a birth (both parents).
- Child: species from one parent at random, palette from one parent at random; personality from one parent with a 1-in-5 chance of a fresh roll; rare trait 25% if one parent has one, 50% if both, else 5%; a **birth-only 1-in-100 trait that never inherits** (`Trait::Comet`, a small shooting-star mark: a sixth trait slug `comet`, art needed).
- Child born with "family stories": the app summarises both parents' diaries into the child's first summary (off chain, in `lib/brain.ts`, same fold prompt with a "you were just born to X and Y" frame).
- Parents recorded on chain. The pet page shows a family tree; postcards say "child of X and Y".

## Contract changes (`contracts/pets`)

Everything lives in the pets contract. The arena is not involved: breeding moves no escrow, only one deposit and one bowl credit.

### State

```rust
pub struct Pet {
    // ...existing fields...
    pub parents: Option<(PetId, PetId)>,   // (stud, proposer's pet); None for adopted pets
    pub last_bred_at: u64,                  // 0 if never; both parents set at birth
    pub stud_fee: Option<u128>,             // Some(fee) while listed open to breeding
    pub children: u32,                      // counter for the family tree and postcards
}

pub struct Config {
    // ...existing fields...
    pub breed_fee_bps: u16,                 // 500
    pub breed_cooldown_ns: u64,             // 7 days
    pub breed_min_level: u32,               // 2
}
```

`Trait` gains `Comet`. `Pet::roll` is untouched; a new `Pet::from_parents(name, seed, a: &Pet, b: &Pet, balance, now)` does the inheritance rolls using bytes 0..5 of `random_seed`.

### Migration

Same pattern as `migrate_v3`: a `ContractV3` snapshot of the current struct, `#[init(ignore_state)] migrate_v4()` that copies every field and sets the new config values; `Pet` gets `#[serde(default)]` on the four new fields so existing pets deserialize with `parents: None, last_bred_at: 0, stud_fee: None, children: 0` without rewriting the map. Deploy with `near deploy pets.kibble.near ... --initFunction migrate_v4 --initArgs '{}'` from kibble.near, like v3 on 21 Oct.

### Calls

| Call | Who | Deposit | Does |
| --- | --- | --- | --- |
| `set_stud_fee(pet_id, fee: Option<U128>)` | pet owner (wallet or guest key; add to the guest key method list on new accounts) | none | Lists or unlists. Requires level ≥ 2, awake. `None` unlists. |
| `breed(stud_id, pet_id, name)` | owner of `pet_id` | ≥ stud_fee + mint_fee + min_food | Checks: different owners; both awake; both level ≥ 2; stud listed; both past cooldown; name 2–24 chars. Then: treasury += mint_fee + stud_fee × 5%; stud.balance += stud_fee × 95%; child minted to the caller with balance = deposit − mint_fee − stud_fee; `parents = Some((stud_id, pet_id))`; both parents `last_bred_at = now`, `children += 1`; event `breed` with child view and both parent ids. Refuses if the deposit is short; never refunds silently. |
| `family(pet_id)` (view) | anyone | | `{ parents, children: Vec<PetId>, siblings... }` — children found by scanning `pets` is O(n); keep a `children_of: LookupMap<PetId, Vec<PetId>>` instead, written at birth. |
| `studs(limit)` (view) | anyone | | Listed pets with fee, for the wardrobe-style "breeding board" page. Needs `pets` iterable (it is: `IterableMap`). |

XP: both parents gain 20 XP at a birth (new `XP_BREED`), the child starts at level 1 like everyone.

### Inheritance rolls (`from_parents`)

```text
b0 % 2       → species from a or b
b1 % 2       → palette from a or b
b2 % 5 == 0  → fresh personality (weighted roll on b3), else b2 % 2 picks a parent's
trait:  p = both have one ? 50 : one has one ? 25 : 5   (percent, b4 % 100 < p)
        on hit: inherit the parent's trait (coin on b5 when both have different ones)
comet:  b5 % 100 == 0 and trait rolled None → Trait::Comet (birth-only, never inherited:
        a Comet parent counts as "no trait" for the inheritance roll)
```

### Tests to write (`cargo test`)

1. breed happy path: balances, treasury, parents, cooldown, children counters, event.
2. refuses same owner, asleep parent, level 1, unlisted stud, short deposit, within cooldown.
3. `migrate_v4` keeps every existing pet and reads `parents: None`.
4. inheritance distribution over 1,000 seeds: species and palette each ~50/50, personality fresh ~20%, trait rates within a few points of 5/25/50, Comet ~1%, Comet never inherited.

## App work (`apps/web`)

- `lib/near.ts`: `breed`, `setStudFee`, `family`, `studs` wrappers; the breed call goes through the wallet (`useWallet().call`) or the guest key once new guests get `set_stud_fee` and `breed` in their key's method list (existing guests cannot breed until they link a wallet; the pet page says so).
- `/breed` page: the breeding board (listed studs with fee, species, level, trait), pick one, pick your pet, name the child, pay. Then the birth moment: the child's device appears with "born to Pickle and Judge", family stories in the diary.
- Pet page: family card (parents and children as small sprites, linked). Postcard: "child of X and Y" line under the name when `parents` is set.
- Diary: `birth` event on the child ("I was born to X and Y"), `child` event on both parents.
- Admin: `breed_fee_bps` and cooldown in the config form.

## Open questions, decided here so November does not stall

- Guest pets and breeding: allowed as the **stud** (listing needs only the guest key) and as the **proposer** only through a linked wallet, because the 0.3 NEAR + fee deposit must come from somewhere the guest key cannot spend. Documented on the page.
- Naming the child: the proposer names it at the breed call (same validation as mint).
- A stud that falls asleep while listed: `breed` refuses ("the stud is asleep"); the listing stays and works again once fed.
