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
}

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
    meter: u32,
    mended: bool,
    shield: bool,
    guarding: bool,
}

fn side(f: &Fighter) -> Side {
    let l = f.level.clamp(1, MAX_LEVEL);
    let k = kind(&f.species);
    let mut s = Side {
        max: 160 + 3 * l + k.hp,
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
    s.hp = s.max;
    s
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

/// Fight! Pet A against pet B with this seed.
pub fn fight(a: &Fighter, b: &Fighter, seed: &[u8]) -> Bout {
    let mut rng = Rng::new(seed);
    let mut s = [side(a), side(b)];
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
        Fighter { level, species: species.into(), mind: mind.into(), rare: rare.into(), mood: mood.into() }
    }
    fn seed(n: u64) -> Vec<u8> {
        let mut r = Rng(n.wrapping_mul(0x2545_F491_4F6C_DD1D) ^ 0x1234_5678);
        (0..4).flat_map(|_| r.next().to_le_bytes()).collect()
    }
    const SPECIES: [&str; 6] = ["cat", "pup", "frog", "owl", "bot", "blob"];
    const MINDS: [&str; 8] = ["grumpy", "hype", "anxious", "sage", "sleepy", "detective", "poet", "cheeky"];
    /// pet A's win rate over `n` fights, each with a different seed and both sides' personalities drawn
    /// from the seed too, so no one personality skews the pairing
    fn rate(a: (u32, &str), b: (u32, &str), n: u64) -> f64 {
        let mut wins = 0;
        for k in 0..n {
            let ma = MINDS[(k % 8) as usize];
            let mb = MINDS[((k / 8) % 8) as usize];
            // half the fights with the sides swapped, so who is "A" can't matter
            if k % 2 == 0 {
                wins += (fight(&pet(a.0, a.1, ma, "none", "content"), &pet(b.0, b.1, mb, "none", "content"), &seed(k)).winner == 0) as u32;
            } else {
                wins += (fight(&pet(b.0, b.1, mb, "none", "content"), &pet(a.0, a.1, ma, "none", "content"), &seed(k)).winner == 1) as u32;
            }
        }
        wins as f64 / n as f64
    }

    #[test]
    fn same_seed_same_fight() {
        let (a, b) = (pet(7, "cat", "hype", "crown", "content"), pet(8, "blob", "sage", "none", "hungry"));
        let (x, y) = (fight(&a, &b, &seed(1)), fight(&a, &b, &seed(1)));
        assert_eq!(x, y);
        assert_ne!(fight(&a, &b, &seed(2)).digest, x.digest);
        assert!(x.steps.iter().all(|s| s.turn >= 1 && s.turn <= MAX_TURNS));
        assert_eq!(digest(&x.steps), x.digest);
    }

    #[test]
    fn a_fight_ends_and_names_a_winner() {
        for k in 0..300 {
            let a = pet(1 + (k % 50) as u32, SPECIES[(k % 6) as usize], MINDS[(k % 8) as usize], "none", "content");
            let b = pet(1 + ((k * 7) % 50) as u32, SPECIES[((k / 6) % 6) as usize], MINDS[((k / 8) % 8) as usize], "comet", "sad");
            let f = fight(&a, &b, &seed(k));
            assert!(f.winner <= 1 && f.turns <= MAX_TURNS);
            let last = f.steps.last().unwrap();
            if f.knockout {
                assert_eq!(last.hp[1 - f.winner as usize], 0);
            }
        }
    }

    #[test]
    fn balance_same_level() {
        // every pairing of species at one level, styles that neither beats the other near even
        for (i, x) in SPECIES.iter().enumerate() {
            for y in SPECIES.iter().skip(i + 1) {
                let r = rate((10, x), (10, y), 4000);
                let (sx, sy) = (kind(x).style, kind(y).style);
                if beats(sx, sy) {
                    assert!((0.53..=0.70).contains(&r), "{x} beats {y}'s style: {r}");
                } else if beats(sy, sx) {
                    assert!((0.30..=0.47).contains(&r), "{y} beats {x}'s style: {r}");
                } else {
                    assert!((0.40..=0.60).contains(&r), "{x} vs {y}: {r}");
                }
            }
        }
    }

    #[test]
    fn balance_levels() {
        for x in SPECIES {
            let five = rate((15, x), (10, x), 4000);
            assert!((0.62..=0.82).contains(&five), "{x} 5 levels up: {five}");
            let one = rate((11, x), (10, x), 4000);
            assert!((0.50..=0.62).contains(&one), "{x} 1 level up: {one}");
        }
    }

    /// The vectors the app's replay is checked against (apps/web/lib/fight.test.ts): 48 fights across
    /// every species, personality, trait and mood. FIGHT_VECTORS=write regenerates the file after a
    /// deliberate rules change; otherwise each must match exactly.
    #[test]
    fn shared_vectors() {
        const RARES: [&str; 6] = ["none", "crown", "halo", "shades", "sparkle", "comet"];
        const MOODS: [&str; 4] = ["content", "hungry", "sad", "asleep"];
        let mut out = Vec::new();
        for k in 0..48u64 {
            let a = pet(1 + (k * 7 % 50) as u32, SPECIES[(k % 6) as usize], MINDS[(k % 8) as usize], RARES[(k % 6) as usize], MOODS[(k % 4) as usize]);
            let b = pet(1 + (k * 11 % 50) as u32, SPECIES[(k / 6 % 6) as usize], MINDS[(k / 3 % 8) as usize], RARES[(k / 4 % 6) as usize], MOODS[(k / 2 % 4) as usize]);
            let sd = seed(1000 + k);
            let f = fight(&a, &b, &sd);
            out.push(near_sdk::serde_json::json!({
                "a": a, "b": b,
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

    #[test]
    #[ignore]
    fn print_balance() {
        for x in SPECIES {
            let row: Vec<String> = SPECIES.iter().map(|y| format!("{:.2}", rate((10, x), (10, y), 4000))).collect();
            println!("{x:5} {}", row.join(" "));
        }
        for x in SPECIES {
            println!("{x:5} +1 {:.2} +3 {:.2} +5 {:.2} +10 {:.2}", rate((11, x), (10, x), 4000), rate((13, x), (10, x), 4000), rate((15, x), (10, x), 4000), rate((20, x), (10, x), 4000));
        }
        for m in MINDS {
            let mut w = 0;
            for k in 0..4000u64 {
                let o = MINDS[(k % 8) as usize];
                let sp = SPECIES[(k % 6) as usize];
                w += (fight(&pet(10, sp, m, "none", "content"), &pet(10, sp, o, "none", "content"), &seed(k)).winner == 0) as u32;
            }
            println!("{m:9} {:.2}", w as f64 / 4000.0);
        }
        for r in ["none", "crown", "halo", "shades", "sparkle", "comet"] {
            let mut w = 0;
            for k in 0..4000u64 {
                let sp = SPECIES[(k % 6) as usize];
                w += (fight(&pet(10, sp, "poet", r, "content"), &pet(10, sp, "poet", "none", "content"), &seed(k)).winner == 0) as u32;
            }
            println!("{r:8} {:.2}", w as f64 / 4000.0);
        }
        let mut turns = 0;
        for k in 0..2000u64 {
            turns += fight(&pet(10, SPECIES[(k % 6) as usize], "poet", "none", "content"), &pet(10, SPECIES[(k / 6 % 6) as usize], "hype", "none", "content"), &seed(k)).turns;
        }
        println!("avg turns {:.1}", turns as f64 / 2000.0);
    }
}
