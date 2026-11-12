# The Kibble hero film

A narrated film (2 min 10 s, 18 scenes since the 4 Nov cut; the plan below was for 60 s; `film-work/` is working material kept out of the repo) for the landing page and the submission: a day in Kibble Town, told by the pets themselves doing what the product does. It plays muted as a looping hero on the landing page (captions burned in), and with sound when a visitor presses play. The same film opens the demo video.

## Format

- 60 seconds, 16:9, delivered at 1080p (generated at 2K and downscaled), plus a 9:16 cut for X and phones.
- 10 shots of about 6 seconds, one idea each, in the clay-toy world of the pet renders and the town art.
- Narration: one warm, unhurried voice, about 110 words. Music: a soft, hopeful piano-and-strings bed under it (sourced separately; see Sound).
- Captions burned into the muted landing version; a clean version with sound for the play button and the submission.

## Script

| # | Time | Picture | Narration |
| --- | --- | --- | --- |
| 1 | 0:00 | Dawn over Kibble Town. The camera drifts over clay rooftops; steam curls from the diner, flags stir on the arena. | In Kibble Town, every pet wakes up hungry. |
| 2 | 0:06 | Close on a pup curled in its bed beside an empty bowl. It blinks, yawns, stretches, looks at the bowl. | Each one is a real pet you own, living on NEAR. |
| 3 | 0:12 | Glowing coins from different chains tumble in and turn into kibble as they land in the bowl. The pup gobbles happily. | Feed it from any chain. Every thought it has is paid from its own bowl. |
| 4 | 0:18 | A cat thinks, eyes half closed, inside a soft lilac glow shaped like a sealed vault; a small seal stamps itself on a speech bubble. | It thinks in private, inside a sealed enclave, and signs every word. |
| 5 | 0:24 | The arena: a frog and a bot face a floating riddle scroll. The frog answers first and leaps for joy; kibble coins shower down. | It solves riddles, duels its friends, and wins real prizes. |
| 6 | 0:30 | The workshop: an owl in tiny glasses writes on a little scroll, stamps it, and gets a coin. | It takes small jobs, and earns its keep. |
| 7 | 0:36 | Two pets touch noses on the lawn; with a sparkle, a tiny new blob pops up between them. | It makes friends. It even starts a family. |
| 8 | 0:42 | A pup tries on a beanie and a scarf in front of a mirror and strikes a pose. | Dress it up. Everything it owns lives on the token. |
| 9 | 0:48 | Night on the lawn under stars. The pets settle down; a little letter floats up from each one and flies off. | And every morning, it writes to you. |
| 10 | 0:54 | Golden hour; the camera pulls back over the whole town; the Kibble logo settles in. | Kibble. Adopt yours in five seconds. |

## How it is made

- **Characters stay on model** by passing each pet's render as an image reference; places use the town art the same way.
- **Takes:** two to three takes per shot, the best one kept. The 2K model renders a 6-second shot in about a minute.
- **Edit and sound** are assembled locally with ffmpeg: shot order, 8-frame cross-dissolves, colour matched to the site's cream palette, narration and music mixed with the music ducked under the voice, captions burned for the muted cut.
- **Delivery:** `apps/web/public/film/kibble-film.mp4` (with sound, 31.5 MB), `kibble-hero.mp4` (muted, captioned, 11.2 MB) and a poster frame; the landing hero plays the muted cut and offers "Watch with sound".

## Budget

| Item | Model | Unit | Count | Credits |
| --- | --- | --- | --- | --- |
| Shots, takes included | MiniMax H3, 2K, 6 s | 12 | 10 shots × 3 takes | 360 |
| 9:16 reframes of the best shots | same | 12 | 6 | 72 |
| Narration, a few voice tries | Seed Audio | about 1.6 per paragraph | 10 | 16 |
| **Total** | | | | **about 450** |


## Tests done (23 Oct)

