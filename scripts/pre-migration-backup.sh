#!/usr/bin/env bash
set -euo pipefail
# Local trusted terminal / production CI only. Never enable shell tracing.
# Capture stderr privately: database tools can include connection details in errors.
password="${BACKUP_ENCRYPTION_PASSWORD:-}"
if [[ -z "${SUPABASE_DB_URL:-}" || ${#password} -lt 12 ]]; then
  echo 'Database connection and an encryption password of at least 12 characters are required.' >&2
  exit 1
fi
export BACKUP_ENCRYPTION_PASSWORD="${BACKUP_ENCRYPTION_PASSWORD:-}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p backups/pre-migration
export PGDATABASE="$SUPABASE_DB_URL"
export PGSSLMODE=verify-full
export PGSSLROOTCERT=system
export PGCONNECT_TIMEOUT=15
stamp=$(date -u +%Y%m%dT%H%M%SZ)
# Dump the entire database, including auth and the private migration ledger.
if ! pg_dump --format=custom --no-owner --file="$work/before.dump" 2>"$work/error"; then
  echo 'Pre-migration backup failed. No schema migration was started. Check PostgreSQL client version, TLS certificate trust and database connectivity.' >&2
  exit 1
fi
if [[ ! -s "$work/before.dump" ]]; then
  echo 'Backup output was empty. No schema migration was started.' >&2
  exit 1
fi
if ! openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
  -in "$work/before.dump" -out "$work/before.dump.enc" \
  -pass env:BACKUP_ENCRYPTION_PASSWORD 2>"$work/error"; then
  echo 'Backup encryption failed. No schema migration was started.' >&2
  exit 1
fi
mv "$work/before.dump.enc" "backups/pre-migration/asoom-before-$stamp.dump.enc"
echo 'Encrypted pre-migration database backup created. Keep the password separately.'
