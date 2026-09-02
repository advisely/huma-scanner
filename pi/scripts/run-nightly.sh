#!/usr/bin/env bash
# run-nightly.sh — daily orchestrator: merge accumulated Postgres data → CSVs.
#
# Reads all active sybil_labels + exchange_labels from Postgres, applies the
# per-source trust weights documented in docs/DATA_MINING.md, writes:
#   scanner/data/sybil-corpus.csv
#   scanner/data/exchanges.csv
#
# Both files are written with deterministic ordering so they git-diff cleanly.

set -euo pipefail

SCANNER_DIR="${SCANNER_DIR:-/opt/huma-scanner}"
LOG_PREFIX="[$(date -Iseconds)] [merge]"

echo "$LOG_PREFIX start"

cd "$SCANNER_DIR"
pnpm tsx tools/merge-corpus.ts

echo "$LOG_PREFIX corpus written"

# Sanity-check row counts
sybil_rows=$(wc -l < data/sybil-corpus.csv)
exch_rows=$(wc -l < data/exchanges.csv)
echo "$LOG_PREFIX sybil-corpus.csv: $sybil_rows lines"
echo "$LOG_PREFIX exchanges.csv:    $exch_rows lines"

# Refuse to ship a corpus that shrank by >10% — that's almost certainly an
# ingest bug, not a real signal.
last_size=$(git log -1 --format=%H -- data/sybil-corpus.csv | head -c 12)
if [[ -n "$last_size" ]]; then
  prev=$(git show "${last_size}:data/sybil-corpus.csv" 2>/dev/null | wc -l || echo 0)
  if [[ "$prev" -gt 100 ]] && [[ "$sybil_rows" -lt "$(( prev * 9 / 10 ))" ]]; then
    echo "$LOG_PREFIX ABORT: sybil-corpus shrank from $prev → $sybil_rows (>10% loss)" >&2
    git checkout -- data/sybil-corpus.csv data/exchanges.csv
    exit 1
  fi
fi

echo "$LOG_PREFIX ok"
