> **Historical (late Oct 2026).** Kept for the record; numbers, networks and plans here are out of date. What is live now is in the [README](../README.md) and [docs/TRUST.md](TRUST.md).

# November prep (October item 6, done 22 Oct)

What was checked or made ahead of the build window, so the November items start with answers.

## Dressing art: pipeline validated

- Standalone item renders (beanie, scarf, bow, specs) made with the same toy-render prompt family as the pets; they work as wardrobe thumbnails. Sources: `design-system/project/assets/Wear/*.png`, web copies: `apps/web/public/pets/wear/*.webp` (not referenced by the app yet).
- A dressed pet is made the way the crown and halo were: the pet's reference render plus "add only one thing". Proof: `pup-fed-scarf` (Pickle with the scarf) came out with the same pose, colours and lighting. Cutting items out as overlays was tried and rejected: the item model renders them on an invisible head, so the cut-out carries a sphere.
- November cost: 6 species × 4 items × 1 pose (fed) = 24 renders, about 0.25 credits each on the free plan's working model (`nano_banana_pro`; `gpt_image_2_5` needs a paid plan). Hungry and asleep poses keep the outfit through the app showing the fed-dressed render with the mood filter until there is time for more poses.
- On chain: three enum slots (`head`, `neck`, `face`) on `Pet`, `set_outfit(pet_id, outfit)` paid from the bowl, written into token metadata `extra` and `media` (`<species>-<mood>-<item>.webp` when one item, fed pose). Economics: 10% to the treasury, 90% burned, so clothes do not inflate bowls.

## Voice: NEAR AI Cloud has speech-to-text, not text-to-speech

Checked 22 Oct against `https://cloud-api.near.ai/v1/models` (59 models):

- `openai/whisper-large-v3` (audio in, text out) works at `/v1/audio/transcriptions`; a spoken "Hello Pickle, did you sleep well?" came back exact. Priced like the text models.
- There is no `/v1/audio/speech` (404) and no model with audio output.
- Also on the list: `black-forest-labs/FLUX.2-klein-4B` (image generation) and `openai/privacy-filter` (PII span detection), both potentially useful later.

So November item 5 becomes: **talk to your pet by voice** (hold the mic, Whisper in the enclave, the text goes through the normal paid thought), and the pet's reply is spoken by the browser's own `speechSynthesis` with a voice per species (pitch and rate), which never leaves the device. No third-party TTS: it would break the "private by construction" story.

## Canvas designs (Kibble Play Screens, https://claude.ai/artifact/MmU4yPM5V3xY3446mUR7Ye)

Four new boards under the "November screens" note: **Town map** (places on a map, your pets walk where you send them, side panel instead of a floating card), **Wardrobe** (rack, slots, try-on, one transaction), **Family tree and breeding board**, **Prover** (five checks from the on-chain prompt to the enclave signature). The town map answers Isaac's 22 Oct note that the floating card covers pet names and will not scale.

## Breeding

Contract, migration, rolls and tests sketched in `docs/BREEDING.md`.
