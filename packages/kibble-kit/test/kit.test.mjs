// kibble-kit's deterministic core: canonical JSON, the memory hash committed on chain, EIP-191 signer
// recovery for enclave receipts, and prompt assembly. Run with: pnpm --filter kibble-kit test
import { test } from "node:test";
import assert from "node:assert/strict";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { canonical, memoryRootOf, memoryPublic, sha256hex, recoverSigner, assemblePrompt, ago, snapshotOf, snapshotBytes, snapshotRoot, cidOfRoot, checkSnapshot, checkMessages, messagesRootOf } from "../dist/index.js";

const mem = (over = {}) => ({ summary: "Likes warm grass.", messages: [{ role: "user", content: "hi", at: 1 }, { role: "assistant", content: "Mmm, hello", at: 2, chatId: "c1" }], events: [], tricks: [{ name: "spin", phrase: "spins twice", at: 3 }], ...over });

test("canonical sorts keys at every level and drops undefined", () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 2 }], z: undefined }), '{"a":[2,{"c":2,"d":1}],"b":1}');
  assert.equal(canonical({ x: { b: 2, a: 1 } }), canonical({ x: { a: 1, b: 2 } }));
});

test("sha256hex matches the standard test vector", () => {
  assert.equal(sha256hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("memoryRootOf is stable, covers summary, messages and tricks, and ignores the diary of events", () => {
  const a = memoryRootOf(mem());
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(memoryRootOf(mem()), a, "same memory, same root");
  assert.equal(memoryRootOf(mem({ events: [{ kind: "fed", at: 9, text: "fed" }] })), a, "events between thoughts must not move the root");
  assert.notEqual(memoryRootOf(mem({ summary: "Likes rain." })), a);
  assert.notEqual(memoryRootOf(mem({ tricks: [] })), a);
  assert.notEqual(memoryRootOf(mem({ messages: [] })), a);
  assert.equal(memoryPublic(mem()).messages[0].chatId, null, "a missing chatId hashes as null");
});

test("recoverSigner recovers the EIP-191 signer and rejects bad input", () => {
  const priv = secp256k1.utils.randomSecretKey();
  const pub = secp256k1.getPublicKey(priv, false);
  const addr = "0x" + Buffer.from(keccak_256(pub.subarray(1))).subarray(12).toString("hex");
  const text = "model:Qwen request:abc response:def";
  const body = Buffer.from(text, "utf8");
  const digest = keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${body.length}`, "utf8"), body]));
  const sig = secp256k1.sign(digest, priv, { prehash: false, format: "recovered" });
  // noble returns recovery byte first in "recovered" format; Ethereum wants r || s || v
  const rsv = Buffer.concat([Buffer.from(sig.subarray(1)), Buffer.from([sig[0] + 27])]);
  assert.equal(recoverSigner(text, "0x" + rsv.toString("hex")), addr);
  assert.notEqual(recoverSigner(text + " tampered", "0x" + rsv.toString("hex")), addr, "a changed text recovers someone else");
  assert.equal(recoverSigner(text, "0x1234"), null, "a short signature is rejected");
});

test("ago reads like a person", () => {
  const now = 1_000_000_000;
  assert.equal(ago(now - 30_000, now), "just now");
  assert.equal(ago(now - 10 * 60_000, now), "10 minutes ago");
  assert.equal(ago(now - 5 * 3600_000, now), "5 hours ago");
  assert.equal(ago(now - 3 * 86400_000, now), "3 days ago");
});

test("assemblePrompt fills the blocks with the pet's live state and memory", () => {
  const pet = { name: "Tester", species: "frog", personality_id: "sleepy", kibble: 3, balanceText: "$0.34", mood: "hungry", age_days: 1, level: 5 };
  const blocks = { shared: "You are {name} the {species}, level {level}, with {kibble} kibble. You remember: {memory}", "mood:hungry": "You are hungry.", sleepy: "You yawn a lot." };
  const p = assemblePrompt(blocks, pet, mem({ events: [{ kind: "fed", at: Date.now() - 60_000, text: "Biscuit fed you" }] }));
  assert.match(p, /You are Tester the frog, level 5, with 3 kibble\./);
  assert.match(p, /You remember: Likes warm grass\./);
  assert.match(p, /You are hungry\./);
  assert.match(p, /You yawn a lot\./);
  assert.match(p, /Biscuit fed you/);
  assert.match(p, /spin: spins twice/);
});

test("cidOfRoot builds the raw CIDv1 the contract builds (sha256 of 'kibble')", () => {
  const root = sha256hex("kibble");
  assert.equal(root, "6f275596f834c93e96f909ad632034c19a8af6e3eb06c682d7fd2bd8c446f428");
  assert.equal(cidOfRoot(root), "bafkreidpe5kzn6buze7jn6ijvvrsangbtkfpny7la3difv75fpmmirxufa");
  assert.throws(() => cidOfRoot("ABC"));
});

test("a v2 snapshot covers the events, links the root before it, and checks against its root", () => {
  const s = snapshotOf("7", mem({ events: [{ kind: "fed", at: 9, text: "Bob fed you." }] }), "aa".repeat(32));
  assert.equal(s.version, 2);
  assert.equal(s.prev_root, "aa".repeat(32));
  assert.equal(s.messages, undefined, "no chat text is published");
  assert.ok(!new TextDecoder().decode(snapshotBytes(s)).includes("Mmm, hello"), "not a word of the conversation in the bytes");
  assert.equal(s.message_count, 2);
  assert.equal(s.messages_root, messagesRootOf(mem()));
  assert.ok(checkMessages(s, mem()), "whoever holds the messages can show they are the committed ones");
  assert.ok(!checkMessages(s, mem({ messages: [{ role: "user", content: "hi!", at: 1 }, { role: "assistant", content: "Mmm, hello", at: 2, chatId: "c1" }] })));
  assert.notEqual(snapshotRoot(snapshotOf("7", mem({ messages: [] }), "aa".repeat(32))), snapshotRoot(snapshotOf("7", mem(), "aa".repeat(32))), "the root binds the messages");
  const root = snapshotRoot(s);
  assert.notEqual(snapshotRoot(snapshotOf("7", mem(), "aa".repeat(32))), root, "events move a v2 root");
  assert.notEqual(snapshotRoot(snapshotOf("7", mem({ events: s.events.map((e) => ({ ...e, ref: undefined })) }), null)), root, "so does the root before it");
  const bytes = snapshotBytes(s);
  assert.equal(sha256hex(bytes), root);
  const ok = checkSnapshot(bytes, root);
  assert.ok(ok.ok && ok.snapshot.events[0].text === "Bob fed you.");
  assert.equal(checkSnapshot(bytes, "00".repeat(32)).ok, false);
  // v1 roots are untouched: old commitments still verify
  assert.equal(memoryRootOf(mem()), memoryRootOf(mem({ events: [{ kind: "fed", at: 9, text: "x" }] })));
});
