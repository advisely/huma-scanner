# Week 4 — Public API

Goal: the API. Hono on Cloudflare Workers. API keys. Rate limiting. Docs. This is the product.

By Sunday night: developers can curl `api.huma.dev/v1/score/{handle}` with a key and get a real response.

---

## The Master Prompt

```
Continuing HUMA Protocol. Week 3 done — scoring engine works. Now Week 4:
ship the public API.

Read:
- /CLAUDE.md (the canonical rules)
- /docs/MOAT.md  ← Layer 1 (attestation) ships THIS week
- /docs/ARCHITECTURE.md (API + Attestation sections)
- /docs/API_SPEC.md (the contract — implement exactly this, including signatures)
- /docs/DATABASE_SCHEMA.md (sections: api_keys, api_usage, signing_keys)
- /docs/SECURITY.md (sections: authentication, rate limiting, CORS,
  logging hygiene, Signing Key Rotation)
- This file

Stack: Hono on Cloudflare Workers. Connects to Supabase (postgres.js)
and Upstash Redis (rate limiting). Uses the @huma/scoring package
from week 3 and the new @huma/attestation package (built in Task 4.5).

Confirm read, then ask me to start Task 1.
```

---

## Task 1: Bootstrap apps/api

```
Task 1: Bootstrap the Cloudflare Workers API project.

In apps/api/, set up:
- Hono v4
- Wrangler (Cloudflare Workers CLI)
- TypeScript strict
- @hono/zod-openapi for typed routes + auto-OpenAPI generation
- @hono/zod-validator
- postgres.js for Supabase queries
- @upstash/redis (REST API) for rate limiting

Files:
- wrangler.toml — worker config, env vars, custom routes (api.huma.dev/v1/*)
- src/index.ts — Hono app entry
- src/routes/*.ts — one file per route group
- src/middleware/*.ts — auth, rate-limit, cors, logging
- src/lib/db.ts — postgres client factory
- src/lib/redis.ts — Upstash Redis client

Set up local dev: `wrangler dev` should run on :8787, connect to
local Supabase instance.

Add npm scripts:
- "dev": "wrangler dev"
- "deploy": "wrangler deploy"
- "typecheck": "tsc --noEmit"

Confirm: GET http://localhost:8787/ returns a JSON hello.
```

---

## Task 2: API key system

```
Task 2: Implement API keys.

Schema migration 0008_api_keys.sql per DATABASE_SCHEMA.md:
- api_keys table with key_hash (Argon2id)
- api_usage table for per-request logging

Key generation utility in packages/scoring or a new packages/auth:
- generateApiKey() → { prefix, fullKey, hash }
- fullKey format: "huma_sk_" + 32 chars base32 (Crockford alphabet)
- prefix = first 12 chars (e.g. "huma_sk_a1b2")
- hash = argon2id(fullKey)

Dashboard route /dashboard/api-keys (apps/web):
- POST: create a key, show full key ONCE in a modal, never again
- GET list: shows prefix, name, tier, usage, last used
- DELETE/revoke: sets revoked_at

API middleware src/middleware/auth.ts in apps/api:
- Reads Authorization: Bearer huma_sk_...
- Looks up by prefix in api_keys
- Verifies hash via argon2 verify
- If valid + not revoked, attaches { apiKey, userId, tier } to context
- If invalid, returns 401 INVALID_API_KEY

Test: create a key via the dashboard, hit a stub /v1/me endpoint with
that key, see auth pass.
```

---

## Task 3: Rate limiting

```
Task 3: Per-key rate limiting via Upstash Redis sliding window.

Use @upstash/ratelimit:

const dailyLimiter = new Ratelimit({
  redis: ...,
  limiter: Ratelimit.slidingWindow(limit, "1 d"),
});

const burstLimiter = new Ratelimit({
  redis: ...,
  limiter: Ratelimit.slidingWindow(perSecond, "1 s"),
});

Middleware src/middleware/rate-limit.ts:
- Reads { tier, apiKeyId } from auth context
- Looks up tier config (daily, per-second limits)
- Checks both limiters by api_key_id
- If allowed, adds X-RateLimit-* response headers
- If exceeded, returns 429 RATE_LIMITED with reset time

Tier limits (from /docs/PRICING.md):
- free: 100/day, 1/s
- pro: 10000/day, 10/s
- team: 100000/day, 50/s
- enterprise: configured per-key

For unauthenticated requests to public endpoints, rate-limit by IP
(SHA-256 hashed) with strict limits: 30/hour.

Note: `?fresh=true` is rejected on unauthenticated requests with 401
AUTH_REQUIRED. Authenticated requests with `?fresh=true` cost 10× quota.
```

