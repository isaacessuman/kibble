//! Tests only: sign the way a NEAR AI Cloud enclave does (EIP-191 over "<model>:<sha256 req>:<sha256
//! res>", secp256k1, 65-byte r‖s‖v), with keys the tests hold. The real fixtures in `fixtures/` cover
//! the enclave's own output; this covers every upgrade-10 case (wrong key, other market, temperature…),
//! each of which needs a fresh signature. A plain, slow, textbook ECDSA: nothing here is constant time.
//! The contract recovers these signatures with the same `env::ecrecover` it uses on chain, so a bug
//! here shows up as a refused signature, never as a false pass.

type U = [u64; 4]; // little-endian limbs

const P: U = [0xFFFFFFFEFFFFFC2F, 0xFFFFFFFFFFFFFFFF, 0xFFFFFFFFFFFFFFFF, 0xFFFFFFFFFFFFFFFF];
const N: U = [0xBFD25E8CD0364141, 0xBAAEDCE6AF48A03B, 0xFFFFFFFFFFFFFFFE, 0xFFFFFFFFFFFFFFFF];
const GX: U = [0x59F2815B16F81798, 0x029BFCDB2DCE28D9, 0x55A06295CE870B07, 0x79BE667EF9DCBBAC];
const GY: U = [0x9C47D08FFB10D4B8, 0xFD17B448A6855419, 0x5DA4FBFC0E1108A8, 0x483ADA7726A3C465];

fn ge(a: &U, b: &U) -> bool {
    for i in (0..4).rev() {
        if a[i] != b[i] {
            return a[i] > b[i];
        }
    }
    true
}
fn is_zero(a: &U) -> bool {
    a.iter().all(|x| *x == 0)
}
fn add_raw(a: &U, b: &U) -> (U, bool) {
    let mut r = [0u64; 4];
    let mut c = 0u128;
    for i in 0..4 {
        let v = a[i] as u128 + b[i] as u128 + c;
        r[i] = v as u64;
        c = v >> 64;
    }
    (r, c != 0)
}
fn sub_raw(a: &U, b: &U) -> (U, bool) {
    let mut r = [0u64; 4];
    let mut borrow = 0i128;
    for i in 0..4 {
        let v = a[i] as i128 - b[i] as i128 - borrow;
        r[i] = v as u64;
        borrow = (v < 0) as i128;
    }
    (r, borrow != 0)
}
fn add_mod(a: &U, b: &U, m: &U) -> U {
    let (r, c) = add_raw(a, b);
    if c || ge(&r, m) { sub_raw(&r, m).0 } else { r }
}
fn sub_mod(a: &U, b: &U, m: &U) -> U {
    let (r, borrow) = sub_raw(a, b);
    if borrow { add_raw(&r, m).0 } else { r }
}
/// a·b mod p, with 2^256 ≡ 2^32 + 977 (mod p)
fn mul_p(a: &U, b: &U) -> U {
    let mut t = [0u64; 8];
    for i in 0..4 {
        let mut c = 0u128;
        for j in 0..4 {
            let v = t[i + j] as u128 + a[i] as u128 * b[j] as u128 + c;
            t[i + j] = v as u64;
            c = v >> 64;
        }
        t[i + 4] = c as u64;
    }
    const K: u128 = 0x1_0000_03D1;
    let mut r = [0u64; 5];
    let mut c = 0u128;
    for i in 0..4 {
        let v = t[i] as u128 + t[i + 4] as u128 * K + c;
        r[i] = v as u64;
        c = v >> 64;
    }
    r[4] = c as u64;
    let mut out = [0u64; 4];
    let mut c = r[4] as u128 * K;
    for i in 0..4 {
        let v = r[i] as u128 + c;
        out[i] = v as u64;
        c = v >> 64;
    }
    if c != 0 {
        out = add_raw(&out, &[K as u64, 0, 0, 0]).0;
    }
    while ge(&out, &P) {
        out = sub_raw(&out, &P).0;
    }
    out
}
/// a·b mod m by double and add (slow; only for the few scalar operations mod n)
fn mul_slow(a: &U, b: &U, m: &U) -> U {
    let mut r = [0u64; 4];
    for i in (0..256).rev() {
        r = add_mod(&r, &r, m);
        if (b[i / 64] >> (i % 64)) & 1 == 1 {
            r = add_mod(&r, a, m);
        }
    }
    r
}
fn pow(a: &U, e: &U, mul: &dyn Fn(&U, &U) -> U) -> U {
    let mut r = [1, 0, 0, 0];
    for i in (0..256).rev() {
        r = mul(&r, &r);
        if (e[i / 64] >> (i % 64)) & 1 == 1 {
            r = mul(&r, a);
        }
    }
    r
}

