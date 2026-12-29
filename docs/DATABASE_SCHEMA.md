# Database Schema

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Source of truth for the Postgres schema. Migrations live in `db/migrations/` numbered `0001_*.sql`, `0002_*.sql`, etc.

## Conventions

- All tables: `snake_case`, plural
- All primary keys: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
- All timestamps: `TIMESTAMPTZ` (UTC)
- Soft deletes: `deleted_at TIMESTAMPTZ NULL`. **Every SELECT policy on a soft-delete table MUST include `AND deleted_at IS NULL`** — otherwise soft-deleted rows leak through RLS. There is no append-only-without-soft-delete exception except for `integration_feedback`, `audit_log`, `user_signals`, and `signing_keys` (all of which are explicitly noted below).
- Every table has `created_at`, `updated_at` with auto-update trigger (except append-only tables, which have `created_at` only)
- Row Level Security on every table
- All foreign keys have `ON DELETE` policy declared (usually CASCADE for owned data, RESTRICT for shared)

## Tables

### `users`
Created automatically by Supabase Auth. We mirror useful fields here.

```sql
CREATE TABLE users (
  id              UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  primary_handle  TEXT UNIQUE,                          -- chosen public identifier
  email           TEXT UNIQUE,
  display_name    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ
);

CREATE INDEX idx_users_primary_handle ON users(primary_handle) WHERE deleted_at IS NULL;
```

RLS: users can read/update only their own row.

---

### `user_handles`
A user can be looked up by many handles (X username, wallet address, ENS, email).

```sql
CREATE TABLE user_handles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  handle_type     TEXT NOT NULL,        -- 'x', 'github', 'google', 'wallet', 'ens', 'fid', 'email'
  handle_value    TEXT NOT NULL,        -- normalized lowercase
  verified        BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ,
  UNIQUE (handle_type, handle_value)
);

CREATE INDEX idx_handles_lookup ON user_handles(handle_type, handle_value) WHERE deleted_at IS NULL;
CREATE INDEX idx_handles_user ON user_handles(user_id) WHERE deleted_at IS NULL;
```

RLS: users read/write their own; public read of `(handle_type, handle_value, user_id)` for score lookups.

---

### `user_signals`
The append-only log of all signal observations. **Never update, never delete — insert a new row for changes.**

```sql
CREATE TABLE user_signals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source          TEXT NOT NULL,        -- 'github', 'x', 'google', 'phone', 'worldcoin', 'passport', 'ens', 'fid', 'behavioral'
  signal_type     TEXT NOT NULL,        -- e.g. 'account_age_days', 'commit_count_365d', 'follower_ratio', 'typing_cadence_bucket', 'scroll_rhythm_hash'
  signal_value    NUMERIC,              -- normalized numeric value where possible (bucket index for behavioral)
  raw_data        JSONB,                -- original payload from source. For source='behavioral', this is hashed/bucketed features ONLY. Raw events must never be stored.
  collected_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at      TIMESTAMPTZ,          -- when this signal is considered stale
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Enforced at app layer: source='behavioral' rows are write-rejected if raw_data contains any key matching /event|keystroke|mouse|click|url/i
  CONSTRAINT behavioral_payload_size CHECK (
    source <> 'behavioral' OR octet_length(raw_data::text) <= 4096
  )
);

CREATE INDEX idx_signals_user ON user_signals(user_id, source, signal_type, collected_at DESC);
CREATE INDEX idx_signals_recent ON user_signals(collected_at DESC);
CREATE INDEX idx_signals_behavioral ON user_signals(user_id, collected_at DESC) WHERE source = 'behavioral';
```

RLS: users read their own; service role writes; no public read. App-layer validator (in the API ingestion route, not enforceable in pure SQL) MUST reject behavioral payloads containing raw event arrays.

---

### `oauth_credentials`
Encrypted access tokens for OAuth providers. Re-fetched periodically for fresh signals.

```sql
CREATE TABLE oauth_credentials (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider            TEXT NOT NULL,    -- 'github', 'x', 'google'
  provider_account_id TEXT NOT NULL,
  access_token_enc    TEXT NOT NULL,    -- AES-GCM encrypted
  refresh_token_enc   TEXT,
  scope               TEXT,
  expires_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at          TIMESTAMPTZ,
  UNIQUE (provider, provider_account_id)
);
```

RLS: service role only. Never exposed to client.

---

### `user_scores`
Cache of computed scores. Recomputed on demand, cached with TTL.

```sql
CREATE TABLE user_scores (
  user_id         UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  score           SMALLINT NOT NULL CHECK (score BETWEEN 0 AND 100),
  confidence      NUMERIC(3,2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  age_days        INT NOT NULL,
  signals_used    TEXT[] NOT NULL,
  breakdown       JSONB NOT NULL,        -- per-signal contribution
  computed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 hour'),
  algorithm_version TEXT NOT NULL DEFAULT 'v0.1'
);

CREATE INDEX idx_scores_expires ON user_scores(expires_at);
CREATE INDEX idx_scores_score ON user_scores(score DESC);
```

