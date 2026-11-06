//! Combat duels (rule 6, 5 Nov, Isaac: "make it combat duels"). Two pets fight it out turn by turn with
//! no one at the controls: each pet's moves come from what the pets contract records for it, read once
//! when the duel is pinned (level, species, personality, rare trait, mood), and every roll comes from one
//! 32-byte seed the arena draws on chain after betting closes. The fight is pure integer arithmetic, so the
//! app's replay (apps/web/lib/fight.ts, same rules, same numbers) plays exactly the fight the contract
//! settled: `digest` of its moves is in the `duel_fought` event, and the shared vectors in
//! src/fixtures/fight-vectors.json are checked by both test suites.
//!
//! Balance (the `balance_*` tests): two pets of one level win about half each; a pet whose style beats
//! the other's (Swift beats Power, Power beats Counter, Counter beats Swift) wins about 6 in 10; five
//! levels up wins about 7 in 10. Level helps a lot, and never settles a fight on its own.

use near_sdk::near;

/// A fight ends at the first knockout or after this many turns (then the pet with more of its health
/// left wins; exactly level, the seed decides). Fights almost always end by knockout well before.
pub const MAX_TURNS: u32 = 40;
/// Levels count up to 50 (the pets contract's cap).
pub const MAX_LEVEL: u32 = 50;

/// A pet as it fights: what the pets contract recorded when the duel was pinned.
#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fighter {
    pub level: u32,
    /// cat, pup, frog, owl, bot or blob
    pub species: String,
    /// the personality id (grumpy, hype, anxious, sage, sleepy, detective, poet, cheeky)
    pub mind: String,
    /// none, crown, halo, shades, sparkle or comet
    pub rare: String,
    /// content, hungry, sad or asleep
    pub mood: String,
    /// the owner's call before the bell: aggressive, balanced or defensive (anything else fights balanced)
    pub stance: String,
}

/// The rule sets a combat duel can be fought under (5 Nov, Isaac: "every pet at any level stands a
/// chance"), each one the way an established game handles levels in PvP:
/// - OPEN: levels count, softly. The weaker pet fights at most OPEN_GAP levels below the stronger (WoW's
///   PvP scaling: gear's edge is reduced, not removed), so a level 1 meets a level 40 as a level 37.
/// - FLAT: both pets fight at FLAT_LEVEL whatever their real levels (Pokemon VGC's auto-level to 50,
///   Guild Wars 2's structured PvP): only species, style, personality, trait, mood and stance matter.
/// - HANDICAP: FLAT, and the pet whose species loses the matchup carries extra health from HANDICAP_HP
///   (a handicap race: weights set so every runner has an equal chance). What is left to bet on is what
///   the handicapper does not weigh: personality, trait, mood and stance.
pub const OPEN: u8 = 0;
pub const FLAT: u8 = 1;
pub const HANDICAP: u8 = 2;
pub const OPEN_GAP: u32 = 3;
pub const FLAT_LEVEL: u32 = 25;
/// The species, in HANDICAP_HP's order.
pub const SPECIES: [&str; 6] = ["cat", "pup", "frog", "owl", "bot", "blob"];
/// HANDICAP_HP[i][j]: extra health, in % of its own, that a pet of species i carries against species j
/// (one of the two is always 0). Fitted by `calibrate_handicap` so that two FLAT pets of those species,
/// over every personality, win about half each. An unknown species carries none.
pub const HANDICAP_HP: [[u32; 6]; 6] = [
    // vs   cat pup frog owl bot blob
    /* cat  */ [0, 0, 0, 12, 12, 0],
    /* pup  */ [16, 0, 19, 0, 0, 0],
    /* frog */ [3, 0, 0, 13, 11, 0],
    /* owl  */ [0, 10, 0, 0, 0, 7],
    /* bot  */ [0, 21, 0, 5, 0, 9],
    /* blob */ [14, 7, 18, 0, 0, 0],
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Power,
    Swift,
    Counter,
}

