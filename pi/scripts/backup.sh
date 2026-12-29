#!/usr/bin/env bash
# backup.sh — nightly encrypted pg_dump.
# Keeps last 30 daily + last 12 monthly snapshots.

set -euo pipefail

BACKUP_DIR=/var/lib/huma/backups
DATE=$(date -I)
DAY=$(date +%d)
MONTH=$(date +%Y-%m)
AGE_PUBKEY=$(grep '^# public key:' ~/.huma/backup_key.age | awk '{print $4}')

if [[ -z "$AGE_PUBKEY" ]]; then
  echo "[backup] ERROR: no public key found in ~/.huma/backup_key.age" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

daily_file="$BACKUP_DIR/huma_corpus-$DATE.sql.age"
PGPASSFILE="$HOME/.huma/.pgpass" pg_dump -h localhost -U huma huma_corpus \
  | age -r "$AGE_PUBKEY" -o "$daily_file"

echo "[backup] wrote $daily_file ($(du -h "$daily_file" | cut -f1))"

# Promote to monthly on the 1st
if [[ "$DAY" == "01" ]]; then
  monthly_file="$BACKUP_DIR/monthly-$MONTH.sql.age"
  cp "$daily_file" "$monthly_file"
  echo "[backup] promoted to monthly: $monthly_file"
fi

# Retention: last 30 daily, last 12 monthly
find "$BACKUP_DIR" -name 'huma_corpus-*.sql.age' -mtime +30 -delete
# shellcheck disable=SC2012  # names are written above as monthly-YYYY-MM.sql.age
ls -t "$BACKUP_DIR"/monthly-*.sql.age 2>/dev/null | tail -n +13 | xargs -r rm