RLS: users read their own; public read of (user_id, score, age_days, confidence, computed_at) via API only.

---

### `api_keys`
For developers querying the public API.

```sql
CREATE TABLE api_keys (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,                       -- user-friendly name
  key_prefix      TEXT NOT NULL,                       -- first 12 chars for display, e.g. 'huma_sk_a1b2'
  key_hash        TEXT NOT NULL,                       -- Argon2 hash of full key
  tier            TEXT NOT NULL DEFAULT 'free',        -- 'free', 'pro', 'team', 'enterprise'
  daily_limit     INT NOT NULL DEFAULT 100,
  per_second_limit INT NOT NULL DEFAULT 1,
  last_used_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at      TIMESTAMPTZ
);

CREATE INDEX idx_apikey_prefix ON api_keys(key_prefix) WHERE revoked_at IS NULL;
CREATE INDEX idx_apikey_user ON api_keys(user_id);
```

RLS: users see their own keys (only prefix + name, never hash).

---

### `api_usage`
Per-query log for billing and analytics.

```sql
CREATE TABLE api_usage (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id      UUID NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  endpoint        TEXT NOT NULL,           -- e.g. '/v1/score/{handle}'
  status_code     SMALLINT NOT NULL,
  response_time_ms INT,
  cache_hit       BOOLEAN NOT NULL DEFAULT FALSE,
  queried_handle  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_usage_key_time ON api_usage(api_key_id, created_at DESC);
```

Partitioned monthly for efficient pruning. Auto-delete after 90 days for free tier, 12 months for paid.

---

### `webhooks`
Customer webhooks for score change notifications (Pro+ tier).

```sql
CREATE TABLE webhooks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  secret          TEXT NOT NULL,                    -- for HMAC signing
  events          TEXT[] NOT NULL,                  -- e.g. ['score.changed', 'signal.added']
  threshold       SMALLINT,                         -- optional: only fire if score crosses threshold
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  last_fired_at   TIMESTAMPTZ,
  failure_count   INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ
);
```

---

### `audit_log`
Security-critical actions.

```sql
CREATE TABLE audit_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  action          TEXT NOT NULL,           -- 'api_key.create', 'signal.connect', 'login', etc.
  metadata        JSONB,
  ip_hash         TEXT,                    -- hashed, not raw
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_user ON audit_log(user_id, created_at DESC);
CREATE INDEX idx_audit_action ON audit_log(action, created_at DESC);
```

Retained 7 years for compliance. Never deleted.

---

### `integrations`
Track which apps use our API (for analytics + relationships).