/// Does style `a` beat style `b`? Swift outpaces Power, Power breaks Counter, Counter reads Swift.
pub fn beats(a: Style, b: Style) -> bool {
    matches!((a, b), (Style::Swift, Style::Power) | (Style::Power, Style::Counter) | (Style::Counter, Style::Swift))
}

/// What a species brings: health, attack, defence, speed, crit and dodge chances (in %), and its style.
struct Kind {
    hp: u32,
    atk: u32,
    def: u32,
    spd: u32,
    crit: u32,
    dodge: u32,
    style: Style,
}

fn kind(species: &str) -> Kind {
    match species {
        "cat" => Kind { hp: 0, atk: 3, def: 0, spd: 12, crit: 12, dodge: 9, style: Style::Swift },
        "frog" => Kind { hp: 10, atk: 1, def: 0, spd: 11, crit: 8, dodge: 12, style: Style::Swift },
        "pup" => Kind { hp: 14, atk: 3, def: 1, spd: 8, crit: 9, dodge: 6, style: Style::Power },
        "blob" => Kind { hp: 30, atk: 1, def: 2, spd: 5, crit: 8, dodge: 4, style: Style::Power },
        "owl" => Kind { hp: 6, atk: 2, def: 1, spd: 10, crit: 12, dodge: 8, style: Style::Counter },
        "bot" => Kind { hp: 16, atk: 2, def: 4, spd: 6, crit: 8, dodge: 5, style: Style::Counter },
        // an unknown species fights as a plain all-rounder
        _ => Kind { hp: 14, atk: 2, def: 2, spd: 8, crit: 8, dodge: 6, style: Style::Power },
    }
}

/// The moves, as the replay names them.
pub const STRIKE: u8 = 0;
pub const HEAVY: u8 = 1;
pub const GUARD: u8 = 2;
pub const SPECIAL: u8 = 3;
/// a sage's one heal
pub const MEND: u8 = 4;
/// an asleep pet's first turn, spent waking up
pub const WAKE: u8 = 5;
/// a poet's follow-up hit after a strike
pub const COMBO: u8 = 6;

/// How a move landed.
pub const HIT: u8 = 0;
pub const MISS: u8 = 1;
pub const CRIT: u8 = 2;
/// taken on a shield (shades' cool counter): no damage
pub const BLOCKED: u8 = 3;
/// a move that deals no damage (guard, mend, wake)
pub const NONE: u8 = 4;

/// One step of the fight, for the replay. `hp` is both pets' health after it.
#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Step {
    pub turn: u32,
    /// 0 is pet A, 1 is pet B
    pub actor: u8,
    pub mv: u8,
    pub outcome: u8,
    pub dmg: u32,
    pub hp: [u32; 2],
}

#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bout {
    /// 0: pet A won, 1: pet B won (a fight never ends level)
    pub winner: u8,
    /// true: by knockout; false: on health left at MAX_TURNS
    pub knockout: bool,
    pub turns: u32,
    pub max_hp: [u32; 2],
    pub steps: Vec<Step>,
    /// FNV-1a 64 of every step's numbers, 16 lowercase hex (`digest`)
    pub digest: String,
}

/// splitmix64, started from the seed's four 8-byte words (little-endian) folded in one at a time with a
/// multiply and a rotate, so every byte of the seed moves the state: small, fast, and the same in TypeScript.
struct Rng(u64);

impl Rng {
    fn new(seed: &[u8]) -> Self {
        let mut s = 0x243F_6A88_85A3_08D3u64;
        for chunk in seed.chunks(8).take(4) {
            let mut w = [0u8; 8];
            w[..chunk.len()].copy_from_slice(chunk);
            s = (s ^ u64::from_le_bytes(w)).wrapping_mul(0x9E37_79B9_7F4A_7C15).rotate_left(31);
        }
        Rng(s)
    }
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// 0..n (n >= 1)
    fn below(&mut self, n: u32) -> u32 {
        (self.next() % n as u64) as u32
    }
    /// true with `pct` in 100
    fn chance(&mut self, pct: u32) -> bool {
        self.below(100) < pct
    }
}

