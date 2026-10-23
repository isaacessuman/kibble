# The daily letter on Telegram

Every pet writes a short letter to its owner once a day: what happened, how it feels, one small ask. The letter is written from the diary inside the enclave after the town's daily round, it is not charged to the pet, and it is kept, so `/pet/ID/letter` is a stable link with the week's letters. The Telegram bot delivers it.

The code is in place (`apps/web/lib/letter.ts`, `lib/telegram.ts`, `app/api/telegram/route.ts`, the send step at the end of `POST /api/town/day`). The bot itself is an account, so Isaac creates it; three environment variables switch it on.

## The short way

1. In Telegram, open @BotFather, send `/newbot`, pick a name ("Kibble letters") and a username ending in `bot`.
2. Put the token it gives you in `.env` as one line: `TELEGRAM_BOT_TOKEN=...` (never paste it in chat).
3. Run the setup script. It reads the bot's name from Telegram, creates the webhook secret, sets the three variables on Netlify, registers the webhook and the commands, and starts a rebuild. It never prints the token.

```bash
bash "/Users/isaacessuman/Near Hackathon Project/scripts/telegram-setup.sh"
```

The steps below are what the script does, for reference.

## 1. Create the bot (Isaac, in Telegram)

1. Open [@BotFather](https://t.me/BotFather), send `/newbot`, choose a display name (for example "Kibble letters") and a username ending in `bot` (for example `kibbleletters_bot`).
2. BotFather answers with the token. Put it in `.env` as `TELEGRAM_BOT_TOKEN` and on Netlify (site playkibble, environment variables). Never paste it in chat.
3. Optional, with BotFather: `/setdescription` ("Your Kibble pet writes to you every morning"), `/setcommands` with:

```
start - subscribe to a pet's letters: /start <pet number>
letter - today's letters now
pets - which pets write to you
stop - end the letters
```

## 2. Pick a webhook secret and register the webhook

Any long random string works as the secret; put it in `.env` and on Netlify as `TELEGRAM_WEBHOOK_SECRET`. Then register the webhook once (replace the two values; the command reads them from `.env` so nothing is typed in the open):

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && set -a && . ./.env && set +a && curl -s "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" -d "url=https://playkibble.netlify.app/api/telegram" -d "secret_token=${TELEGRAM_WEBHOOK_SECRET}" -d "allowed_updates=[\"message\"]" | sed 's/[0-9]\{6,\}:[A-Za-z0-9_-]\{20,\}/<token>/g'
```

Telegram answers `{"ok":true,"result":true,"description":"Webhook was set"}`.

## 3. Show the button

Set `NEXT_PUBLIC_TELEGRAM_BOT` to the bot's username (without the @) on Netlify, redeploy, and the pet page and `/pet/ID/letter` show "Get it on Telegram", which opens `t.me/<bot>?start=<petId>`.

## How it behaves

- `/start 3` subscribes the chat to pet #3's letters (up to five pets per chat) and sends today's letter at once.
- Every morning, after the daily round at 09:00 UTC, the town clock sends each subscriber the day's letters, once per pet per day.
- `/letter` sends today's letters now; `/pets` lists the subscriptions; `/stop` ends them.
- Subscriptions live in one store document (`misc-telegram-subs`); sent letters are marked per chat, pet and day, so a rerun of the round never sends twice.
- Without `TELEGRAM_BOT_TOKEN` everything else still works: the letter page writes and shows the letters, the webhook answers 503, the pet page shows only "Read today's letter".
