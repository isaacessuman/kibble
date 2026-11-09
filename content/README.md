# Kibble content

Source data for the app. Charged thoughts use the copy on the pets contract (`set_prompts`), not this file. No code here.

- `personalities.json` — the eight launch personalities. Each has an `id` (stored onchain as `personality_id`), a system `prompt`, voice rules, one sample line per mood, the job types it is best at, and a duel style. `shared_rules` is the shared block sent to `set_prompts`. Rarity weights sum to 100 and are used at mint.
- `riddles.json` — 148 riddles (48 easy, 51 medium, 49 hard) with canonical answers, accepted variants, difficulty 1–3, and a hint shown after the duel. `referee_prompt` is the older single-referee prompt for unsigned matches; `market_referee_prompt` is for riddle markets. The duel panel's own prompt is `DUEL_JUDGE_PROMPT` in `apps/web/lib/duel-rule.ts` (see `/odds/rules` and `judge-panel-calib.json`, the panel's agreement against the first referee over 31 duels).

Rules of thumb when adding more:
- Personalities must stay kind. Grumpy is dry, never cruel; Cheeky is a menace to itself, not to the owner.
- Riddles must have one clear answer. If two answers are defensible, list both in `accepted`.
- Never put a real person, brand or copyrighted character in either file.
