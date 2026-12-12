#!/usr/bin/env bash
set -euo pipefail
# Never enable shell tracing: URLs and environment contain secrets.
: "${SUPABASE_DB_URL:?Add a direct or session-pooler PostgreSQL URL (not transaction pooler) as a GitHub secret}"
: "${TELEGRAM_BOT_TOKEN:?Missing bot token}"
: "${TELEGRAM_CHAT_ID:?Missing private chat/channel ID}"
: "${BACKUP_ENCRYPTION_PASSWORD:?Use a strong, separately stored encryption password}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stamp=$(date -u +%Y-%m-%dT%H-%M-%SZ)
# PostgreSQL 17 client can dump servers <=17. Use a matching/newer version if your project upgrades.
# public: business data; auth: accounts; storage: object metadata (binary objects archived separately).
pg_dump --dbname="$SUPABASE_DB_URL" --format=custom --no-owner \
 --schema=public --schema=auth --schema=storage --file="$work/asoom-$stamp.dump"
test -s "$work/asoom-$stamp.dump"
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
 -in "$work/asoom-$stamp.dump" -out "$work/asoom-$stamp.dump.enc" \
 -pass env:BACKUP_ENCRYPTION_PASSWORD
# Telegram bots accept limited document sizes; split ciphertext into ordered 45MB parts.
split -b 45M -d -a 3 "$work/asoom-$stamp.dump.enc" "$work/asoom-$stamp.dump.enc.part-"
sha256sum "$work/asoom-$stamp.dump.enc" | awk '{print $1}' > "$work/asoom-$stamp.sha256"
send_document() {
 local file="$1" caption="$2" response
 response=$(curl --silent --show-error --fail-with-body --connect-timeout 20 --max-time 180 \
  --request POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendDocument" \
  --form-string "chat_id=${TELEGRAM_CHAT_ID}" --form-string 'disable_notification=true' \
  --form-string "caption=$caption" --form "document=@${file}")
 if ! jq -e '.ok == true' <<< "$response" >/dev/null; then
  echo 'Telegram did not confirm backup delivery.' >&2; exit 1
 fi
}
for part in "$work"/*.part-*; do send_document "$part" "ASOOM WORLDS | نسخة قاعدة بيانات مشفرة | UTC $stamp | $(basename "$part")"; done
send_document "$work/asoom-$stamp.sha256" "SHA256 of concatenated encrypted backup. Keep the encryption password outside Telegram."
echo "Encrypted backup delivered and verified: $stamp"
