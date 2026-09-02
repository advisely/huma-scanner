#!/usr/bin/env bash
# fetch-private-corpus.sh — pull the latest proprietary corpus from the private repo
# and drop it into scanner/data/ (overlays the public baseline).
#
# Run this on the analyst laptop or any pilot operator's machine that has been
# granted read access to the private corpus repo. The public scanner repo ships
# only the .example.csv baseline; this script overlays the real corpus.
#
# Usage:
#   ./tools/fetch-private-corpus.sh
#   HUMA_PRIVATE_REMOTE=git@github.com:huma-protocol/huma-private.git ./tools/fetch-private-corpus.sh
#
# Idempotent — fetches into ~/.huma/private/, copies the CSVs out, leaves the
# clone in place for next run (faster, incremental fetch).

set -euo pipefail

REMOTE="${HUMA_PRIVATE_REMOTE:-git@github.com:huma-protocol/huma-private.git}"
BRANCH="${HUMA_PRIVATE_BRANCH:-main}"
LOCAL_CLONE="${HUMA_PRIVATE_DIR:-$HOME/.huma/private}"
SCANNER_DATA="${SCANNER_DATA:-./data}"

if [[ ! -d "$SCANNER_DATA" ]]; then
  echo "[fetch] ERROR: $SCANNER_DATA does not exist (run this from the scanner repo root)" >&2
  exit 1
fi

mkdir -p "$(dirname "$LOCAL_CLONE")"

if [[ ! -d "$LOCAL_CLONE/.git" ]]; then
  echo "[fetch] cloning $REMOTE → $LOCAL_CLONE"
  git clone --depth 1 --branch "$BRANCH" "$REMOTE" "$LOCAL_CLONE"
else
  echo "[fetch] pulling latest in $LOCAL_CLONE"
  cd "$LOCAL_CLONE"
  git fetch origin "$BRANCH"
  git reset --hard "origin/$BRANCH"
  cd - > /dev/null
fi

# Sanity-check the files exist
for f in sybil-corpus.csv exchanges.csv; do
  if [[ ! -f "$LOCAL_CLONE/data/$f" ]]; then
    echo "[fetch] WARN: $LOCAL_CLONE/data/$f not found (corpus repo may be empty)" >&2
  fi
done

# Copy in. The scanner's gitignore prevents these from being re-committed.
[[ -f "$LOCAL_CLONE/data/sybil-corpus.csv" ]] && cp "$LOCAL_CLONE/data/sybil-corpus.csv" "$SCANNER_DATA/sybil-corpus.csv"
[[ -f "$LOCAL_CLONE/data/exchanges.csv" ]] && cp "$LOCAL_CLONE/data/exchanges.csv" "$SCANNER_DATA/exchanges.csv"

# Report
if [[ -f "$SCANNER_DATA/sybil-corpus.csv" ]]; then
  echo "[fetch] sybil-corpus.csv: $(wc -l < "$SCANNER_DATA/sybil-corpus.csv") lines"
fi
if [[ -f "$SCANNER_DATA/exchanges.csv" ]]; then
  echo "[fetch] exchanges.csv:    $(wc -l < "$SCANNER_DATA/exchanges.csv") lines"
fi
echo "[fetch] done"