---

## Task 4.5: Attestation (Moat Layer 1) — **DO NOT SKIP**

```
Task 4.5: Build the @huma/attestation package and wire signing into the
score response.

Why: every clone of this codebase can copy the API + schema + scoring,
but they cannot sign with our key. The signature is the brand. See
/docs/MOAT.md Layer 1.

In packages/attestation/:
- src/sign.ts → sign(payload: object, privateKey: Uint8Array): string
- src/verify.ts → verify(payload, signature, publicKey): boolean
- src/canonical.ts → canonicalize(obj): string  (RFC 8785-style: sorted
  keys, no whitespace, UTF-8, numbers normalized)
- Use @noble/ed25519 (Workers-compatible, no native modules)
- 100% test coverage including: round-trip, tampered payload rejection,
  key-not-in-registry rejection, replay across keys

Schema migration 0009_signing_keys.sql per DATABASE_SCHEMA.md:
- signing_keys table (id, algorithm, public_key, valid_from, valid_until,
  rotation_reason)
- Partial unique index enforcing one active key
- Public RLS read policy

Initial key generation (one-time, run locally with care):
  pnpm tsx scripts/generate-initial-signing-key.ts
This outputs:
  HUMA_SIGNING_PRIVATE_KEY_ACTIVE=base64(...)
  Insert into Cloudflare Workers Secrets via `wrangler secret put`.
  AND inserts the matching public_key row in signing_keys with
  id='huma_pk_2026q2', valid_until=NULL.

Rotation script:
- scripts/rotate-signing-key.ts per the procedure in /docs/SECURITY.md
  "Signing Key Rotation". Wire it but don't run it in week 4.

API integration in apps/api:
- src/lib/signer.ts loads the active private key from env on cold start,
  exposes signResponse(dataObj) → { signature, public_key_id }
- src/middleware/sign.ts wraps any handler that returns score data and
  adds public_key_id + signature to the data envelope
- If signing fails, return 500 SIGNATURE_FAILED. Never serve unsigned.

New endpoint: GET /v1/verify
- Returns active_key_id + all keys with their validity windows
- Cache-Control: public, s-maxage=86400 (24h edge cache)
- Public, no auth required

Update GET /v1/score/:handle to include public_key_id + signature in the
response envelope per /docs/API_SPEC.md.

Test:
- Hit /v1/score/yassine.eth, take the response.data, compute
  canonicalize(data minus signature), verify with the public key from
  /v1/verify — MUST return true.
- Tamper one byte of data.score, signature MUST fail to verify.
```

---

---

## Task 4: GET /v1/score/:handle

```
Task 4: The hero endpoint.

Per /03-architecture/API_SPEC.md.

src/routes/score.ts:

GET /v1/score/:handle
Query params: ?include=signals&fresh=true

Steps:
1. Parse handle, detect type (eth address, ENS, FID, @username, hash)
2. Look up user_id from user_handles table
3. If not found, return 404 HANDLE_NOT_FOUND
4. Check user_scores cache (unless ?fresh=true):
   - If expires_at > now, return cached
5. If cache miss or fresh, load signals from current_signals_per_user
   view, call computeScore() from @huma/scoring
6. Upsert into user_scores with new expires_at = now + 1h
7. Log to api_usage (api_key_id, endpoint, status, response_time)
8. Return response per API_SPEC.md envelope

Performance target: p50 < 50ms (cached), p95 < 200ms (cache miss).

Add response caching at the edge:
- Cache-Control: public, s-maxage=300, stale-while-revalidate=600
- Vary on Authorization header (so different tiers get different cache)

Test with curl:
curl https://api.huma.dev/v1/score/yassine.eth \
  -H "Authorization: Bearer huma_sk_xxx"
```

---

## Task 5: Other v1 endpoints

