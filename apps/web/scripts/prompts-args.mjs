// Build the `set_prompts` arguments for pets.kibble.near from content/personalities.json.
// Usage: node scripts/prompts-args.mjs > /tmp/prompts.json
// Then (admin key, keychain):
//   near contract call-function as-transaction pets.kibble.near set_prompts file-args /tmp/prompts.json prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
import { readFileSync } from "node:fs";
const d = JSON.parse(readFileSync(new URL("../../../content/personalities.json", import.meta.url), "utf8"));
const entries = [["shared", d.shared_rules.join("\n")]];
for (const [k, v] of Object.entries(d.mood_blocks)) entries.push([`mood:${k}`, v]);
for (const p of d.personalities) entries.push([p.id, `Personality: ${p.name}. ${p.prompt}\nVoice: ${p.voice.join(" ")}`]);
process.stdout.write(JSON.stringify({ entries }));
