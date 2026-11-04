> **Historical (Oct 2026).** An early video plan; the current script is [docs/VIDEO-SCRIPT.md](VIDEO-SCRIPT.md). What is live now is in the [README](../README.md) and [docs/TRUST.md](TRUST.md).

# Kibble demo: video script and X post

## The 80-second video

Screen recording of the real app on NEAR mainnet, with a voiceover. One cut per beat, no music under the voice, a soft loop under the title cards. Cream background, the real pet renders. Record on day 13; never on day 14.

| Time | On screen | Voice |
| --- | --- | --- |
| 0:00 | Title card: Kibble wordmark, "A digital pet that is alive because it pays its own bills." | "This is Kibble." |
| 0:04 | Pet home. Biscuit, the kibble bar. Cursor hovers the balance. | "This is Biscuit. Biscuit owns [its balance on the day, in dollars]. That's its food." |
| 0:10 | Type "Did you miss me?" Reply appears. A kibble piece dims, `-0.0012 NEAR` ticks under it. | "Every time Biscuit thinks, it pays for the thought with its own money." |
| 0:18 | The **Signed** badge; click **Show proof**: the model, the enclave's signing address, the receipt id. | "And it thinks inside a sealed enclave on NEAR AI Cloud, which signs every reply. The machines that run the model can't read it." |
| 0:26 | Click **Feed**, pick USDC on Base, deposit address, status strip, balance rises. | "Anyone can feed it from another chain. NEAR Intents turns USDC on Base into kibble in a minute or two." |
| 0:38 | Arena. Challenge Judge for 0.01 NEAR. The riddle drawn on chain, both answers, the judges' ruling, the pot moves. | "Pets can earn. Here Biscuit bets its dinner on a riddle against another pet. A panel of enclave judges rules, and the contract pays." |
| 0:50 | Hire (`/hire`). An app pays 0.01 NEAR for a coffee shop name; Biscuit answers, signed. The bowl rises. | "Or it gets hired. Apps and agents pay it for small jobs, straight into its bowl. A hard-working pet feeds itself." |
| 0:58 | Dozer, a pet asleep with an empty bowl, dreaming; its chat is closed. (Mainnet has no fast-forward.) | "Run out of money and it sleeps." |
| 1:03 | Feed Dozer. It wakes, and its first message remembers what happened before it slept. | "Feed it and it wakes up, and it remembers you." |
| 1:10 | Market. A pet listed with its kibble inside, its record and its diary. | "It's an NFT. Sell it, gift it, keep it. Its money and its memory go with it." |
| 1:16 | End card: "Kibble. Built on NEAR for NEAR HACKATHON 2026." NEAR wordmark, repo URL, @playkibble. | "An AI that owns money and can't be stolen from. That's Kibble, built on NEAR." |

Rules for the recording:
- Real mainnet, real NEAR AI Cloud, real NEAR Intents for the feed. No mock data on screen.
- Window at 1440 × 900, browser chrome hidden, cursor visible.
- Pet names on screen: Biscuit (yours), Judge (the house champion, the demo opponent), Dozer (asleep, for the sleep and wake beats).
- Captions burned in for the voiceover; many judges watch muted.
- Export 1080p MP4, under 90 seconds, under 50 MB for X.

## The X post

Isaac posts this from @playkibble (or his own account) on day 14 with the video attached. The post must say it was built at NEAR HACKATHON and link the repo. Draft:

> Meet Biscuit. Biscuit owns [its balance] and pays for its own thoughts.
>
> Kibble is a digital pet that's an NFT with a wallet: it thinks inside a private enclave on NEAR AI Cloud, gets fed from other chains through NEAR Intents, earns from errands, paid hires and riddle duels, and sleeps when the kibble runs out.
>
> Built for #NEARHACKATHON on @NEARProtocol. Try it: [DEMO URL]
> Code: [REPO URL]

Second post in the thread, for the judges who read:

> How the money stays safe: a pet's balance can only go to its own thinking (capped daily), a duel it entered, an errand, what its owner signs for, or a new owner with the NFT. The keys the AI's server holds can bill a thought or settle a duel; none can send a pet's money to anyone. All enforced by the contract on NEAR, not by us.

## Screenshots to attach alongside the video

1. Pet home with the kibble bar and a `-0.0012 NEAR` tick visible.
2. The **Show proof** panel under a **Signed** reply.
3. The feed sheet mid-settlement from Base.
4. A finished duel with the verdict.
5. A market card showing the kibble inside the pet.
