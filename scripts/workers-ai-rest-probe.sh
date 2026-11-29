#!/usr/bin/env bash
# Direct Workers AI inference probe over the REST API (no Worker, no preview proxy, no Access).
# Purpose: tell an account-level Workers AI problem (3023 blocked, 3036 quota, 5035 paid-only)
# apart from the 1050 seen only through `wrangler dev` previews.
#
# Token: create a Custom API token with only "Account > Workers AI" for this account and a short
# expiry, then delete it after the run. The token is read without echo, written only to a
# temporary mode-600 curl header file, never passed as a command argument, and removed on exit.
#
# Usage: bash scripts/workers-ai-rest-probe.sh            (1 short request per model, ~5 Neurons)
#        bash scripts/workers-ai-rest-probe.sh --languages (3 tutor questions per model, ~150 Neurons)
set -euo pipefail

ACCOUNT_ID="507f6fe5b3957bfe68fcc7f91534c3c3"
MODELS=("@cf/google/gemma-4-26b-a4b-it" "@cf/zai-org/glm-4.7-flash")
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }

read -rsp "Workers AI token (input hidden): " CF_AI_TOKEN; echo
[ -n "$CF_AI_TOKEN" ] || { echo "No token entered" >&2; exit 1; }
trap 'unset CF_AI_TOKEN' EXIT
AUTH_HEADER_FILE="$(mktemp)"; chmod 600 "$AUTH_HEADER_FILE"
trap 'rm -f "$AUTH_HEADER_FILE"; unset CF_AI_TOKEN' EXIT
printf 'Authorization: Bearer %s\n' "$CF_AI_TOKEN" > "$AUTH_HEADER_FILE"

SYSTEM='You are the Trkeeb Pro app tutor. Answer only from these facts, in the user language, in short numbered steps. If the facts do not cover the question, say so. Facts: the orders screen shows today, tomorrow and week. To close a Zamil order: open it, tap Request closure code, the customer receives the code, enter it in the dialog. An order can only be closed on its scheduled day.'
if [ "${1:-}" = "--languages" ]; then
  QUESTIONS=(
    "أنا فني جديد، كيف أغلق طلب زامل؟ وماذا أفعل إذا كان موعده غدًا؟"
    "I am a new technician. How do I close a Zamil order, and what if it is scheduled for tomorrow?"
    "میں نیا ٹیکنیشن ہوں۔ زامل کا آرڈر کیسے بند کروں؟ اور اگر اس کی تاریخ کل ہو تو کیا کروں؟"
  )
  MAX_TOKENS=400
else
  QUESTIONS=("Reply with one word: hello")
  MAX_TOKENS=16
fi

BODY_FILE="$(mktemp)"; trap 'rm -f "$AUTH_HEADER_FILE" "$BODY_FILE"; unset CF_AI_TOKEN' EXIT
for MODEL in "${MODELS[@]}"; do
  for Q in "${QUESTIONS[@]}"; do
    STATUS="$(jq -n --arg s "$SYSTEM" --arg q "$Q" --argjson m "$MAX_TOKENS" \
        '{messages:[{role:"system",content:$s},{role:"user",content:$q}],max_completion_tokens:$m,chat_template_kwargs:{enable_thinking:false}}' |
      curl -sS --connect-timeout 10 --max-time 30 -o "$BODY_FILE" -w '%{http_code}' -H @"$AUTH_HEADER_FILE" -H "Content-Type: application/json" \
        --data-binary @- "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/ai/run/$MODEL")" || true
    echo "===== $MODEL  HTTP $STATUS"
    if [ "$STATUS" = "000" ]; then echo "transport timeout or connection error"; continue; fi
    jq -r 'if .success then ((.result.choices[0].message.content // .result.response // "") + "\nusage: " + ((.result.usage // {})|tostring))
           else ("errors: " + (.errors|tostring)) end' "$BODY_FILE" 2>/dev/null || head -c 500 "$BODY_FILE"
  done
done
echo "Done. If you created a temporary token for this probe, delete it in the Cloudflare dashboard."
