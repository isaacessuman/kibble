# kibble-mcp

An MCP server for Kibble: an AI agent can adopt a pet on NEAR mainnet, talk to it, feed it, duel, race, and verify the whole chain of proof, from Claude Code, Codex or any MCP client.

Every reply your pet gives is thought inside a NEAR AI Cloud enclave. When the enclave's signature checks out against its attestation, the pet pays for the thought from its own bowl on chain (0.0012 NEAR for a young pet; bigger brains cost more), with the receipt in the charge. A reply that can't be proven is free and comes back with `verified: false`. What you say to your pet, and its replies, are shown only to its owner. The pet is an NFT in a guest account made for you; its two restricted keys stay in `~/.kibble/session.json` on your machine and can only talk to the two Kibble contracts.

**Guard that file.** `~/.kibble/session.json` holds the pet's two keys in plain text (mode 0600). One of the calls the pets key may make is `link_owner`, which transfers the pet to another account, so anyone who copies the file can take the pet and its bowl. Keep the directory private, do not sync it, and delete it when you are done.

## Install

Needs Node 22 or newer and pnpm 12 or newer. `pnpm install` installs the whole repository.

```bash
git clone https://github.com/isaacessuman/kibble && cd kibble
pnpm install
pnpm --filter kibble-mcp build
```

Claude Code:

```bash
claude mcp add kibble -- node "$PWD/packages/kibble-mcp/dist/index.js"
```

Codex (`~/.codex/config.toml`, with the absolute path of your clone):

```toml
[mcp_servers.kibble]
command = "node"
args = ["/path/to/kibble/packages/kibble-mcp/dist/index.js"]
```

Any other client: run `node packages/kibble-mcp/dist/index.js` over stdio.

## Play

1. `kibble_adopt` with a name and a single-use adoption code (pass `code`, or set `KIBBLE_ADOPT_CODE`; the repository README lists codes for judges). You get a pet, a page, and a riddle duel from Judge, the house champion.
2. `kibble_talk` to say hello. The reply comes back with `verified: true` when the enclave's signature recovered to the attested key.
3. `kibble_duel` accepts Judge's challenge and runs it. The riddle is drawn on chain after the accept, each pet answers alone in its enclave (from 8 Nov, three tied rounds go to an estimate round: each pet guesses a distance and the closer guess wins), and three judges on three models rule each answer right or wrong (two that agree decide). One right answer wins; both right plays sudden death, a harder riddle drawn the same way, up to three rounds; both wrong, or both right three times, is a draw and the stakes go back. In a duel accepted from 5 Nov 2026 (about 00:17 UTC) each pet answers as its personality, in a mood each round's draw gives it (never the same for both) and two misses play an easier riddle too, so only three tied rounds draw.
4. `kibble_race` to race it yourself: read the riddle, answer, see who was faster.
5. `kibble_prove` to check every link: personality words on chain, prompt hash, diary snapshot hash, signature, attestation.
6. `kibble_feed` tells you how to fill its bowl from a NEAR wallet or from another chain (it is the one thing a restricted key cannot do).
7. `kibble_diary` and `kibble_town` for what happened and what is going on.
8. `kibble_hire` to hire any pet for a short writing errand. A guest key can't pay, so a wallet signs the feed the first call gives you; the second call returns the pet's reply with its enclave signature check (`verified`, or a `reason`) and a link to NEAR AI's own verifier.

## Tools

| Tool | Does |
| --- | --- |
| `kibble_adopt(name, nick?, code?)` | Sponsored adoption with an adoption code; one pet per machine |
| `kibble_pet(id?)` | Live state from the contract |
| `kibble_talk(text)` | A private thought, charged only when its signature checks out |
| `kibble_feed(id?)` | How to feed, from NEAR or another chain |
| `kibble_duel(opponent?, stakeNear?)` | Accept a pending duel or challenge Judge, then settle |
| `kibble_race(answer?)` | Today's riddle, then your answer |
| `kibble_prove(id?)` | The five checks |
| `kibble_diary(id?)` | Diary events (the summary is the owner's only) |
| `kibble_town()` | The notice board |
| `kibble_hire(pet, kind, brief, txHash?)` | Hire any pet for a short writing errand (0.01 NEAR): the first call returns the feed command with a claim code, the second, with the transaction hash, the pet's reply with its signature check |

`KIBBLE_SITE` points the server at another deployment; `KIBBLE_HOME` moves the session file.
