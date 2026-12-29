# API Specification

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

The public HTTP API. This document is the source of truth — Claude Code should never invent endpoints not listed here.

## Base URL

`https://api.huma.dev/v1`

## Authentication

All authenticated endpoints require:

```
Authorization: Bearer huma_sk_<your-api-key>
```

Get your key from the dashboard at `https://app.huma.dev/api-keys`.

Public read endpoints (clearly marked) don't require auth but are heavily rate-limited.

## Response Envelope

Every response uses the same envelope:

```json
{
  "data": { ... },
  "error": null
}
```

On error:

```json
{
  "data": null,
  "error": {
    "code": "INVALID_HANDLE",
    "message": "Handle 'foo' could not be resolved",
    "details": { ... }
  }
}
```

HTTP status codes are semantically meaningful (200, 400, 401, 404, 429, 500). The `error.code` is stable across versions; the `message` may change.

## Rate Limits

**Authenticated (per API key):**
- Free: 100 req/day, 1 req/sec
- Pro: 10,000 req/day, 10 req/sec
- Team: 100,000 req/day, 50 req/sec
- Enterprise: custom

**Unauthenticated** (public reads of `/v1/score/:handle`, `/v1/stats`, `/v1/leaderboard`):
- 30 req/hour per SHA-256-hashed source IP
- No `?include=signals`, no `?fresh=true`
- Cached responses served when over limit instead of 429 (graceful degradation)

This split is a defense-in-depth choice — the long-term assumption is most callers will use a key.

Rate limit headers on every response:

```
X-RateLimit-Limit: 10000
X-RateLimit-Remaining: 9998
X-RateLimit-Reset: 1747353600
```

## Attestation

Every score-bearing response (`/v1/score/:handle`, `/v1/me`, `/v1/leaderboard` entries) carries:

- `public_key_id` — identifies which HUMA signing key to verify with (e.g., `huma_pk_2026q2`)
- `signature` — Ed25519 signature over a canonical JSON serialization of the `data` payload (sorted keys, no whitespace, UTF-8)

Verify with the public key from `GET /v1/verify` (no auth required, heavily cached). Lost/rotated keys remain valid for verification for 12 months past rotation; the registry tells you each key's validity window.

The canonical-JSON algorithm and the helpers are in `scanner/packages/sdk`.

## Endpoints

### `GET /v1/score/:handle`

**Public** (heavily rate-limited if unauthenticated; full limits with API key).

Returns the humanity score for a handle.

**Params:**
- `:handle` — one of:
  - X username (`yassine_xyz`)
  - GitHub username (`yassine_xyz`)
  - Ethereum address (`0x...`)
  - ENS name (`yassine.eth`)
  - Farcaster FID (`fid:12345`)
  - email (`hash:sha256-hash` — never raw email)
- `?include=signals` (optional, **authenticated only**) — include detailed signal breakdown
- `?fresh=true` (optional, **authenticated only**) — bypass 1-hour cache, recompute now (rate limit cost: 10×). Unauthenticated requests with this param return 401 `AUTH_REQUIRED`.

**Example:**

```bash
curl https://api.huma.dev/v1/score/yassine.eth \
  -H "Authorization: Bearer huma_sk_xxx"
```

**Response (200):**

```json
{
  "data": {
    "handle": "yassine.eth",
    "resolved_handle_type": "ens",
    "score": 73,
    "confidence": 0.81,
    "age_days": 412,
    "signals_count": 7,
    "computed_at": "2026-05-15T14:23:00Z",
    "algorithm_version": "v0.1",
    "public_key_id": "huma_pk_2026q2",
    "signature": "ed25519:MEUCIQD...base64..."
  },
  "error": null
}
```

The signature covers the canonical-JSON serialization of the `data` object minus the `signature` field itself. Verify with the public key from `GET /v1/verify` (see Attestation section above).

With `?include=signals`:

