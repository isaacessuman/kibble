# The Kibble hero film

A one-minute narrated film for the landing page and the submission: a day in Kibble Town, told by the pets themselves doing what the product does. It plays muted as a looping hero on the landing page (captions burned in), and with sound when a visitor presses play. The same film opens the demo video.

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
- **Delivery:** `apps/web/public/film/kibble-film.mp4` (with sound, about 12 MB), `kibble-hero.mp4` (muted, captioned, about 6 MB) and a poster frame; the landing hero plays the muted cut and offers "Watch with sound".

## Budget

| Item | Model | Unit | Count | Credits |
| --- | --- | --- | --- | --- |
| Shots, takes included | MiniMax H3, 2K, 6 s | 12 | 10 shots × 3 takes | 360 |
| 9:16 reframes of the best shots | same | 12 | 6 | 72 |
| Narration, a few voice tries | Seed Audio | about 1.6 per paragraph | 10 | 16 |
| **Total** | | | | **about 450** |

On hand after the pet clips: about 140 credits. **Needed: one 500-credit top-up**, which covers the film with room for retakes. A Basic plan would also unlock Kling 4.0 (about 6 credits a 1080p shot) and a Plus plan Seedance 2.5 (96 a shot, the best character consistency); neither is required.

## Tests done (23 Oct)

- Shot 2 (the pup wakes) rendered on MiniMax H3 at 2K, 2560×1440, 6.5 s, about two and a half minutes: on model, warm sunrise light, slow push-in. It is `film-work/test-shot2-pup-wakes.mp4` and stays in the cut.
- Narration auditions of the opening lines in three preset voices (Arthur, Isla, Cillian) at a slightly slow pace: `film-work/voice-*.mp3`. 33 words take 12 seconds, so the full script runs about 41 seconds.

## Sound

Higgsfield's music model is reserved for its game pipeline, so the music bed comes from elsewhere: a track you license (Artlist, Epidemic Sound, or a free-for-commercial-use track from Pixabay Music, with its licence kept in this folder), or a composer friend. The narration is generated; the voice is picked from the Higgsfield preset voices after a short audition of three.

## Status (23 Oct): live

All ten shots rendered on MiniMax H3 at 2K (one retake of shot 3 was tried and the first take kept), Arthur's narration recorded line by line, assembled by `film-work/build.py`: 59 seconds. On the landing page under the hero: a silent 540p loop (3.5 MB) with captions drawn as page text from `kibble-captions.json` (also shipped as WebVTT), and "Watch with sound" plays the narrated 1080p film (18 MB) on the same element. No music yet: drop a licensed track into `film-work/music.mp3` and rerun the build; it is ducked under the voice automatically.