/// A fighter's numbers for one fight.
struct Side {
    max: u32,
    hp: u32,
    atk: u32,
    def: u32,
    spd: u32,
    crit: u32,
    dodge: u32,
    /// accuracy bonus (detective) and how much it lowers the other's accuracy (cheeky)
    acc: i32,
    jinx: i32,
    style: Style,
    mind: String,
    rare: String,
    mood: String,
    stance: String,
    meter: u32,
    mended: bool,
    shield: bool,
    guarding: bool,
}

fn side(f: &Fighter, level: u32, extra_hp: u32) -> Side {
    let l = level.clamp(1, MAX_LEVEL);
    let k = kind(&f.species);
    let base_hp = 160 + 3 * l + k.hp;
    let mut s = Side {
        max: base_hp + base_hp * extra_hp / 100,
        hp: 0,
        atk: 30 + l + k.atk,
        def: 10 + l / 2 + k.def,
        spd: k.spd + l / 10,
        crit: k.crit,
        dodge: k.dodge,
        acc: 0,
        jinx: 0,
        style: k.style,
        mind: f.mind.clone(),
        rare: f.rare.clone(),
        mood: f.mood.clone(),
        stance: f.stance.clone(),
        meter: 0,
        mended: false,
        shield: false,
        guarding: false,
    };
    match f.mind.as_str() {
        "hype" => s.crit += 7,
        "anxious" => s.dodge += 8,
        "detective" => s.acc = 5,
        "cheeky" => s.jinx = 5,
        _ => {}
    }
    match f.mood.as_str() {
        "content" => s.atk += s.atk / 20,
        "hungry" => s.atk -= s.atk * 8 / 100,
        "sad" => s.def -= s.def * 10 / 100,
        _ => {}
    }
    match f.stance.as_str() {
        // all in: hits harder, guards less well
        "aggressive" => {
            s.atk += s.atk * 4 / 100;
            s.def -= s.def * 15 / 100;
        }
        // braced: takes hits better, hits a little softer
        "defensive" => {
            s.def += s.def * 22 / 100;
            s.atk -= s.atk * 2 / 100;
        }
        _ => {}
    }
    s.hp = s.max;
    s
}

fn species_index(sp: &str) -> Option<usize> {
    SPECIES.iter().position(|x| *x == sp)
}

/// The levels both pets fight at under `mode`, and each one's extra health.
pub fn terms_for(a: &Fighter, b: &Fighter, mode: u8) -> ([u32; 2], [u32; 2]) {
    let (la, lb) = (a.level.clamp(1, MAX_LEVEL), b.level.clamp(1, MAX_LEVEL));
    match mode {
        FLAT | HANDICAP => {
            let extra = if mode == HANDICAP {
                match (species_index(&a.species), species_index(&b.species)) {
                    (Some(i), Some(j)) => [HANDICAP_HP[i][j], HANDICAP_HP[j][i]],
                    _ => [0, 0],
                }
            } else {
                [0, 0]
            };
            ([FLAT_LEVEL, FLAT_LEVEL], extra)
        }
        // OPEN (and anything unknown): the gap capped at OPEN_GAP
        _ => ([la.max(lb.saturating_sub(OPEN_GAP)), lb.max(la.saturating_sub(OPEN_GAP))], [0, 0]),
    }
}

