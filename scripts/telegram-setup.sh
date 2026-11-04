#!/usr/bin/env bash
# Switches the Kibble daily-letter bot on, after you created it with @BotFather. If .env has no
# TELEGRAM_BOT_TOKEN yet, it asks you to paste it (hidden) and saves it there. Run from anywhere:
#
#   bash "/Users/isaacessuman/Near Hackathon Project/scripts/telegram-setup.sh"
#
# It never prints the token or the secret. It:
#   1. reads the bot's username from Telegram (getMe),
#   2. creates TELEGRAM_WEBHOOK_SECRET in .env if there is none,
#   3. sets TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and NEXT_PUBLIC_TELEGRAM_BOT on Netlify,
#   4. points the bot's webhook at https://playkibble.com/api/telegram and sets its commands,
#   5. starts a Netlify rebuild so the site picks the variables up.
set -euo pipefail

ROOT="/Users/isaacessuman/Near Hackathon Project"
ENV="$ROOT/.env"
SITE_URL="https://playkibble.com"
SITE_ID="cf2db67c-6a03-41a0-8168-c08ac2b8a126"

[ -f "$ENV" ] || { echo "No .env at $ENV"; exit 1; }
TOKEN="$(grep -E '^TELEGRAM_BOT_TOKEN=' "$ENV" | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r' || true)"
if [ -z "$TOKEN" ]; then
  # ask for it here, hidden as you paste, and keep it only in .env (never printed)
  printf "Paste the bot token from BotFather (it stays hidden), then press Enter: "
  IFS= read -rs TOKEN || true; echo
  TOKEN="$(printf '%s' "$TOKEN" | tr -d ' \r\n')"
  [ -n "$TOKEN" ] || { echo "No token given."; exit 1; }
  printf '\nTELEGRAM_BOT_TOKEN=%s\n' "$TOKEN" >> "$ENV"
  echo "Token saved to .env"
fi

# 1. who is the bot
BOT="$(curl -s "https://api.telegram.org/bot${TOKEN}/getMe" | python3 -c 'import sys,json; j=json.load(sys.stdin); print(j["result"]["username"] if j.get("ok") else "")')"
[ -n "$BOT" ] || { echo "Telegram did not accept that token. Check it in .env (copy it again from BotFather)."; exit 1; }
echo "Bot: @$BOT"

# 2. the webhook secret
SECRET="$(grep -E '^TELEGRAM_WEBHOOK_SECRET=' "$ENV" | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r' || true)"
if [ -z "$SECRET" ]; then
  SECRET="$(openssl rand -hex 32)"
  printf '\nTELEGRAM_WEBHOOK_SECRET=%s\n' "$SECRET" >> "$ENV"
  echo "Webhook secret created in .env"
fi
grep -qE '^NEXT_PUBLIC_TELEGRAM_BOT=' "$ENV" || printf 'NEXT_PUBLIC_TELEGRAM_BOT=%s\n' "$BOT" >> "$ENV"

# 3. Netlify variables (values are never echoed)
cd "$ROOT/apps/web"
netlify env:set TELEGRAM_BOT_TOKEN "$TOKEN" --secret >/dev/null 2>&1 || netlify env:set TELEGRAM_BOT_TOKEN "$TOKEN" >/dev/null 2>&1
netlify env:set TELEGRAM_WEBHOOK_SECRET "$SECRET" --secret >/dev/null 2>&1 || netlify env:set TELEGRAM_WEBHOOK_SECRET "$SECRET" >/dev/null 2>&1
netlify env:set NEXT_PUBLIC_TELEGRAM_BOT "$BOT" >/dev/null 2>&1
echo "Netlify: variables set"

# 4. webhook and commands
OK1="$(curl -s "https://api.telegram.org/bot${TOKEN}/setWebhook" -d "url=${SITE_URL}/api/telegram" -d "secret_token=${SECRET}" -d 'allowed_updates=["message","pre_checkout_query"]' | python3 -c 'import sys,json; print(json.load(sys.stdin).get("ok"))')"
OK2="$(curl -s "https://api.telegram.org/bot${TOKEN}/setMyCommands" -H 'Content-Type: application/json' -d '{"commands":[{"command":"start","description":"get your pet'"'"'s letters (open the bot from your pet'"'"'s page)"},{"command":"letter","description":"today'"'"'s letters now"},{"command":"pets","description":"which pets write to you"},{"command":"stop","description":"end the letters"},{"command":"alerts","description":"your Kibble Odds price alerts"},{"command":"feed","description":"fill a bowl with Telegram Stars: /feed <pet number>"},{"command":"terms","description":"the terms for Stars payments"},{"command":"paysupport","description":"help with a Stars payment"}]}' | python3 -c 'import sys,json; print(json.load(sys.stdin).get("ok"))')"
OK3="$(curl -s "https://api.telegram.org/bot${TOKEN}/setMyDescription" -d "description=Your Kibble pet writes to you every morning: what happened, how it feels, one small ask. Open the bot from your pet's page on playkibble.com." | python3 -c 'import sys,json; print(json.load(sys.stdin).get("ok"))')"
echo "Webhook: $OK1 · commands: $OK2 · description: $OK3"

# 5. rebuild so the site and the function see the new variables
netlify api createSiteBuild --data "{\"site_id\":\"${SITE_ID}\"}" >/dev/null 2>&1 && echo "Netlify: rebuild started (about two minutes)" || echo "Netlify: start a rebuild from the dashboard or push any commit"

echo "Done. In a couple of minutes, open https://t.me/${BOT}?start=3 to get Judge's letter."
