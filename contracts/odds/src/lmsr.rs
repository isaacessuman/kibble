//! The market maker: Hanson's logarithmic market scoring rule, in integers only.
//!
//! Amounts here are in micro-NEAR (10^-6 NEAR, 10^18 yocto) as i128; a share pays 1 NEAR, so
//! share counts use the same unit. Fixed-point values carry 18 decimals (`FP`). The cost of the
//! market is C(q) = b · ln Σ exp(q_i / b); buying Δ of outcome i costs C(q + Δe_i) − C(q); the
//! price of i is exp(q_i / b) / Σ exp(q_j / b). Every sum of exponentials subtracts the largest
//! q first (log-sum-exp), so nothing overflows. The house can lose at most b · ln n.
//! Rounding always favours the market: shares bought round down, costs and proceeds round
//! against the trader by one unit.

pub const FP: i128 = 1_000_000_000_000_000_000;
const LN2: i128 = 693_147_180_559_945_309;

fn floor_div(a: i128, b: i128) -> i128 {
    let q = a / b;
    if (a % b != 0) && ((a < 0) != (b < 0)) { q - 1 } else { q }
}

/// exp(x) for x in FP, x ≤ 0 (the only side this module needs). Below −60 it is 0.
pub fn exp_fp(x: i128) -> i128 {
    assert!(x <= 0, "exp of a positive number");
    if x < -60 * FP {
        return 0;
    }
    // x = k·ln2 + r, |r| ≤ ln2/2
    let k = floor_div(x + LN2 / 2, LN2);
    let r = x - k * LN2;
    let mut term = FP;
    let mut sum = FP;
    for i in 1..40i128 {
        term = term * r / FP / i;
        if term == 0 {
            break;
        }
        sum += term;
    }
    if k >= 0 { sum << k } else { sum >> (-k) }
}

/// ln(y) for y > 0 in FP.
pub fn ln_fp(y: i128) -> i128 {
    assert!(y > 0, "ln of a non-positive number");
    // y = m · 2^k with m in [FP, 2·FP)
    let mut k: i128 = 0;
    let mut m = y;
    while m >= 2 * FP {
        m >>= 1;
        k += 1;
    }
    while m < FP {
        m <<= 1;
        k -= 1;
    }
    // ln m = 2·atanh(z), z = (m − 1)/(m + 1) ≤ 1/3
    let z = (m - FP) * FP / (m + FP);
    let z2 = z * z / FP;
    let mut term = z;
    let mut sum = 0i128;
    let mut i = 1i128;
    while term != 0 && i < 200 {
        sum += term / i;
        term = term * z2 / FP;
        i += 2;
    }
    k * LN2 + 2 * sum
}

/// Σ exp((q_j − m)/b) in FP, with m = max q.
fn sum_exp(q: &[i128], b: i128) -> (i128, i128) {
    let m = *q.iter().max().expect("no outcomes");
    let s = q.iter().map(|qj| exp_fp((qj - m) * FP / b)).sum();
    (m, s)
}

/// C(q) in micro-NEAR.
pub fn cost(q: &[i128], b: i128) -> i128 {
    let (m, s) = sum_exp(q, b);
    m + b * ln_fp(s) / FP
}

/// Price of each outcome in FP; they add up to 1 (to rounding).
pub fn prices(q: &[i128], b: i128) -> Vec<i128> {
    let (m, s) = sum_exp(q, b);
    q.iter().map(|qj| exp_fp((qj - m) * FP / b) * FP / s).collect()
}

/// Shares of outcome `i` that `spend` (micro-NEAR) buys, rounded down so the cost never exceeds it.
pub fn shares_for(q: &[i128], b: i128, i: usize, spend: i128) -> i128 {
    if spend <= 0 {
        return 0;
    }
    let (m, s) = sum_exp(q, b);
    let x = spend * FP / b;
    let ln_si = (q[i] - m) * FP / b; // ln(S_i)
    let si = exp_fp(ln_si);
    // S_i' = S·e^x − (S − S_i), taken in logs so no size of buy can overflow:
    // ln S_i' = x + ln S + ln(1 − t·e^−x), with t = (S − S_i)/S in [0, 1)
    let t = (s - si) * FP / s;
    let u = exp_fp(-x);
    let inner = (FP - t * u / FP).max(1);
    let delta = b * (x + ln_fp(s) + ln_fp(inner) - ln_si) / FP;
    let mut d = (delta - 1).max(0);
    // never let rounding hand out shares the spend did not pay for
    let before = cost(q, b);
    let mut after = q.to_vec();
    loop {
        after[i] = q[i] + d;
        if d == 0 || cost(&after, b) - before <= spend {
            return d;
        }
        d -= (d / 1_000_000).max(1);
    }
}

/// What selling `shares` of outcome `i` pays (micro-NEAR), rounded down.
pub fn proceeds_for(q: &[i128], b: i128, i: usize, shares: i128) -> i128 {
    assert!(shares <= q[i], "more shares than the market holds");
    let mut after = q.to_vec();
    after[i] -= shares;
    (cost(q, b) - cost(&after, b) - 1).max(0)
}

/// The most the house can lose on a market with `n` outcomes: b · ln n, rounded up.
pub fn max_loss(b: i128, n: usize) -> i128 {
    b * ln_fp(n as i128 * FP) / FP + 1
}
