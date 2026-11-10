#!/usr/bin/env bash
# Puts the LiveKit project details (cloud.livekit.io, Settings > Keys) into .env and Netlify. The API key and secret are typed with
# hidden input, never echoed or written to the shell history. Turns on "Go online" in Kibble Isles after the next deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
read -r -p "LiveKit project URL (wss://your-project.livekit.cloud): " URL
[[ "$URL" =~ ^wss://[a-z0-9-]+\.livekit\.cloud$ ]] || { echo "That doesn't look like wss://your-project.livekit.cloud; nothing changed."; exit 1; }
read -r -s -p "LiveKit API key (hidden): " KEY; echo
read -r -s -p "LiveKit API secret (hidden): " SECRET; echo
[ -n "$KEY" ] && [ -n "$SECRET" ] || { echo "Key or secret missing; nothing changed."; exit 1; }
case "$KEY$SECRET" in *[[:space:]]*) echo "There's a space in the key or secret; nothing changed."; exit 1;; esac
touch .env
grep -vE '^(NEXT_PUBLIC_LIVEKIT_URL|LIVEKIT_API_KEY|LIVEKIT_API_SECRET)=' .env > .env.tmp || true
printf 'NEXT_PUBLIC_LIVEKIT_URL=%s\nLIVEKIT_API_KEY=%s\nLIVEKIT_API_SECRET=%s\n' "$URL" "$KEY" "$SECRET" >> .env.tmp && mv .env.tmp .env
echo "Saved to .env."
cd apps/web
netlify env:set NEXT_PUBLIC_LIVEKIT_URL "$URL" --filter web >/dev/null
netlify env:set LIVEKIT_API_KEY "$KEY" --secret --context production deploy-preview branch-deploy --filter web >/dev/null
netlify env:set LIVEKIT_API_SECRET "$SECRET" --secret --context production deploy-preview branch-deploy --filter web >/dev/null
echo "Set on Netlify. Redeploy for it to take effect."
unset KEY SECRET
