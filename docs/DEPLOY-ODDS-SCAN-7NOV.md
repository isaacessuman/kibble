# Deploy: odds fix from the 7 Nov forensic scan

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Code commit `a3a985d`. Reproducible build (`cargo near build reproducible-wasm`):

| Contract | Wasm | Size | Code hash (bs58) |
| --- | --- | --- | --- |
| `odds.kibble.near` | `target/near/kibble_odds/kibble_odds.wasm` | 699,197 bytes | `GTMnqJG7wfmuDgTAcmPVwmdDxqpFhuBzwesBCAJJrFcK` |

sha256 hex `e59fe99a…466d10`. No migration, no new key; the code is about the same size. 183 tests pass.

## What changes

- A new market pays, when it opens, for about 1.5 KB of storage it writes later (`POST_OPEN_BYTES`: its trade log,
  verdicts, draw, refunds, referrals), from the treasury and then the free pool, like the bytes it writes at the
  open. Before, those later bytes came out of the contract's spare balance, which drew the books below what is
  owed earlier this week and would again within about a month. The NEAR stays on the account, behind the bytes.

## Deploy (Isaac)

```bash
near contract deploy odds.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_odds/kibble_odds.wasm" without-init-call network-config mainnet sign-with-keychain send
```

Then record it in `docs/releases.json` and `apps/web/lib/releases.json` and run `pnpm verify`.
