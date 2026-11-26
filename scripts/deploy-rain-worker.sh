#!/usr/bin/env bash
set -euo pipefail

# Deploy the rain-alert-bot worker (@PogodaAlert_bot) to Cloudflare via REST API.
# Required env:
#   CF_API_TOKEN      Cloudflare API token (Workers Edit permission)
#   CF_ACCOUNT_ID     Cloudflare account id
#   TELEGRAM_BOT_TOKEN rain bot token
#   WEBHOOK_SECRET     secret_token for setWebhook (recommended)
#   ADMIN_SECRET       guard for /admin/* routes (recommended)
# Optional:
#   CF_WORKER_NAME    worker name (default: rain-alert-bot)
#   D1_DATABASE_ID    D1 id (default: pogoda-alert-db)
#
# NOTE: OpenWeatherMap key is NOT a worker secret — every user stores their own
# key in settings.owm_key (D1). The bot never uses someone else's quota.

CF_API_TOKEN="${CF_API_TOKEN:-}"
CF_ACCOUNT_ID="${CF_ACCOUNT_ID:-}"
TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
WORKER_NAME="${CF_WORKER_NAME:-rain-alert-bot}"
D1_DATABASE_ID="${D1_DATABASE_ID:-55c77f38-7636-452c-8698-ac32a9dfaabb}"
D1_DATABASE_NAME="${D1_DATABASE_NAME:-pogoda-alert-db}"
WEBHOOK_BASE="${WEBHOOK_BASE:-}"

if [ -z "$CF_API_TOKEN" ] || [ -z "$CF_ACCOUNT_ID" ] || [ -z "$TELEGRAM_BOT_TOKEN" ]; then
  echo "ERROR: set CF_API_TOKEN, CF_ACCOUNT_ID, TELEGRAM_BOT_TOKEN" >&2
  exit 1
fi

BUNDLE="dist/rain-bot-worker.js"
WORKER_NAME_ESCAPED=$(printf '%s' "$WORKER_NAME" | jq -R .)
TOKEN_ESCAPED=$(printf '%s' "$TELEGRAM_BOT_TOKEN" | jq -R .)
WEBHOOK_SECRET_ESCAPED=$(printf '%s' "${WEBHOOK_SECRET:-}" | jq -R .)
ADMIN_SECRET_ESCAPED=$(printf '%s' "${ADMIN_SECRET:-}" | jq -R .)
D1_ID_ESCAPED=$(printf '%s' "$D1_DATABASE_ID" | jq -R .)
D1_NAME_ESCAPED=$(printf '%s' "$D1_DATABASE_NAME" | jq -R .)
WEBHOOK_BASE_ESCAPED=$(printf '%s' "$WEBHOOK_BASE" | jq -R .)

# All sensitive values are secret_text bindings (never plain_text).
METADATA=$(cat <<JSON
{
  "main_module": "rain-bot-worker.js",
  "compatibility_date": "2026-01-01",
  "bindings": [
    { "type": "d1", "name": "DB", "id": $D1_ID_ESCAPED },
    { "type": "secret_text", "name": "TELEGRAM_BOT_TOKEN", "text": $TOKEN_ESCAPED },
    { "type": "secret_text", "name": "WEBHOOK_SECRET", "text": $WEBHOOK_SECRET_ESCAPED },
    { "type": "secret_text", "name": "ADMIN_SECRET", "text": $ADMIN_SECRET_ESCAPED },
    { "type": "plain_text", "name": "WEBHOOK_BASE", "text": $WEBHOOK_BASE_ESCAPED }
  ]
}
JSON
)

echo "== Uploading worker: $WORKER_NAME"
curl -sS -X PUT \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -F "metadata=$METADATA;type=application/json" \
  -F "rain-bot-worker.js=@$BUNDLE;type=application/javascript+module" \
  "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/$WORKER_NAME"

echo ""
echo "== Setting cron trigger (*/15 * * * *)"
curl -sS -X PUT \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '[{"cron":"*/15 * * * *"}]' \
  "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/$WORKER_NAME/schedules"

echo ""
echo "== Enabling workers.dev subdomain for worker"
curl -sS -X POST \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"enabled":true}' \
  "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/$WORKER_NAME/subdomain"

echo ""
echo "== Done. Worker URL:"
echo "  https://$WORKER_NAME.<account-subdomain>.workers.dev"