```json
{
  "data": {
    "handle": "yassine.eth",
    "score": 73,
    "confidence": 0.81,
    "age_days": 412,
    "computed_at": "2026-05-15T14:23:00Z",
    "signals": [
      { "source": "github", "type": "account_age_days", "value": 2890, "contribution": 18.5 },
      { "source": "github", "type": "commits_365d", "value": 412, "contribution": 8.2 },
      { "source": "x", "type": "account_age_days", "value": 1850, "contribution": 15.3 },
      { "source": "phone", "type": "verified", "value": 1, "contribution": 5.0 },
      { "source": "passport", "type": "stamp_score", "value": 24, "contribution": 14.7 },
      { "source": "ens", "type": "registered_days", "value": 412, "contribution": 6.3 },
      { "source": "fid", "type": "active", "value": 1, "contribution": 5.0 }
    ]
  },
  "error": null
}
```

**Errors:**
- `404 HANDLE_NOT_FOUND` — handle has never been verified by anyone
- `400 INVALID_HANDLE_FORMAT` — handle format unparseable
- `429 RATE_LIMITED`

---

### `GET /v1/me`

**Authenticated.** Returns the authenticated user's own data.

**Response:**

```json
{
  "data": {
    "id": "uuid",
    "primary_handle": "yassine.eth",
    "score": 73,
    "confidence": 0.81,
    "tier": "pro",
    "signals_connected": ["github", "x", "phone", "passport"],
    "created_at": "2026-01-15T10:00:00Z"
  },
  "error": null
}
```

---

### `POST /v1/signals/connect`

**Authenticated.** Initiate an OAuth flow or attestation for a new signal.

**Body:**

```json
{
  "source": "github" | "x" | "google" | "phone" | "worldcoin" | "passport" | "ens" | "fid",
  "redirect_url": "https://app.huma.dev/dashboard"
}
```

**Response:**

```json
{
  "data": {
    "redirect_to": "https://github.com/login/oauth/authorize?..."
  },
  "error": null
}
```

For sources like `phone` or `passport`, returns a one-time verification flow instead of an OAuth URL.

---

### `DELETE /v1/signals/:source`

**Authenticated.** Disconnect a signal source.

**Response:**

```json
{
  "data": { "disconnected": true, "score_changed": true },
  "error": null
}
```

---

### `GET /v1/signals/:source`

**Authenticated.** Get raw signal data for a connected source.

---

### `POST /v1/api-keys`

**Authenticated.** Create a new API key.

**Body:**

```json
{ "name": "Production server", "tier": "free" }
```

**Response (201):**

```json
{
  "data": {
    "id": "uuid",
    "name": "Production server",
    "key": "huma_sk_a1b2c3d4e5f6...",
    "tier": "free",
    "daily_limit": 100,
    "created_at": "2026-05-15T14:23:00Z"
  },
  "error": null
}
```

⚠️ The full key is shown only once. Store it securely.

---

### `GET /v1/api-keys`

**Authenticated.** List your API keys.

---

### `DELETE /v1/api-keys/:id`

**Authenticated.** Revoke an API key.

---

### `POST /v1/webhooks`

**Authenticated, Pro+.** Create a webhook subscription.

**Body:**

```json
{
  "url": "https://your-app.com/webhooks/huma",
  "events": ["score.changed", "signal.added"],
  "threshold": 50
}
```

**Response:**

```json
{
  "data": {
    "id": "uuid",
    "url": "https://your-app.com/webhooks/huma",
    "secret": "whsec_...",
    "events": ["score.changed", "signal.added"]
  },
  "error": null
}
```

Webhooks are signed with HMAC-SHA256 using the secret. Verify the `X-Huma-Signature` header.

---

### `GET /v1/leaderboard`

**Public.** Top 100 highest-scoring verified users.

**Response:**

```json
{
  "data": {
    "leaderboard": [
      { "rank": 1, "handle": "vitalik.eth", "score": 98, "age_days": 3200 },
      { "rank": 2, "handle": "balajis.eth", "score": 96, "age_days": 2980 }
    ]
  },
  "error": null
}
```