/// Pick this turn's move: a special once the meter is full, a sage's mend when low, else weighted by
/// personality and how the fight is going.
fn choose(me: &Side, turn: u32, rng: &mut Rng) -> u8 {
    if turn == 1 && me.mood == "asleep" {
        return WAKE;
    }
    if me.meter >= 100 {
        return SPECIAL;
    }
    if me.mind == "sage" && !me.mended && me.hp * 100 < me.max * 35 {
        return MEND;
    }
    let (mut strike, mut heavy, mut guard) = (50u32, 25u32, 25u32);
    match me.stance.as_str() {
        "aggressive" => {
            heavy += 10;
            guard = guard.saturating_sub(10);
        }
        "defensive" => {
            guard += 15;
            heavy = heavy.saturating_sub(10);
        }
        _ => {}
    }
    match me.mind.as_str() {
        "grumpy" => heavy += 25,
        "hype" => strike += 20,
        "anxious" => guard += 25,
        "poet" => strike += 10,
        _ => {}
    }
    if me.hp * 100 < me.max * 30 {
        heavy += 20;
        guard = guard.saturating_sub(10);
    }
    let r = rng.below(strike + heavy + guard);
    if r < strike {
        STRIKE
    } else if r < strike + heavy {
        HEAVY
    } else {
        GUARD
    }
}

/// A special's power (% of attack), accuracy, and what else it does, by rare trait.
fn special(rare: &str) -> (u32, u32) {
    match rare {
        "crown" => (220, 90),
        "halo" => (110, 95),
        "shades" => (80, 95),
        "sparkle" => (190, 100),
        "comet" => (260, 85),
        _ => (200, 90),
    }
}

/// Fight! Pet A against pet B with this seed, under rule set `mode` (OPEN, FLAT or HANDICAP).
pub fn fight(a: &Fighter, b: &Fighter, seed: &[u8], mode: u8) -> Bout {
    let (levels, extra) = terms_for(a, b, mode);
    fight_with(a, b, seed, levels, extra)
}

/// The fight at these levels and extra health (`terms_for` gives them for a rule set).
fn fight_with(a: &Fighter, b: &Fighter, seed: &[u8], levels: [u32; 2], extra: [u32; 2]) -> Bout {
    let mut rng = Rng::new(seed);
    let mut s = [side(a, levels[0], extra[0]), side(b, levels[1], extra[1])];
    let mut steps: Vec<Step> = Vec::new();
    let mut turn = 0;
    let mut ko: Option<u8> = None;
    while turn < MAX_TURNS && ko.is_none() {
        turn += 1;
        let moves = [choose(&s[0], turn, &mut rng), choose(&s[1], turn, &mut rng)];
        // guards go up first, whoever is faster
        for i in 0..2 {
            s[i].guarding = moves[i] == GUARD;
            if moves[i] == GUARD {
                s[i].meter = (s[i].meter + 25).min(100);
                steps.push(Step { turn, actor: i as u8, mv: GUARD, outcome: NONE, dmg: 0, hp: [s[0].hp, s[1].hp] });
            }
        }
        // then the faster pet acts first (speed plus a small roll, ties by the seed)
        let ra = s[0].spd + rng.below(4);
        let rb = s[1].spd + rng.below(4);
        let first = if ra > rb { 0 } else if rb > ra { 1 } else { rng.below(2) as usize };
        for &i in &[first, 1 - first] {
            if moves[i] == GUARD {
                continue;
            }
            act(&mut s, i, moves[i], turn, &mut rng, &mut steps);
            if s[1 - i].hp == 0 {
                ko = Some(i as u8);
                break;
            }
        }
    }
    let winner = match ko {
        Some(w) => w,
        None => {
            // health left, as a share of each pet's own maximum
            let (pa, pb) = (s[0].hp as u64 * s[1].max as u64, s[1].hp as u64 * s[0].max as u64);
            if pa > pb { 0 } else if pb > pa { 1 } else { rng.below(2) as u8 }
        }
    };
    let digest = digest(&steps);
    Bout { winner, knockout: ko.is_some(), turns: turn, max_hp: [s[0].max, s[1].max], steps, digest }
}