- Shot 2 (the pup wakes) rendered on MiniMax H3 at 2K, 2560×1440, 6.5 s, about two and a half minutes: on model, warm sunrise light, slow push-in. It is `film-work/test-shot2-pup-wakes.mp4` and stays in the cut.
- Narration auditions of the opening lines in three preset voices (Arthur, Isla, Cillian) at a slightly slow pace: `film-work/voice-*.mp3`. 33 words take 12 seconds, so the full script runs about 41 seconds.

## Sound

Higgsfield's music model is reserved for its game pipeline, so the music bed comes from elsewhere: a track you license (Artlist, Epidemic Sound, or a free-for-commercial-use track from Pixabay Music, with its licence kept in this folder). The narration is generated; the voice is picked from the Higgsfield preset voices after a short audition of three.

## Status (23 Oct): live

All ten shots rendered on MiniMax H3 at 2K (one retake of shot 3 was tried and the first take kept), Arthur's narration recorded line by line, assembled by `film-work/build.py`: 59 seconds. On the landing page under the hero: a silent 540p loop (3.5 MB) with captions drawn as page text from `kibble-captions.json` (also shipped as WebVTT), and "Watch with sound" plays the narrated 1080p film (18 MB) on the same element. No music yet: drop a licensed track into `film-work/music.mp3` and rerun the build; it is ducked under the voice automatically.

## Second cut (23 Oct): 13 scenes, product terms, original score, 1440p

