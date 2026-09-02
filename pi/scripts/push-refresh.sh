#!/usr/bin/env bash
# push-refresh.sh — push the refreshed corpus CSVs to the PRIVATE corpus repo.
#
# IMPORTANT: this does NOT push to the public scanner repo. The public scanner
# ships only the schema-only example CSVs. The proprietary aggregated corpus
# (built nightly from LayerZero + Hop + eth-labels + manual sources) lives in
# a separate private repo so going public on the scanner doesn't leak the moat.
#
# See docs/REPO_STRATEGY.md for the public/private split rationale.
#
# Required:
#   HUMA_PRIVATE_REPO_DIR=/opt/huma-private    (local clone of the private repo)
# Optional:
#   HUMA_PRIVATE_BRANCH=main                   (defaults to main; no PR flow needed
#                                               in a single-operator private repo)

set -euo pipefail

SCANNER_DIR="${SCANNER_DIR:-/opt/huma-scanner}"
PRIVATE_DIR="${HUMA_PRIVATE_REPO_DIR:-/opt/huma-private}"
BRANCH="${HUMA_PRIVATE_BRANCH:-main}"

if [[ ! -d "$PRIVATE_DIR/.git" ]]; then
  echo "[push] ERROR: $PRIVATE_DIR is not a git repo." >&2
  echo "[push] Clone the private corpus repo there first:" >&2
  echo "         git clone git@github.com:huma-protocol/huma-private.git $PRIVATE_DIR" >&2
  exit 1
fi

# Copy fresh CSVs from scanner working tree → private repo's data/
mkdir -p "$PRIVATE_DIR/data"
cp "$SCANNER_DIR/data/sybil-corpus.csv" "$PRIVATE_DIR/data/sybil-corpus.csv"
cp "$SCANNER_DIR/data/exchanges.csv"     "$PRIVATE_DIR/data/exchanges.csv"

cd "$PRIVATE_DIR"

# Bail if nothing changed (corpus is identical to last push)
if git diff --quiet -- data/sybil-corpus.csv data/exchanges.csv; then
  echo "[push] no changes to data/ — skipping"
  exit 0
fi

# Ensure we're on the right branch
git checkout "$BRANCH"
git pull --rebase --autostash || true   # bring in any operator-side commits first

git add data/sybil-corpus.csv data/exchanges.csv

# Compose a commit message that summarizes the delta
sybil_lines=$(wc -l < data/sybil-corpus.csv)
exch_lines=$(wc -l < data/exchanges.csv)
git commit -m "data: nightly corpus refresh $(date -I)" \
           -m "sybil-corpus.csv: $sybil_lines lines" \
           -m "exchanges.csv:    $exch_lines lines"

git push origin "$BRANCH"
echo "[push] pushed to $PRIVATE_DIR @ $BRANCH"
