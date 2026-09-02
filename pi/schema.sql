-- HUMA Pi corpus accumulator — Postgres schema.
--
-- Apply with:
--   PGPASSFILE=~/.huma/.pgpass psql -h localhost -U huma -d huma_corpus -f schema.sql
--
-- Design principles:
--   1. Append-only by default. New rows on every ingest. UPDATE only bumps last_seen.
--      Never silently DELETE a labelled address — operator-initiated soft-delete only.
--   2. Per-source rows (NOT collapsed per-address). The merge step at export time
--      collapses sources into a single confidence per (address, chain). Keeping
--      sources separate lets us re-tune merge weights later without re-ingesting.
--   3. No PII, ever. Wallet addresses are pseudonymous — that's the line.

-- ============================================================
-- Sybil labels — one row per (address, chain, source).
-- The exported sybil-corpus.csv merges these into one row per
-- (address, chain) with the best-confidence pick.
-- ============================================================
CREATE TABLE IF NOT EXISTS sybil_labels (
  address      TEXT NOT NULL,
  chain        TEXT NOT NULL CHECK (chain IN ('evm', 'solana')),
  source       TEXT NOT NULL,         -- 'layerzero' | 'hop' | 'optimism' | 'arbitrum' | 'manual' | ...
  confidence   NUMERIC(3,2) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  notes        TEXT NOT NULL DEFAULT '',
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Optional soft-delete (operator removed a false positive). Default policy: never delete.
  removed_at   TIMESTAMPTZ,
  removed_reason TEXT,
  PRIMARY KEY (address, chain, source)
);

CREATE INDEX IF NOT EXISTS idx_sybil_labels_chain ON sybil_labels (chain);
CREATE INDEX IF NOT EXISTS idx_sybil_labels_source ON sybil_labels (source);
CREATE INDEX IF NOT EXISTS idx_sybil_labels_active ON sybil_labels (address, chain) WHERE removed_at IS NULL;

-- ============================================================
-- Exchange labels — CEX/DEX/bridge hot wallets.
-- Powers the scanner's allowlist that suppresses shared_funder
-- false positives (most retail users got their first ETH from
-- a CEX hot wallet).
-- ============================================================
CREATE TABLE IF NOT EXISTS exchange_labels (
  address      TEXT NOT NULL,
  chain        TEXT NOT NULL CHECK (chain IN ('evm', 'solana')),
  exchange     TEXT NOT NULL,         -- 'binance' | 'coinbase' | 'kraken' | 'uniswap-v3' | 'cow' | ...
  wallet_type  TEXT NOT NULL DEFAULT 'hot' CHECK (wallet_type IN ('hot', 'cold', 'deposit', 'distributor', 'router')),
  source       TEXT NOT NULL,         -- 'eth-labels' | 'dune' | 'manual' | ...
  notes        TEXT NOT NULL DEFAULT '',
  first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at   TIMESTAMPTZ,
  removed_reason TEXT,
  PRIMARY KEY (address, chain, source)
);

CREATE INDEX IF NOT EXISTS idx_exchange_labels_exchange ON exchange_labels (exchange);
CREATE INDEX IF NOT EXISTS idx_exchange_labels_active ON exchange_labels (address, chain) WHERE removed_at IS NULL;

-- ============================================================
-- Smart contract classification — tag contracts so the scoring
-- engine can skip funder/exit penalties for legitimate infra.
-- ============================================================
CREATE TABLE IF NOT EXISTS contracts_classified (
  address       TEXT NOT NULL,
  chain         TEXT NOT NULL CHECK (chain IN ('evm', 'solana')),
  contract_type TEXT NOT NULL CHECK (contract_type IN ('multisig', 'router', 'bridge', 'token', 'mev_bot', 'unknown')),
  evidence      TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL,
  first_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (address, chain)
);

CREATE INDEX IF NOT EXISTS idx_contracts_type ON contracts_classified (contract_type);

-- ============================================================
-- Suspected farm operators — derived nightly from sybil_labels
-- + on-chain funder graph. A wallet that funded N labeled sybils
-- across M drops is almost certainly a farm operator.
-- ============================================================
CREATE TABLE IF NOT EXISTS farm_operators (
  address           TEXT NOT NULL,
  chain             TEXT NOT NULL CHECK (chain IN ('evm', 'solana')),
  sybils_funded     INTEGER NOT NULL DEFAULT 0,
  drops_spanning    INTEGER NOT NULL DEFAULT 0,  -- number of distinct airdrops their funded wallets appear in
  earliest_activity TIMESTAMPTZ,
  latest_activity   TIMESTAMPTZ,
  confidence        NUMERIC(3,2) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  computed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (address, chain)
);

CREATE INDEX IF NOT EXISTS idx_farm_operators_confidence ON farm_operators (confidence DESC);

-- ============================================================
-- Ingest audit trail — one row per cron job run.
-- `huma doctor` reads this to warn about stale sources.
-- ============================================================
CREATE TABLE IF NOT EXISTS ingest_runs (
  id           SERIAL PRIMARY KEY,
  source       TEXT NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  rows_added   INTEGER NOT NULL DEFAULT 0,
  rows_updated INTEGER NOT NULL DEFAULT 0,
  error        TEXT
);

CREATE INDEX IF NOT EXISTS idx_ingest_runs_source_finished ON ingest_runs (source, finished_at DESC);

-- ============================================================
-- Convenience view: active (non-deleted) sybil labels with the
-- per-row source baked in. Use this in the merge step.
-- ============================================================
CREATE OR REPLACE VIEW active_sybil_labels AS
  SELECT address, chain, source, confidence, notes, first_seen, last_seen
  FROM sybil_labels
  WHERE removed_at IS NULL;

CREATE OR REPLACE VIEW active_exchange_labels AS
  SELECT address, chain, exchange, wallet_type, source, notes, first_seen, last_seen
  FROM exchange_labels
  WHERE removed_at IS NULL;

-- ============================================================
-- Health check helpers — called by `huma doctor` and monitoring.
-- ============================================================
CREATE OR REPLACE VIEW source_freshness AS
  SELECT
    source,
    COUNT(*) AS total_runs,
    MAX(finished_at) AS last_success,
    NOW() - MAX(finished_at) AS staleness
  FROM ingest_runs
  WHERE error IS NULL
  GROUP BY source;
