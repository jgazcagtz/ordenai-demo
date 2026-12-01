# Multichannel Ordering Guide

OrdenAI supports one unified ordering agent across:

- Web Agent: the existing public OrdenAI menu/agent link.
- WhatsApp: each restaurant connects its own Twilio account and its own approved WhatsApp sender.
- Telegram Ordering Bot: each restaurant connects its own BotFather bot token for customer ordering.

All completed orders are saved to the same Orders dashboard with `sourceChannel`, `sourceLabel`, customer details, cart items, transcript, provider metadata, status, and timestamps.

## WhatsApp Through Twilio

OrdenAI does not use a shared Twilio account for restaurant WhatsApp ordering. Each restaurant owner must connect their own Twilio credentials:

- Twilio Account SID.
- Twilio API Key SID.
- Twilio API Key Secret.
- A WhatsApp sender from that Twilio account.

Use Twilio API Keys instead of the main Auth Token. Twilio documents API keys as the preferred production authentication method and warns that exposing an Account SID/Auth Token can compromise the Twilio account.

Setup flow:

1. In Twilio, create or use an approved WhatsApp sender.
2. In OrdenAI, open AI Agent -> Channels -> WhatsApp.
3. Paste the Twilio Account SID, API Key SID, and API Key Secret.
4. Verify credentials and load WhatsApp senders.
5. Select the sender and connect it.
6. OrdenAI generates a per-integration webhook secret, stores only its hash, and attempts to configure the Twilio sender webhook.
7. If Twilio webhook configuration fails, copy the generated webhook URL into the sender's incoming message webhook field manually.

Important Twilio requirements:

- A WhatsApp sender represents a registered WhatsApp Business phone number in Twilio.
- Sender status must be usable before production traffic will work.
- Incoming customer messages are delivered to the webhook URL configured on the sender.
- OrdenAI validates the per-integration secret and checks that the incoming Twilio Account SID and WhatsApp sender match the saved restaurant integration.

Official references:

- [Twilio API Keys overview](https://www.twilio.com/docs/iam/api-keys)
- [Twilio WhatsApp Senders API](https://www.twilio.com/docs/whatsapp/api/senders)
- [Twilio WhatsApp API overview](https://www.twilio.com/docs/sms/whatsapp/api)

## Telegram Ordering Bot

Telegram ordering bots are customer-facing bots. They are separate from Telegram notifications.

- Telegram ordering bot: customers chat with the restaurant's OrdenAI agent and place orders.
- Telegram notifications: the restaurant owner/team receives alerts when orders arrive.

Setup flow:

1. Open Telegram and chat with [@BotFather](https://t.me/BotFather).
2. Run `/newbot` and follow the BotFather prompts.
3. Copy the bot token.
4. In OrdenAI, open AI Agent -> Channels -> Telegram ordering bot.
5. Paste the BotFather token.
6. Verify the bot.
7. Connect the webhook.

OrdenAI stores the bot token encrypted, creates a per-integration webhook secret, stores only its hash, calls Telegram `setWebhook`, and validates every webhook request with `X-Telegram-Bot-Api-Secret-Token`.

Official references:

- [Telegram BotFather tutorial](https://core.telegram.org/bots/tutorial)
- [Telegram Bot API setWebhook](https://core.telegram.org/bots/api#setwebhook)

## Security Model

- `ORDENAI_CREDENTIALS_KEY` is required on the server.
- Twilio API Key secrets and Telegram bot tokens are encrypted with AES-GCM before storage.
- Webhook secrets are generated per integration and stored only as hashes.
- Owner setup APIs verify the Firebase ID token and enforce `restaurantId === auth.uid`.
- Webhooks resolve the integration first, validate the webhook secret, then load only that restaurant's credentials and data.

## Dashboard Behavior

The Orders dashboard is unified across all channels. Every order can show:

- Source label: `Web Agent`, `WhatsApp`, `Telegram`, or `Dashboard`.
- Customer name and phone.
- Channel customer identifier.
- Cart items and total.
- Delivery/payment details.
- Conversation transcript.
- Provider metadata.
- Status and timestamps.

## Environment

Set this server environment variable before enabling channel integrations:

```bash
ORDENAI_CREDENTIALS_KEY="a-long-random-production-secret"
```

Use a unique production value and rotate restaurant webhook secrets from the Channels wizard if a callback URL is exposed.