- **New scenes:** adoption (a kitten pops out of a gift box), the Sunday Tournament (the frog lifts the cup under confetti) and the Market (a pup with a SOLD tag, a satchel of kibble and a memory locket walks to its new home). Every nav section now has a scene: Adopt, Town, Arena, Tournament, Jobs, Market, Breed, plus the bowl, the TEE, the Wardrobe and the daily letter.
- **Order:** dawn, adoption, wake, feed, enclave, Arena, Tournament, Jobs, Market, Breed, Wardrobe, letters, end card. `ORDER` and `LINES` in `film-work/build.py`.
- **Narration in product terms**, re-recorded with Arthur: NEAR bowl, NEAR Intents, private TEE on NEAR AI Cloud, riddle duels in the Arena, the eight best duellists in the Sunday Tournament, the Jobs board bounty paid into the bowl, the Market where kibble and memories go with the pet, breeding traits, the Wardrobe and the token, the morning letter. The first cut's lines are kept in `film-work/v1-lines/`.
- **Music:** an original score written in code (`film-work/compose.mjs`: a music-box melody over warm pads and a soft bass in F major at 72 bpm, composed to the film's exact length, with a room reverb). It sits about 15 dB under the voice and ducks further while Arthur speaks. Loudness is set with one fixed gain to -16 LUFS, so the music never swells between lines. No licence needed.
- **Resolution:** the shots are rendered at 2560x1440, and the narrated film is now delivered at that size (43 MB, 89 s). The silent landing loop is 1280x720 (7.6 MB). Long lines slow their shot by up to 40% and then hold its last frame, so lines never overlap.
- **Wardrobe montage (23 Oct):** the dress-up scene now shows all four items in quick cuts, each animated from the pup's own dressed render in the same clay dressing room: beanie, specs, scarf, bow. Arthur names them: "Open the Wardrobe: a beanie, specs, a scarf, a bow." `build.py` cuts `shot8-{beanie,specs,scarf,bow}.mp4` into `shot8.mp4`. The film is now 93 seconds.

## Third cut (4 Nov): the refresh

The platform had moved on since 23 Oct, so the film was brought up to date without starting over (Isaac picked option A). 18 scenes, 2 min 16 s.
- **New scenes** (MiniMax H3, 2K, one take each, animated from the site's own art as the start frame): the Saturday lottery wheel landing on a pet (`shot17.mp4`, from `public/lottery/hero.webp`) and the detective owl checking the proofs (`shot18.mp4`, from `public/prove/hero.webp`).
- **Re-recorded lines** (Arthur, Seed Audio): the Arena now names the panel of three enclave judges; the Tournament is twelve pets; the owl's workshop is Errands ("you sign once, and the contract keeps the rules"); the odds board is Kibble Odds; the trading-screen pup is Earn (back the pool, share its fees), replacing "season shares, like stocks"; plus the lottery and "don't take our word for it" lines. The 23 Oct takes are in `film-work/v1-lines-old/`.
- **Order:** dawn, adoption, wake, feed, enclave, Arena, Tournament, Errands, Market, savings jar, Kibble Odds, Earn, lottery, breed, Wardrobe, letters, Prover, end card.
- Delivered at 1080p (31 MB) and 720p for phones (15 MB); the 1440p master stays out of the repo. Cost: 24 credits for the two shots and about 4 for the narration.

### Smoother cuts (4 Nov, later)

Isaac saw the picture stop just before some cuts. The cause was in `build.py`: a line longer than its shot slowed the clip by repeating frames (up to 40%, which judders) and then froze the last frame for the rest (up to 3.5 s on the Kibble Odds shot). Now a slowed shot is motion-interpolated to new in-between frames (ffmpeg `minterpolate`, up to 1.6×, cached as `shotN-slowNNN.mp4`), nothing ever holds a frozen frame, and a line that still runs long carries on over the next shot, with the next line waiting until it ends. The Kibble Odds line was re-recorded shorter. `freezedetect` finds no still stretch in the new cut (2 min 10 s). The film is built at 1080p now.

## Judge's tour (Learn page), refreshed 4 Nov

The second film, narrated by Judge (Desmond, speech rate -8), is real footage of playkibble.com (`film-work/v3`: `scenes.mjs` records, `build_tour.py` cuts). Every scene was re-recorded on 4 Nov. Three lines were re-recorded: adoption (a wallet, another chain, Telegram Stars or an adoption code, where it used to say "just a name, no wallet"), earning (the Arena's three judges and Errands, where it said the Jobs board) and backing (Kibble Odds and the lottery, where it said Predict and Trade). The stage cards and address bars follow the new scenes. Each scene now has a slow push-in, so a page that has stopped moving never reads as a freeze; `freezedetect` finds none. 1 min 59 s.

## Fourth cut (12 Nov): the town and the Grand Prix

Isaac kept the clay film and brought it up to date with the 3D town and the Grand Prix. 19 scenes, 2 min 26 s.
- **New opener** (`shot1.mp4`, MiniMax H3, 2K, 7 s): the clay pup walks a cobbled path into Kibble Town, with the trophy, the fountain, the market stalls, the harbour and the islands behind. The start frame was made with GPT Image 2 from the old opener and the 3D harbour. It is also the new poster.
- **New scene** (`shot19.mp4`, after the Tournament): the pup, the frog and the bot race clay go-karts past the camera on Kartwheel Cay, with an owl, a cat and a blob cheering. Kibble's own six species only.
- **Re-recorded lines** (Arthur, Seed Audio, speech rate -10): the opener ("Walk it in 3D as your own pet"), adoption ("a wallet, coins from another chain, Telegram Stars, or free as a guest"), the Tournament ("the pets meet in a riddle bracket", where it said twelve pets), and the new Grand Prix line ("It's free, and nothing is staked"). The 4 Nov shot, lines, film and captions are in `film-work/old-nov12/`.
- Delivered at 1080p (35 MB) and 720p for phones (16 MB), from a 2K master kept out of the repo.

The Judge's tour gets a matching ninth chapter, "Kibble Town", before the end card: Judge's new line about the town and the Grand Prix, over the same two clay shots inside the stage window. These are illustrations, not recordings of the site, so the window carries an "Illustration, not a recording" tag. 2 min 14 s, 1080p (20 MB) and 720p (11 MB).

Cost: about 78 credits (five start frames, four 7-second videos, ten narration takes).
