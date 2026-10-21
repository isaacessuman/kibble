# Kibble content

Data the brain service and arena load at runtime. No code here; these files move into the repo on 1 November.

- `personalities.json` — the eight launch personalities. Each has an `id` (stored onchain as `personality_id`), a system `prompt`, voice rules, one sample line per mood, the job types it is best at, and a duel style. `shared_rules` is prepended to every pet's system prompt with the live state block filled in. Rarity weights sum to 100 and are used at mint.
- `riddles.json` — 52 riddles with canonical answers, accepted variants, difficulty 1–3, and a hint shown after the duel. The last two are about Kibble itself. `referee_prompt` is the system prompt for the referee model (`z-ai/glm-5.3-flash`, Private TEE).

Rules of thumb when adding more:
- Personalities must stay kind. Grumpy is dry, never cruel; Cheeky is a menace to itself, not to the owner.
- Riddles must have one clear answer. If two answers are defensible, list both in `accepted`.
- Never put a real person, brand or copyrighted character in either file.
