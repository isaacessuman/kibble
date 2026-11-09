# Pets upgrade: unique names (27 Oct 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Two pets can no longer share a name. Names compare without case, spaces, dashes or apostrophes, so "Mochi", "mochi" and "Mo-chi" are one name. Markets, duels and leaderboards show pets by name, and two pets called the same would be confusing in a market where you pick one of them to back.

- New storage key `Names` (appended last): folded name → token id. No migration; the existing pets are indexed by `index_names` once after the deploy.
- `mint` and `breed` refuse a taken name. A shop rename refuses another pet's name, frees the old one and takes the new one; a pet may change only the case or dashes of its own.
- `name_free(name)` (view): the adopt, Telegram Stars, breed and rename forms check it as the name is typed, and the server checks it before a Stars invoice is made, so nobody pays for a name the chain will refuse.
- Live check on 26 Oct: the 12 pets all have different names, so the index starts clean.

192 tests (191 earlier with unique test names, plus the rename case). Build: 686,739 bytes, sha256 hex `922bd3197725af168acdf54c20e426eee9eef91f38d976546ed40e49c386dc28`, bs58 `AqbHPbN3X1g2Wd8D4WW4ZCyY51tELXksVtu9QM59kUrB`. Live before: `LFrFJDV5zA…`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

Then index the existing pets (admin):

```bash
near contract call-function as-transaction pets.kibble.near index_names json-args '{"from_index":0,"limit":200}' prepaid-gas '100 Tgas' attached-deposit '0 NEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```