```sql
CREATE TABLE integrations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_name        TEXT NOT NULL,
  app_url         TEXT,
  app_description TEXT,
  approved        BOOLEAN NOT NULL DEFAULT FALSE,
  showcase        BOOLEAN NOT NULL DEFAULT FALSE,    -- show on homepage
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### `signing_keys`
Public-key registry for score attestations. **Append-only.** Rotation = inserting a new row + marking the old one's `valid_until`. The private key never lives here — it's in Cloudflare Workers Secrets.

```sql
CREATE TABLE signing_keys (
  id              TEXT PRIMARY KEY,                 -- e.g. 'huma_pk_2026q2'
  algorithm       TEXT NOT NULL DEFAULT 'ed25519',
  public_key      TEXT NOT NULL,                    -- base64-encoded 32-byte ed25519 public key
  valid_from      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until     TIMESTAMPTZ,                      -- NULL = currently active
  rotation_reason TEXT,                             -- 'scheduled-quarterly' | 'suspected-compromise' | 'algorithm-upgrade'
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_signing_keys_valid ON signing_keys(valid_from, valid_until);
```

RLS: public read (this is the verification registry — must be world-readable). Service role only writes.

Operational notes:
- Exactly one row may have `valid_until IS NULL` at any time (the "active" key). Enforced by partial unique index:
  ```sql
  CREATE UNIQUE INDEX one_active_key ON signing_keys((valid_until IS NULL)) WHERE valid_until IS NULL;
  ```
- A rotation sets `valid_until = NOW() + INTERVAL '1 year'` on the outgoing key (so existing signatures remain verifiable for 12 months) and inserts a new row with `valid_until = NULL`.

---

### `integration_feedback`
Outcomes flywheel storage. **Append-only.** Powers per-source calibration weights, which are computed offline and never published.

```sql
CREATE TABLE integration_feedback (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id      UUID NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  handle_type     TEXT NOT NULL,
  handle_value    TEXT NOT NULL,
  predicted_score SMALLINT NOT NULL CHECK (predicted_score BETWEEN 0 AND 100),
  outcome         TEXT NOT NULL CHECK (outcome IN (
                    'human_confirmed', 'bot_confirmed', 'spam_account', 'ban_evaded', 'unknown'
                  )),
  outcome_confidence NUMERIC(3,2) CHECK (outcome_confidence BETWEEN 0 AND 1),
  context         TEXT,                              -- 'user_reported' | 'manual_review' | 'automated_filter' | 'kyc' | 'other'
  notes           TEXT,                              -- max 500 chars, never echoed
  observed_at     TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_feedback_by_handle ON integration_feedback(handle_type, handle_value, observed_at DESC);
CREATE INDEX idx_feedback_by_key ON integration_feedback(api_key_id, created_at DESC);
CREATE INDEX idx_feedback_for_calibration ON integration_feedback(outcome, created_at DESC);
```

RLS: integrations read **only their own** submissions. No cross-integration reads. Service role full access. No public read ever.

Retention: 5 years for calibration training; not subject to user delete (it's not user PII, it's a partner's report). The handle being reported is exposed to HUMA but not stored as PII against the user's account beyond the existing `user_handles` link.

---

## Triggers

### Auto-update `updated_at` on every table

```sql
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply to every table:
CREATE TRIGGER set_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
-- ... repeat for each table
```

### Invalidate score cache when signals change

```sql
CREATE OR REPLACE FUNCTION invalidate_score_cache()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE user_scores
  SET expires_at = NOW()
  WHERE user_id = NEW.user_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invalidate_score AFTER INSERT ON user_signals
  FOR EACH ROW EXECUTE FUNCTION invalidate_score_cache();
```

---

## Views

### `current_signals_per_user`

```sql
CREATE OR REPLACE VIEW current_signals_per_user AS
SELECT DISTINCT ON (user_id, source, signal_type)
  user_id, source, signal_type, signal_value, raw_data, collected_at
FROM user_signals
WHERE expires_at IS NULL OR expires_at > NOW()
ORDER BY user_id, source, signal_type, collected_at DESC;
```

Used by the scoring engine as input.

---

## Indexes (Performance-Critical)

The most important indexes for query performance:

```sql
-- Score lookups by handle (the hot path)
CREATE INDEX idx_handles_lookup ON user_handles(handle_type, handle_value) WHERE deleted_at IS NULL;

-- Score cache reads
CREATE INDEX idx_scores_expires ON user_scores(expires_at);

-- Signal time-series queries
CREATE INDEX idx_signals_user ON user_signals(user_id, source, signal_type, collected_at DESC);

-- API key auth
CREATE INDEX idx_apikey_prefix ON api_keys(key_prefix) WHERE revoked_at IS NULL;

-- Usage analytics
CREATE INDEX idx_usage_key_time ON api_usage(api_key_id, created_at DESC);

-- Signing key registry (verification path)
CREATE INDEX idx_signing_keys_valid ON signing_keys(valid_from, valid_until);

-- Integration feedback (calibration training)
CREATE INDEX idx_feedback_for_calibration ON integration_feedback(outcome, created_at DESC);
```

---

## Migration Discipline

- Every change goes through `db/migrations/NNNN_description.sql`
- Use sequential numbering (0001, 0002, ...)
- Each migration has an `-- UP` and `-- DOWN` section
- Test migrations on a copy of production before applying
- Never run destructive migrations during business hours

Migration template:
```sql
-- 0007_add_webhooks_table.sql
-- UP

CREATE TABLE webhooks (...);
CREATE INDEX ...;

-- DOWN
-- (not strictly required but document the rollback)

DROP TABLE webhooks;
```

---

## Backups

- **Free tier:** Supabase daily automated backup (point-in-time recovery up to 7 days)
- **Paid (from month 6):** weekly `pg_dump` to S3-compatible storage (Backblaze B2 or Cloudflare R2, both cheap)
- **Restore drill:** practice restoring once before going live, once per quarter after

---

## Estimated Storage Growth (Year 1)

| Table | Rows at 10K users | Bytes/row | Total |
|---|---|---|---|
| users | 10,000 | 200 | 2 MB |
| user_handles | 50,000 | 100 | 5 MB |
| user_signals | 500,000 | 500 | 250 MB |
| oauth_credentials | 30,000 | 1,000 | 30 MB |
| user_scores | 10,000 | 300 | 3 MB |
| api_keys | 5,000 | 200 | 1 MB |
| api_usage | 5,000,000 | 200 | 1 GB |
| audit_log | 500,000 | 300 | 150 MB |

**Free Supabase tier covers 500 MB.** You'll need to upgrade ($25/mo Pro = 8 GB) around month 6–9. That's fine.