```
Task 5: Implement remaining v1 endpoints from API_SPEC.md.

In order of importance:
- GET /v1/me (authenticated user's own data)
- GET /v1/stats (public, global counts)
- GET /v1/leaderboard (top 100 scores, public)
- POST /v1/api-keys (create new key)
- GET /v1/api-keys (list user's keys)
- DELETE /v1/api-keys/:id (revoke)

Use @hono/zod-openapi for each route to get type-safe + auto-documented.

OpenAPI spec served at:
GET /v1/openapi.json

Build a Mintlify or Fumadocs site at docs.huma.dev that consumes the
OpenAPI spec and renders the reference. For MVP, skip this and just
serve raw openapi.json + a simple "/" route at docs.huma.dev with a
manually-written quickstart in Markdown.
```

---

## Task 6: Custom domain + production deploy

```
Task 6: Deploy to api.huma.dev.

In Cloudflare:
1. Add api.huma.dev as a Workers route to your worker
2. Configure custom domain in wrangler.toml
3. Set all production env vars via `wrangler secret put`:
   - SUPABASE_URL
   - SUPABASE_SERVICE_ROLE_KEY
   - UPSTASH_REDIS_REST_URL
   - UPSTASH_REDIS_REST_TOKEN
   - TOKEN_ENCRYPTION_KEY (must match the web app's)

Set up GitHub Actions deploy on main:
- .github/workflows/deploy-api.yml
- Triggers on push to main if apps/api/** or packages/** changed
- Runs typecheck, tests, then `wrangler deploy`

Test: hit https://api.huma.dev/v1/stats from production. Should return
real numbers from the database.
```

---

## Task 7: Docs site

```
Task 7: Minimal docs site at docs.huma.dev.

Two paths:
A) Mintlify hosted (5-min setup, free tier OK): mintlify.com
B) fumadocs in apps/web (more work, but you own it)

Pick A for v1. Mint a free Mintlify account, set up docs.huma.dev,
write:

/quickstart
  - Get an API key
  - Make your first call
  - Code samples in curl, JS, Python

/api-reference
  - Auto-generated from openapi.json
  - All endpoints with examples

/concepts
  - What is a humanity score?
  - How does scoring work?
  - Signal sources

/changelog
  - Just an empty page for now

/support
  - Email contact: support@huma.dev
  - Discord/Telegram links (set these up next week)

Style Mintlify to match HUMA brand (dark mode, pulse green accent).
```

---

## Definition of Done for Week 4

- [ ] apps/api running on Cloudflare Workers at api.huma.dev
- [ ] API key creation + revocation + listing in dashboard
- [ ] Rate limiting working (test by hitting > 100 in a minute on free)
- [ ] GET /v1/score/:handle returns real data with caching
- [ ] All MVP endpoints from API_SPEC.md implemented
- [ ] OpenAPI spec served and accurate
- [ ] Docs site live at docs.huma.dev
- [ ] CI deploys API on main push

---

## Time Estimate

- Sat: Tasks 1-4 (~7 hours) — getting the API to localhost calling
- Sun: Tasks 5-7 (~5 hours) — endpoints, deploy, docs

---

## Common Gotchas

- **Cloudflare Workers don't have Node.js APIs.** Use Web Fetch, not `node-fetch`. Use `crypto.subtle`, not `crypto`. Argon2 needs a Worker-compatible package (`@noble/hashes` or `argon2-browser`).
- **postgres.js on Workers:** use the `postgres` package with `prepare: false` and a connection string pointing to Supabase's connection pooler (port 6543, not 5432).
- **Upstash REST API:** works on Workers; the regular Redis client doesn't.
- **CORS for public endpoints:** allow `*` for `/v1/score/*` and `/v1/stats`. Allowlist origins for authenticated routes.
- **Argon2 is slow.** Cache verified API keys in memory for 60s per worker instance.

---

## Marketing Beat

```
Day 28 update: HUMA's public API is live.

curl https://api.huma.dev/v1/score/vitalik.eth
→ { "score": 96, "confidence": 0.94, ... }

Free 100 req/day. Docs at docs.huma.dev. 
Built solo with @claudeai Code. 
Next week: Chrome extension. 

[code snippet screenshot]
```

By now you've been posting weekly. People notice consistency. The
extension launch next week is the moment that goes wide.