/// Jacobian point (X, Y, Z), infinity when Z = 0.
type J = (U, U, U);
fn double(p: &J) -> J {
    let (x, y, z) = p;
    if is_zero(z) || is_zero(y) {
        return ([0; 4], [1, 0, 0, 0], [0; 4]);
    }
    let yy = mul_p(y, y);
    let s = mul_p(&[4, 0, 0, 0], &mul_p(x, &yy));
    let m = mul_p(&[3, 0, 0, 0], &mul_p(x, x));
    let x3 = sub_mod(&mul_p(&m, &m), &add_mod(&s, &s, &P), &P);
    let y3 = sub_mod(&mul_p(&m, &sub_mod(&s, &x3, &P)), &mul_p(&[8, 0, 0, 0], &mul_p(&yy, &yy)), &P);
    let z3 = mul_p(&[2, 0, 0, 0], &mul_p(y, z));
    (x3, y3, z3)
}
fn add_affine(p: &J, qx: &U, qy: &U) -> J {
    let (x1, y1, z1) = p;
    if is_zero(z1) {
        return (*qx, *qy, [1, 0, 0, 0]);
    }
    let zz = mul_p(z1, z1);
    let u2 = mul_p(qx, &zz);
    let s2 = mul_p(qy, &mul_p(z1, &zz));
    let h = sub_mod(&u2, x1, &P);
    let r = sub_mod(&s2, y1, &P);
    if is_zero(&h) {
        return if is_zero(&r) { double(p) } else { ([0; 4], [1, 0, 0, 0], [0; 4]) };
    }
    let hh = mul_p(&h, &h);
    let hhh = mul_p(&h, &hh);
    let v = mul_p(x1, &hh);
    let x3 = sub_mod(&sub_mod(&mul_p(&r, &r), &hhh, &P), &add_mod(&v, &v, &P), &P);
    let y3 = sub_mod(&mul_p(&r, &sub_mod(&v, &x3, &P)), &mul_p(y1, &hhh), &P);
    let z3 = mul_p(z1, &h);
    (x3, y3, z3)
}
/// k·G in affine coordinates
fn mul_g(k: &U) -> (U, U) {
    let mut r: J = ([0; 4], [1, 0, 0, 0], [0; 4]);
    for i in (0..256).rev() {
        r = double(&r);
        if (k[i / 64] >> (i % 64)) & 1 == 1 {
            r = add_affine(&r, &GX, &GY);
        }
    }
    let pm2 = sub_raw(&P, &[2, 0, 0, 0]).0;
    let zi = pow(&r.2, &pm2, &mul_p);
    let zi2 = mul_p(&zi, &zi);
    (mul_p(&r.0, &zi2), mul_p(&r.1, &mul_p(&zi2, &zi)))
}

fn from_be(b: &[u8]) -> U {
    let mut r = [0u64; 4];
    for (i, chunk) in b.chunks(8).enumerate() {
        r[3 - i] = u64::from_be_bytes(chunk.try_into().unwrap());
    }
    r
}
fn to_be(a: &U) -> [u8; 32] {
    let mut out = [0u8; 32];
    for i in 0..4 {
        out[i * 8..i * 8 + 8].copy_from_slice(&a[3 - i].to_be_bytes());
    }
    out
}
fn reduce_n(a: U) -> U {
    if ge(&a, &N) { sub_raw(&a, &N).0 } else { a }
}

/// A test key: the secret scalar from a seed.
pub struct TestKey(U);

impl TestKey {
    pub fn new(seed: &str) -> TestKey {
        TestKey(reduce_n(from_be(&near_sdk::env::sha256_array(seed.as_bytes()))))
    }
    pub fn from_scalar(d: u64) -> TestKey {
        TestKey([d, 0, 0, 0])
    }
    /// Sign `text` the EIP-191 way: 0x-prefixed r‖s‖v hex, v = 27 or 28.
    pub fn sign(&self, text: &[u8]) -> String {
        let mut msg = format!("\x19Ethereum Signed Message:\n{}", text.len()).into_bytes();
        msg.extend_from_slice(text);
        let z = reduce_n(from_be(&near_sdk::env::keccak256_array(&msg)));
        let mut seed = to_be(&self.0).to_vec();
        seed.extend_from_slice(&to_be(&z));
        let k = reduce_n(from_be(&near_sdk::env::sha256_array(&seed)));
        let (rx, ry) = mul_g(&k);
        let r = reduce_n(rx);
        let nm2 = sub_raw(&N, &[2, 0, 0, 0]).0;
        let mul_n = |a: &U, b: &U| mul_slow(a, b, &N);
        let kinv = pow(&k, &nm2, &mul_n);
        let mut s = mul_n(&kinv, &add_mod(&z, &mul_n(&r, &self.0), &N));
        let mut v = (ry[0] & 1) as u8;
        // low s, as Ethereum signers produce
        let half = {
            let mut h = N;
            for i in 0..4 {
                h[i] = (N[i] >> 1) | if i < 3 { N[i + 1] << 63 } else { 0 };
            }
            h
        };
        if ge(&s, &half) && s != half {
            s = sub_raw(&N, &s).0;
            v ^= 1;
        }
        let mut sig = to_be(&r).to_vec();
        sig.extend_from_slice(&to_be(&s));
        sig.push(27 + v);
        format!("0x{}", crate::referee::hex(&sig))
    }
    /// The key's lowercase 0x address, as the contract recovers it.
    pub fn address(&self) -> String {
        crate::referee::eth_signer(b"address", &self.sign(b"address")).unwrap()
    }
}
