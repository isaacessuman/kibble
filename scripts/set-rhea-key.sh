#!/usr/bin/env bash
# Puts RHEA's API key (from boss.rhea.finance) into .env and Netlify without showing it: typed with hidden
# input, never echoed or written to the shell history. Turns on adoption paid through RHEA (lib/rhea-swap.ts).
set -euo pipefail
cd "$(dirname "$0")/.."
read -r -s -p "RHEA API key (hidden): " KEY; echo
[ -n "$KEY" ] || { echo "No key given; nothing changed."; exit 1; }
case "$KEY" in *[[:space:]]*) echo "The key has spaces in it; nothing changed."; exit 1;; esac
touch .env
grep -v '^RHEA_API_KEY=' .env > .env.tmp || true
printf 'RHEA_API_KEY=%s\n' "$KEY" >> .env.tmp && mv .env.tmp .env
echo "Saved to .env."
(cd apps/web && netlify env:set RHEA_API_KEY "$KEY" --secret --context production deploy-preview branch-deploy --filter web >/dev/null) && echo "Set on Netlify (secret). Redeploy for it to take effect."
unset KEY
