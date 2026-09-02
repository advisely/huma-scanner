#!/usr/bin/env bash
# run-ingest.sh — wrapper that runs a single named ingest script + logs to ingest_runs.
#
# Usage:   run-ingest.sh <source-name>
# Sources: layerzero | hop-issues | eth-labels
#
# Each ingest script writes the raw data to the scanner repo's data/staging/
# area, then upserts into Postgres. This wrapper records start/end + row deltas
# so `huma doctor` can warn about stale sources.

set -euo pipefail

SOURCE="${1:?Usage: run-ingest.sh <source-name>}"
SCANNER_DIR="${SCANNER_DIR:-/opt/huma-scanner}"
LOG_PREFIX="[$(date -Iseconds)] [$SOURCE]"

echo "$LOG_PREFIX start"

# Insert ingest_runs row, capture id
RUN_ID=$(PGPASSFILE="${PGPASSFILE:-$HOME/.huma/.pgpass}" \
  psql -h localhost -U huma -d huma_corpus -t -A -c \
  "INSERT INTO ingest_runs (source, started_at) VALUES ('$SOURCE', now()) RETURNING id;")

cd "$SCANNER_DIR"

case "$SOURCE" in
  layerzero)
    pnpm tsx tools/ingest-layerzero.ts
    ;;
  hop-issues)
    GITHUB_TOKEN="$(cat ~/.huma/github_token 2>/dev/null || echo '')" \
      pnpm tsx tools/ingest-hop-issues.ts
    ;;
  eth-labels)
    pnpm tsx tools/ingest-eth-labels.ts
    ;;
  *)
    echo "$LOG_PREFIX ERROR unknown source: $SOURCE" >&2
    PGPASSFILE="${PGPASSFILE:-$HOME/.huma/.pgpass}" \
      psql -h localhost -U huma -d huma_corpus -c \
      "UPDATE ingest_runs SET finished_at=now(), error='unknown source' WHERE id=$RUN_ID;"
    exit 2
    ;;
esac

# Mark success — row deltas are tracked by the individual ingest scripts via
# their own UPDATE on ingest_runs (they know the actual numbers). The wrapper
# just guarantees finished_at gets set even if the script forgot.
PGPASSFILE="${PGPASSFILE:-$HOME/.huma/.pgpass}" \
  psql -h localhost -U huma -d huma_corpus -c \
  "UPDATE ingest_runs SET finished_at=COALESCE(finished_at, now()) WHERE id=$RUN_ID;"

echo "$LOG_PREFIX ok"
