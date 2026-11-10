/* Each prize track's brief, line by line, with what answers it and where to check (Isaac's pick A, 10 Nov).
   The lines are the track briefs and example prompts in nearhackathon.com/HACKATHON.md. "partly" and "no"
   are said plainly: a judge should be able to trust the "yes" lines because the others are here too.
   A proof starting "repo:" is a path in the repository; anything else is a page on the site. */

export type Proof = { label: string; href: string };
export type BriefLine = { line: string; status: "yes" | "partly" | "no"; answer: string; proof: Proof[] };

export const BRIEF: Record<string, BriefLine[]> = {
  nfts: [
    { line: "Assets that own money", status: "yes", answer: "Each pet's bowl is a balance held by token id inside pets.kibble.near. It is fed, earns, and pays for the pet's own thoughts.", proof: [{ label: "a pet's ledger", href: "/pet/2/ledger" }, { label: "charge_inference", href: "repo:contracts/pets/src/lib.rs" }] },
    { line: "Sell the NFT and the money moves with it; the old owner keeps nothing", status: "yes", answer: "A sale clears approvals and listings. Money paid after the sale lands in the buyer's bowl, and a bounty goes to the pet, not the seller. Both have tests.", proof: [{ label: "threat model", href: "repo:docs/TRANSFER-THREAT-MODEL.md" }, { label: "a_payment_after_a_sale_lands_in_the_buyers_bowl", href: "repo:contracts/pets/src/tests.rs" }, { label: "the market", href: "/market" }] },
    { line: "Hold inventory", status: "yes", answer: "Looks a pet buys are written on the token, and the NFT's picture changes with what it wears.", proof: [{ label: "the shop", href: "/shop" }] },
    { line: "Carry credentials, memberships or access rights", status: "yes", answer: "Only the current owner can read the pet's chats and write to it, proved with a NEP-413 signature. A sale hands that right to the buyer.", proof: [{ label: "chat-auth.ts", href: "repo:apps/web/lib/chat-auth.ts" }] },
    { line: "Dynamic NFTs", status: "yes", answer: "Mood, level, outfit and frames change the token's metadata as the pet lives.", proof: [{ label: "a pet", href: "/pet/2" }] },
    { line: "Earn royalties", status: "no", answer: "A resale pays no royalty: NEP-199 payouts aren't implemented.", proof: [] },
    { line: "Each NFT maps to a sub-account", status: "partly", answer: "Not a NEAR sub-account: the bowl lives in the contract by token id, so no key can outlive a sale. Each pet does have its own Base address through Chain Signatures.", proof: [{ label: "why not a sub-account", href: "repo:README.md" }, { label: "Passport on Base", href: "/passport/2" }] },
  ],
  games: [
    { line: "NPCs with wallets", status: "yes", answer: "The pets are the NPCs. Each pays for its own thoughts from its bowl and earns in duels, errands and the Sunday tournament.", proof: [{ label: "the arena", href: "/arena" }, { label: "the tournament", href: "/tournament" }] },
    { line: "Player-owned markets", status: "yes", answer: "Players list, offer on and buy pets, post wanted ads, and trade season shares. Prices are theirs.", proof: [{ label: "the market", href: "/market" }, { label: "season shares", href: "/trade" }] },
    { line: "An economy that evolves without a dev patch", status: "partly", answer: "Duel stakes, Odds prices and pet prices move with play. The fees and caps are set in the contracts by the admin.", proof: [{ label: "Kibble Odds", href: "/odds" }, { label: "ECONOMICS.md", href: "repo:docs/ECONOMICS.md" }] },
    { line: "Players never notice the chain", status: "yes", answer: "Play as guest: a free code, a pet minted on mainnet, and no wallet, seed phrase or gas prompt. The relayer pays the gas.", proof: [{ label: "Play as guest", href: "/adopt?guest=1" }, { label: "Kibble Town", href: "/town" }] },
    { line: "Social login", status: "partly", answer: "Google or email sign-in through NEAR Auth is built and waits for its first sign-in on mainnet.", proof: [{ label: "near-auth.ts", href: "repo:apps/web/lib/near-auth.ts" }] },
    { line: "NEAR Intents", status: "yes", answer: "Anyone can feed or adopt a pet from Base, Solana, Bitcoin and more through 1-Click.", proof: [{ label: "feed from another chain", href: "/pet/2" }] },
    { line: "Items as NEP-245 multi tokens", status: "no", answer: "Looks are kept on the pets contract itself, not as NEP-245 tokens.", proof: [] },
  ],
  privacy: [
    { line: "Private AI on NEAR AI Cloud", status: "yes", answer: "Pets think only in TEE models. Every reply is signed inside the enclave, and the contract checks that signature itself before it charges.", proof: [{ label: "the Prover", href: "/prove" }] },
    { line: "Verify the attestation with a fresh nonce", status: "yes", answer: "Kibble's own check: Intel TDX quote, debug off, nonce and signing key bound, RTMR3 replayed, and NVIDIA's signed GPU verdict with our nonce.", proof: [{ label: "tee-attest.ts", href: "repo:apps/web/lib/tee-attest.ts" }, { label: "run it yourself", href: "repo:apps/web/scripts/attest.mts" }] },
    { line: "Protect sensitive data", status: "partly", answer: "Chats are shown only to the owner. Kibble's server reads ordinary chats to keep the pet's memory. Sealed chats are encrypted in the owner's browser to the enclave, so the server can't read them.", proof: [{ label: "a pet's chat", href: "/pet/2" }] },
    { line: "Keep nothing server-side", status: "no", answer: "The server keeps the pet's diary so it can remember. Only its hash goes on chain. Sealed chats are the exception.", proof: [] },
  ],
  agents: [
    { line: "Agents that earn", status: "yes", answer: "Pets earn from duels, sponsored errands, the hire API and a listing on NEAR's Agent Market.", proof: [{ label: "hire a pet", href: "/hire" }, { label: "errands", href: "/errands" }] },
    { line: "Agents that spend, within limits", status: "yes", answer: "A pet pays for its own compute from its bowl, under a daily cap the contract enforces.", proof: [{ label: "a pet's ledger", href: "/pet/2/ledger" }] },
    { line: "Pay for APIs with crypto", status: "yes", answer: "Apps and agents pay a pet over HTTP 402 and get a signed, checked reply.", proof: [{ label: "the 402 API", href: "/hire" }] },
    { line: "Hire other agents", status: "no", answer: "Pets don't hire outside agents. They pay Kibble's treasury for their thoughts.", proof: [] },
    { line: "Negotiate", status: "no", answer: "Prices are fixed, with no counter-offers.", proof: [] },
  ],
  security: [
    { line: "Give AI money without the keys to everything", status: "yes", answer: "The AI signs with function-call keys only. Try to talk a pet into paying you, and watch NEAR refuse on mainnet.", proof: [{ label: "Rob Pudding", href: "/rob" }] },
    { line: "Spending limits and policy", status: "yes", answer: "Daily caps per pet, prize caps per award and per day, and stake caps all live in the contracts.", proof: [{ label: "TRUST.md", href: "repo:docs/TRUST.md" }] },
    { line: "TEE attestation", status: "yes", answer: "The contracts recover the enclave's key from each signed reply and verdict themselves, and record whether it is a key announced with its published attestation.", proof: [{ label: "proof.rs", href: "repo:contracts/pets/src/proof.rs" }] },
    { line: "Sandboxed wallets", status: "yes", answer: "Guests get named accounts with two restricted keys, and the relayer forwards only allow-listed calls with no deposit.", proof: [{ label: "relayer", href: "repo:apps/web/lib/relayer.ts" }] },
    { line: "Reputation and scam detection", status: "no", answer: "Not built.", proof: [] },
  ],
  defi: [
    { line: "Trading and markets", status: "yes", answer: "Kibble Odds: prediction markets on duels, the tournament and the season, settled from enclave-signed verdicts the contract checks itself.", proof: [{ label: "Kibble Odds", href: "/odds" }] },
    { line: "Settle across chains through NEAR Intents", status: "partly", answer: "Deposits come in through 1-Click from other chains. Markets settle in NEAR on NEAR.", proof: [{ label: "intents.ts", href: "repo:apps/web/lib/intents.ts" }] },
    { line: "Chain Signatures", status: "yes", answer: "Each pet has a Base address. The owner can spend from it, signed by the MPC through the pets contract.", proof: [{ label: "Passport on Base", href: "/passport/2" }] },
    { line: "Composes with NEAR DeFi", status: "yes", answer: "rNEAR liquid staking from RHEA on Earn and in pet savings, and adoption paid through RHEA's swap.", proof: [{ label: "Earn", href: "/earn" }] },
  ],
};