fn act(s: &mut [Side; 2], i: usize, mv: u8, turn: u32, rng: &mut Rng, steps: &mut Vec<Step>) {
    let j = 1 - i;
    let hp = |s: &[Side; 2]| [s[0].hp, s[1].hp];
    match mv {
        WAKE => {
            steps.push(Step { turn, actor: i as u8, mv, outcome: NONE, dmg: 0, hp: hp(s) });
            return;
        }
        MEND => {
            s[i].mended = true;
            s[i].hp = (s[i].hp + s[i].max / 5).min(s[i].max);
            steps.push(Step { turn, actor: i as u8, mv, outcome: NONE, dmg: 0, hp: hp(s) });
            return;
        }
        _ => {}
    }
    let (power, acc) = match mv {
        STRIKE => (100, 95),
        HEAVY => (160, 75),
        _ => special(&s[i].rare),
    };
    if mv == SPECIAL {
        s[i].meter = 0;
        match s[i].rare.as_str() {
            "halo" => s[i].hp = (s[i].hp + s[i].max / 8).min(s[i].max),
            "shades" => s[i].shield = true,
            _ => {}
        }
    }
    hit(s, i, mv, power, acc, turn, rng, steps);
    // a poet's strike can roll on into a second, lighter hit
    if mv == STRIKE && s[i].mind == "poet" && s[j].hp > 0 && rng.chance(30) {
        hit(s, i, COMBO, 50, 95, turn, rng, steps);
    }
}

#[allow(clippy::too_many_arguments)]
fn hit(s: &mut [Side; 2], i: usize, mv: u8, power: u32, acc: u32, turn: u32, rng: &mut Rng, steps: &mut Vec<Step>) {
    let j = 1 - i;
    let adv = beats(s[i].style, s[j].style);
    // to hit: the move's accuracy, the attacker's eye, the target's jinx and dodge (a sure move never misses)
    // a Counter reads a Swift pet's moves: half its dodge
    let dodge = if adv && s[i].style == Style::Counter { s[j].dodge / 2 } else { s[j].dodge };
    let mut to_hit = acc as i32 + s[i].acc - s[j].jinx - dodge as i32 + if adv { 3 } else { 0 };
    if acc >= 100 {
        to_hit = 100;
    }
    let roll = rng.below(100) as i32;
    if roll >= to_hit.clamp(5, 100) {
        s[j].meter = (s[j].meter + 10).min(100);
        steps.push(Step { turn, actor: i as u8, mv, outcome: MISS, dmg: 0, hp: [s[0].hp, s[1].hp] });
        return;
    }
    if s[j].shield {
        s[j].shield = false;
        steps.push(Step { turn, actor: i as u8, mv, outcome: BLOCKED, dmg: 0, hp: [s[0].hp, s[1].hp] });
        return;
    }
    let crit = rng.chance(s[i].crit);
    let mut atk = s[i].atk as u64;
    // a sleepy pet starts slow and finishes strong
    if s[i].mind == "sleepy" {
        atk = if turn <= 2 { atk * 85 / 100 } else if turn >= 5 { atk * 120 / 100 } else { atk };
    }
    let mut dmg = atk * power as u64 / 100;
    dmg = dmg * 100 / (100 + 3 * s[j].def as u64);
    dmg = dmg * (70 + rng.below(61) as u64) / 100;
    if adv {
        dmg = dmg * 106 / 100;
    }
    if crit {
        dmg = dmg * 3 / 2;
    }
    // a guard halves a hit; a Power pet breaks a Counter's guard (it only takes a quarter off)
    if s[j].guarding {
        dmg = if adv && s[i].style == Style::Power { dmg * 3 / 4 } else { dmg / 2 };
    }
    let dmg = (dmg as u32).max(1);
    s[j].hp = s[j].hp.saturating_sub(dmg);
    s[i].meter = (s[i].meter + if mv == SPECIAL { 0 } else { 20 }).min(100);
    s[j].meter = (s[j].meter + 15).min(100);
    steps.push(Step { turn, actor: i as u8, mv, outcome: if crit { CRIT } else { HIT }, dmg, hp: [s[0].hp, s[1].hp] });
}

