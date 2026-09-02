#!/usr/bin/env bash
# sweep-staging.sh — pick up manually-collected CSVs from /var/lib/huma/staging/incoming/
# and upsert them into Postgres sybil_labels with source='manual:<filename>'.
#
# Use case: operator collected addresses from a Twitter exposé or a forum
# thread, saved them as a CSV with columns: address,chain,confidence,notes
# Drop the file in incoming/. This script ingests it and moves it to processed/.
#
# CSV schema expected:
#   address,chain,confidence,notes
# (no header line is also accepted; rows are parsed line-by-line)

set -euo pipefail

STAGING=/var/lib/huma/staging
INBOX="$STAGING/incoming"
PROCESSED="$STAGING/processed"

mkdir -p "$INBOX" "$PROCESSED"

shopt -s nullglob
files=( "$INBOX"/*.csv )
if [[ ${#files[@]} -eq 0 ]]; then
  echo "[sweep] no incoming files"
  exit 0
fi

for f in "${files[@]}"; do
  basename=$(basename "$f" .csv)
  source="manual:$basename"
  echo "[sweep] processing $f as source='$source'"

  # Build COPY-friendly TSV from the CSV (strip optional header, default confidence to 0.8)
  awk -F, '
    NR==1 && $1 ~ /^address$/i { next }    # skip header if present
    NF >= 2 {
      addr = $1; gsub(/^ +| +$/, "", addr)
      chain = tolower($2); gsub(/^ +| +$/, "", chain)
      conf = (NF >= 3 && $3 != "") ? $3 : "0.8"
      notes = (NF >= 4) ? $4 : ""
      if (chain == "evm") addr = tolower(addr)
      if (chain == "evm" || chain == "solana") {
        printf "%s\t%s\t%s\t%s\t%s\n", addr, chain, source, conf, notes
      }
    }
  ' source="$source" "$f" \
  | PGPASSFILE="$HOME/.huma/.pgpass" psql -h localhost -U huma -d huma_corpus -c "
    CREATE TEMP TABLE _tmp_sybil (address TEXT, chain TEXT, source TEXT, confidence NUMERIC, notes TEXT);
    COPY _tmp_sybil FROM STDIN WITH (FORMAT text, DELIMITER E'\t');
    INSERT INTO sybil_labels (address, chain, source, confidence, notes, last_seen)
      SELECT address, chain, source, confidence, COALESCE(notes, ''), now() FROM _tmp_sybil
    ON CONFLICT (address, chain, source) DO UPDATE
      SET confidence = EXCLUDED.confidence, notes = EXCLUDED.notes, last_seen = now();
  "

  mv "$f" "$PROCESSED/"
  echo "[sweep] ingested + moved to processed/"
done