---

### `GET /v1/verify`

**Public**, heavily cached (24h edge cache). The public key registry for verifying score signatures.

**Response:**

```json
{
  "data": {
    "active_key_id": "huma_pk_2026q2",
    "keys": [
      {
        "id": "huma_pk_2026q2",
        "algorithm": "ed25519",
        "public_key": "base64(32-byte ed25519 public key)",
        "valid_from": "2026-04-01T00:00:00Z",
        "valid_until": "2027-04-01T00:00:00Z",
        "rotation_reason": null
      },
      {
        "id": "huma_pk_2026q1",
        "algorithm": "ed25519",
        "public_key": "base64(...)",
        "valid_from": "2026-01-01T00:00:00Z",
        "valid_until": "2027-01-01T00:00:00Z",
        "rotation_reason": "scheduled-quarterly"
      }
    ]
  },
  "error": null
}
```

A signature whose `public_key_id` is not in this registry MUST be rejected by the verifier.

---

### `POST /v1/feedback`

**Authenticated, Pro+.** Report a real-world outcome for a handle you previously queried. Feeds the calibration of future scores. Apps that send feedback get free Pro tier; apps that send *verified* outcomes (with operator attestation) get free Team tier — contact support for upgrade.

**Body:**

```json
{
  "handle": "yassine.eth",
  "predicted_score": 73,
  "outcome": "human_confirmed",
  "confidence": 0.9,
  "context": "manual_review",
  "observed_at": "2026-05-15T14:23:00Z",
  "notes": "Verified via video call during KYC for our app."
}
```

- `outcome` ∈ `{ "human_confirmed", "bot_confirmed", "spam_account", "ban_evaded", "unknown" }`
- `context` ∈ `{ "user_reported", "manual_review", "automated_filter", "kyc", "other" }`
- `notes` is free text, max 500 chars, never echoed publicly

**Response (202):**

```json
{
  "data": { "accepted": true, "feedback_id": "uuid" },
  "error": null
}
```

Feedback is append-only and confidential between the reporting integration and HUMA. Other apps cannot query it. The data is used to calibrate per-source weighting; calibration adjustments are server-internal and never published in the breakdown.

---

### `GET /v1/me/export`

**Authenticated.** GDPR / Quebec Law 25 / CCPA right-to-access. Returns the full data HUMA holds about the authenticated user, as a downloadable JSON document.

**Response:**

```json
{
  "data": {
    "user": { "id": "...", "primary_handle": "...", "email": "...", "created_at": "..." },
    "handles": [ { "type": "github", "value": "yassine_xyz", "verified_at": "..." } ],
    "signals": [ /* all user_signals rows */ ],
    "scores": [ /* score history */ ],
    "api_keys": [ /* prefix + name, never hash */ ],
    "audit_log": [ /* user-scoped audit events */ ],
    "exported_at": "2026-05-15T14:23:00Z"
  },
  "error": null
}
```

Behavioral feature submissions are included in `signals` as hashed/bucketed values only — there is nothing rawer for HUMA to return.

---

### `DELETE /v1/me`

**Authenticated.** GDPR / Quebec Law 25 / CCPA right-to-erasure. Soft-deletes the user, disconnects all signals, revokes all API keys.

**Body:**

```json
{ "confirm": "delete my account permanently" }
```

The literal string must match. This is a guard against accidental DELETE.

**Response (200):**

```json
{
  "data": {
    "deleted_at": "2026-05-15T14:23:00Z",
    "purge_scheduled_at": "2026-06-14T14:23:00Z"
  },
  "error": null
}
```

Hard purge (overwriting PII columns with `NULL`) runs 30 days after the soft-delete, allowing recovery within the window via support. `audit_log` entries are anonymized (user_id set to NULL) at purge time, not deleted — compliance requires the action log.