/// FNV-1a 64 over each step's turn, actor, move, outcome, damage and both healths (u32 little-endian).
pub fn digest(steps: &[Step]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |x: u32| {
        for b in x.to_le_bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    };
    for st in steps {
        eat(st.turn);
        eat(st.actor as u32);
        eat(st.mv as u32);
        eat(st.outcome as u32);
        eat(st.dmg);
        eat(st.hp[0]);
        eat(st.hp[1]);
    }
    format!("{:016x}", h)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pet(level: u32, species: &str, mind: &str, rare: &str, mood: &str) -> Fighter {
        Fighter { level, species: species.into(), mind: mind.into(), rare: rare.into(), mood: mood.into(), stance: "balanced".into() }
    }
    fn seed(n: u64) -> Vec<u8> {
        let mut r = Rng(n.wrapping_mul(0x2545_F491_4F6C_DD1D) ^ 0x1234_5678);
        (0..4).flat_map(|_| r.next().to_le_bytes()).collect()
    }
    const MINDS: [&str; 8] = ["grumpy", "hype", "anxious", "sage", "sleepy", "detective", "poet", "cheeky"];
    const STANCES: [&str; 3] = ["aggressive", "balanced", "defensive"];
    /// pet A's win rate over `n` fights, each with its own seed, both sides' personalities cycling through
    /// all 64 pairings, and A and B swapped every other fight so being pet A can't matter
    fn rate_of(a: &Fighter, b: &Fighter, n: u64, mode: u8) -> f64 {
        let mut wins = 0;
        for k in 0..n {
            let (mut x, mut y) = (a.clone(), b.clone());
            x.mind = MINDS[(k / 2 % 8) as usize].into();
            y.mind = MINDS[(k / 16 % 8) as usize].into();
            wins += if k % 2 == 0 { (fight(&x, &y, &seed(k), mode).winner == 0) as u32 } else { (fight(&y, &x, &seed(k), mode).winner == 1) as u32 };
        }
        wins as f64 / n as f64
    }
    fn rate(a: (u32, &str), b: (u32, &str), n: u64, mode: u8) -> f64 {
        rate_of(&pet(a.0, a.1, "poet", "none", "content"), &pet(b.0, b.1, "poet", "none", "content"), n, mode)
    }
    const LEVELS: [u32; 7] = [1, 3, 8, 15, 25, 40, 50];

    #[test]
    fn same_seed_same_fight() {
        let (a, b) = (pet(7, "cat", "hype", "crown", "content"), pet(8, "blob", "sage", "none", "hungry"));
        for mode in [OPEN, FLAT, HANDICAP] {
            let (x, y) = (fight(&a, &b, &seed(1), mode), fight(&a, &b, &seed(1), mode));
            assert_eq!(x, y);
            assert_ne!(fight(&a, &b, &seed(2), mode).digest, x.digest);
            assert_eq!(digest(&x.steps), x.digest);
        }
    }

    #[test]
    fn a_fight_ends_and_names_a_winner() {
        for k in 0..300 {
            let a = pet(1 + (k % 50) as u32, SPECIES[(k % 6) as usize], MINDS[(k % 8) as usize], "none", "content");
            let b = pet(1 + ((k * 7) % 50) as u32, SPECIES[((k / 6) % 6) as usize], MINDS[((k / 8) % 8) as usize], "comet", "sad");
            let f = fight(&a, &b, &seed(k), (k % 3) as u8);
            assert!(f.winner <= 1 && f.turns <= MAX_TURNS);
            if f.knockout {
                assert_eq!(f.steps.last().unwrap().hp[1 - f.winner as usize], 0);
            }
        }
    }

    #[test]
    fn the_rule_sets_level_the_pets() {
        let (a, b) = (pet(1, "cat", "poet", "none", "content"), pet(50, "cat", "poet", "none", "content"));
        assert_eq!(terms_for(&a, &b, OPEN).0, [47, 50]);
        assert_eq!(terms_for(&a, &b, FLAT).0, [FLAT_LEVEL, FLAT_LEVEL]);
        assert_eq!(terms_for(&b, &a, OPEN).0, [50, 47]);
    }

    /// OPEN: whatever the two levels, the weaker pet keeps a real chance, and a higher level still helps.
    #[test]
    fn balance_open_any_levels() {
        for x in SPECIES {
            for &la in &LEVELS {
                for &lb in &LEVELS {
                    if la >= lb {
                        continue;
                    }
                    let r = rate((la, x), (lb, x), 1500, OPEN);
                    assert!((0.28..=0.50).contains(&r), "{x} L{la} vs L{lb}: {r}");
                }
            }
        }
    }

    /// FLAT: level never matters; species and style decide at most about two in three.
    #[test]
    fn balance_flat_species() {
        for (i, x) in SPECIES.iter().enumerate() {
            for y in SPECIES.iter().skip(i) {
                let r = rate((1, x), (50, y), 2000, FLAT);
                assert!((0.27..=0.73).contains(&r), "{x} vs {y}: {r}");
            }
        }
    }

    /// HANDICAP: every species pairing, at any two levels, is close to even.
    #[test]
    fn balance_handicap_every_pairing() {
        for x in SPECIES {
            for y in SPECIES {
                let r = rate((1, x), (50, y), 3000, HANDICAP);
                assert!((0.45..=0.55).contains(&r), "{x} vs {y}: {r}");
            }
        }
    }

    /// No stance is the right one: each against each wins about half.
    #[test]
    fn balance_stances() {
        for sa in STANCES {
            for sb in STANCES {
                let mut w = 0;
                for k in 0..3000u64 {
                    let sp = SPECIES[(k % 6) as usize];
                    let mut a = pet(20, sp, MINDS[(k % 8) as usize], "none", "content");
                    let mut b = pet(20, sp, MINDS[(k / 8 % 8) as usize], "none", "content");
                    a.stance = sa.into();
                    b.stance = sb.into();
                    w += (fight(&a, &b, &seed(k), HANDICAP).winner == 0) as u32;
                }
                let r = w as f64 / 3000.0;
                println!("{sa} vs {sb}: {r:.3}");
                assert!((0.44..=0.56).contains(&r), "{sa} vs {sb}: {r}");
            }
        }
    }

    /// The vectors the app's replay is checked against (apps/web/lib/fight.test.ts): 60 fights across
    /// every species, personality, trait, mood, stance and rule set. FIGHT_VECTORS=write regenerates the
    /// file after a deliberate rules change; otherwise each must match exactly.
    #[test]
    fn shared_vectors() {
        const RARES: [&str; 6] = ["none", "crown", "halo", "shades", "sparkle", "comet"];
        const MOODS: [&str; 4] = ["content", "hungry", "sad", "asleep"];
        let mut out = Vec::new();
        for k in 0..60u64 {
            let mut a = pet(1 + (k * 7 % 50) as u32, SPECIES[(k % 6) as usize], MINDS[(k % 8) as usize], RARES[(k % 6) as usize], MOODS[(k % 4) as usize]);
            let mut b = pet(1 + (k * 11 % 50) as u32, SPECIES[(k / 6 % 6) as usize], MINDS[(k / 3 % 8) as usize], RARES[(k / 4 % 6) as usize], MOODS[(k / 2 % 4) as usize]);
            a.stance = STANCES[(k % 3) as usize].into();
            b.stance = STANCES[(k / 3 % 3) as usize].into();
            let mode = (k / 20) as u8;
            let sd = seed(1000 + k);
            let f = fight(&a, &b, &sd, mode);
            out.push(near_sdk::serde_json::json!({
                "a": a, "b": b, "mode": mode,
                "seed": sd.iter().map(|x| format!("{:02x}", x)).collect::<String>(),
                "winner": f.winner, "knockout": f.knockout, "turns": f.turns, "max_hp": f.max_hp,
                "steps": f.steps.len(), "digest": f.digest,
            }));
        }
        let text = near_sdk::serde_json::to_string_pretty(&out).unwrap() + "\n";
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/src/fixtures/fight-vectors.json");
        if std::env::var("FIGHT_VECTORS").as_deref() == Ok("write") {
            std::fs::write(path, &text).unwrap();
        }
        assert_eq!(std::fs::read_to_string(path).expect("src/fixtures/fight-vectors.json (FIGHT_VECTORS=write makes it)"), text, "the fight rules changed: regenerate the vectors on purpose");
    }

    /// Fit HANDICAP_HP: for each pairing, the extra health the losing species needs for an even fight.
    /// Run with --ignored --nocapture after a rules change and paste the table.
    #[test]
    #[ignore]
    fn calibrate_handicap() {
        let mut t = [[0u32; 6]; 6];
        for i in 0..6 {
            for j in (i + 1)..6 {
                let raw = rate((25, SPECIES[i]), (25, SPECIES[j]), 4000, FLAT);
                let (weak, strong) = if raw < 0.5 { (i, j) } else { (j, i) };
                let mut best = (1.0f64, 0u32);
                for bonus in 0..=80u32 {
                    let x = pet(25, SPECIES[weak], "poet", "none", "content");
                    let y = pet(25, SPECIES[strong], "poet", "none", "content");
                    let mut wins = 0;
                    for k in 0..4000u64 {
                        let (mut p, mut q) = (x.clone(), y.clone());
                        p.mind = MINDS[(k / 2 % 8) as usize].into();
                        q.mind = MINDS[(k / 16 % 8) as usize].into();
                        wins += if k % 2 == 0 { (fight_with(&p, &q, &seed(k), [25, 25], [bonus, 0]).winner == 0) as u32 } else { (fight_with(&q, &p, &seed(k), [25, 25], [0, bonus]).winner == 1) as u32 };
                    }
                    let r = wins as f64 / 4000.0;
                    if (r - 0.5).abs() < best.0 {
                        best = ((r - 0.5).abs(), bonus);
                    }
                    if r > 0.52 {
                        break;
                    }
                }
                t[weak][strong] = best.1;
                println!("{} vs {}: raw {:.3}, {} carries +{}%", SPECIES[i], SPECIES[j], raw, SPECIES[weak], best.1);
            }
        }
        println!("{:?}", t);
    }

    #[test]
    #[ignore]
    fn print_balance() {
        for mode in [OPEN, FLAT, HANDICAP] {
            println!("mode {mode}");
            for x in SPECIES {
                let row: Vec<String> = SPECIES.iter().map(|y| format!("{:.2}", rate((10, x), (10, y), 3000, mode))).collect();
                println!("  {x:5} {}", row.join(" "));
            }
        }
        for (la, lb) in [(1, 50), (1, 10), (10, 13), (10, 15), (30, 50)] {
            println!("open L{la} vs L{lb}: {:.2}", rate((la, "cat"), (lb, "cat"), 3000, OPEN));
        }
        for r in ["none", "crown", "halo", "shades", "sparkle", "comet"] {
            println!("{r:8} {:.2}", rate_of(&pet(25, "cat", "poet", r, "content"), &pet(25, "cat", "poet", "none", "content"), 3000, FLAT));
        }
        for m in ["content", "hungry", "sad", "asleep"] {
            println!("{m:8} {:.2}", rate_of(&pet(25, "cat", "poet", "none", m), &pet(25, "cat", "poet", "none", "content"), 3000, FLAT));
        }
    }
}