---

### `GET /v1/stats`

**Public.** Global stats for marketing / homepage.

**Response:**

```json
{
  "data": {
    "total_verified_humans": 12453,
    "total_queries_24h": 84320,
    "total_apps_integrated": 47,
    "median_score": 56
  },
  "error": null
}
```

---

## Webhook Payloads

### `score.changed`

```json
{
  "type": "score.changed",
  "data": {
    "user_id": "uuid",
    "handle": "yassine.eth",
    "old_score": 65,
    "new_score": 73,
    "changed_at": "2026-05-15T14:23:00Z"
  }
}
```

### `signal.added`

```json
{
  "type": "signal.added",
  "data": {
    "user_id": "uuid",
    "source": "worldcoin",
    "added_at": "2026-05-15T14:23:00Z"
  }
}
```

### Signature verification (example, JS):

```js
import crypto from 'crypto';

function verifyWebhook(rawBody, signature, secret) {
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expected)
  );
}
```

---

## Error Codes Catalog

| Code | HTTP | Meaning |
|---|---|---|
| `INVALID_REQUEST` | 400 | Malformed JSON or missing fields |
| `INVALID_HANDLE_FORMAT` | 400 | Handle couldn't be parsed |
| `INVALID_CONFIRMATION` | 400 | DELETE /v1/me confirmation string didn't match |
| `AUTH_REQUIRED` | 401 | Endpoint or param requires authentication (e.g. `?fresh=true`) |
| `INVALID_API_KEY` | 401 | Missing or invalid API key |
| `INSUFFICIENT_TIER` | 403 | Feature requires Pro/Team/Enterprise |
| `HANDLE_NOT_FOUND` | 404 | Handle has no record |
| `UNKNOWN_PUBLIC_KEY` | 410 | Signature verification failed: public_key_id rotated out of validity window |
| `RATE_LIMITED` | 429 | Daily or per-second limit exceeded |
| `INTERNAL_ERROR` | 500 | Server error; retryable |
| `SIGNATURE_FAILED` | 500 | Signing service unavailable — response withheld rather than served unsigned |
| `SERVICE_UNAVAILABLE` | 503 | Maintenance or overload; retry with backoff |

---

## Versioning Policy

- Backwards-incompatible changes go in a new major version (`/v2/`)
- Old versions supported for 12 months minimum
- Sunset announced via Status page + email + 30-day deprecation header (`Sunset:`)
- Additions to response objects are non-breaking (clients should ignore unknown fields)
- New fields can be added; existing fields are never removed within a major version

## OpenAPI / Swagger

OpenAPI 3.1 spec is auto-generated from route handlers using `@hono/zod-openapi`.
- Served at: `https://api.huma.dev/v1/openapi.json`
- Interactive docs at: `https://docs.huma.dev/api`

## SDK Plans (not for MVP)

When inbound demand justifies it:
- JavaScript/TypeScript (npm: `@huma-protocol/sdk`)
- Python (pip: `huma-sdk`)
- Go (`github.com/huma-protocol/huma-go`)
- Rust (`crates.io: huma`)

Until then: REST is the SDK.

## cURL Quick Reference

```bash
# Get a score (no auth)
curl https://api.huma.dev/v1/score/vitalik.eth

# Get a score with full signals (with auth)
curl https://api.huma.dev/v1/score/vitalik.eth?include=signals \
  -H "Authorization: Bearer huma_sk_xxx"

# Force fresh recompute
curl https://api.huma.dev/v1/score/vitalik.eth?fresh=true \
  -H "Authorization: Bearer huma_sk_xxx"

# Get leaderboard
curl https://api.huma.dev/v1/leaderboard

# Create API key (from authenticated session)
curl https://api.huma.dev/v1/api-keys \
  -H "Authorization: Bearer huma_sk_xxx" \
  -H "Content-Type: application/json" \
  -d '{"name": "My App", "tier": "free"}'
```
