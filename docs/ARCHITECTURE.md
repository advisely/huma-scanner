# Architecture

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

The system in one diagram, then in detail.

## High-Level Diagram

```
                    ┌──────────────────────────────┐
                    │   Marketing Site (Vercel)    │
                    │   huma.dev                    │
                    │   - Landing                   │
                    │   - Pricing                   │
                    │   - Docs                      │
                    └──────────────┬───────────────┘
                                   │
                                   ▼
┌─────────────┐     ┌──────────────────────────────┐     ┌──────────────┐
│             │     │                              │     │              │
│  Chrome     ├────►│     Web App (Vercel)         ├────►│  Supabase    │
│  Extension  │     │     app.huma.dev             │     │  - Postgres  │
│             │     │     - Dashboard              │     │  - Auth      │
└─────────────┘     │     - OAuth flows            │     │  - Vault     │
                    │     - API key mgmt           │     │  - RLS       │
                    └──────────────┬───────────────┘     └──────┬───────┘
                                   │                            │
                                   ▼                            │
                    ┌──────────────────────────────┐            │
                    │   API (Cloudflare Workers)   ├────────────┘
                    │   api.huma.dev               │
                    │   - GET /v1/score/{handle}   │
                    │   - GET /v1/me               │
                    │   - POST /v1/signals/connect │
                    │   - POST /v1/feedback        │  ← outcomes (Month 3+)
                    │   - GET  /v1/verify          │  ← public key registry
                    │   - Auth (API keys)          │
                    │   - Rate limit (Upstash)     │
                    │   - Ed25519 sign every score │  ← attestation (Week 4)
                    └──────────────┬───────────────┘
                                   │
              ┌────────────────────┼────────────────────┐
              ▼                    ▼                    ▼
       ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
       │   GitHub     │     │   X / Twitter│     │   Human      │
       │   OAuth      │     │   OAuth      │     │   Passport   │
       └──────────────┘     └──────────────┘     └──────────────┘

       ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
       │   Google     │     │   Twilio     │     │   Worldcoin  │
       │   OAuth      │     │   Verify     │     │   IDKit      │
       └──────────────┘     └──────────────┘     └──────────────┘
```

## Components

### Marketing Site (`apps/web` — public routes)
- **Stack:** Next.js 15 App Router, Tailwind, shadcn/ui, deployed on Vercel
- **Routes:** `/`, `/pricing`, `/docs`, `/blog`, `/about`
- **Purpose:** Convert visitors to sign-ups
- **Data:** mostly static; live score lookup widget hits API

### Web App (`apps/web` — authenticated routes)
- **Stack:** Same Next.js project
- **Routes:** `/dashboard`, `/signals`, `/api-keys`, `/settings`, `/leaderboard`
- **Purpose:** Sign in, connect signals, manage API keys, view your score
- **Auth:** Supabase Auth (OAuth providers: GitHub, Google, X, email magic link)

### API (`apps/api`)
- **Stack:** Hono on Cloudflare Workers. (The earlier FastAPI-on-Railway "fallback" option is removed — see `CLAUDE.md` and `TECH_STACK.md`. If Workers can't host something, we add a Node service, not a Python one.)
- **Routes:** versioned under `/v1/`
- **Purpose:** the actual product — score lookups, signal management, attestation signing, integration feedback intake
- **Auth:** API key (Argon2id-hashed) in `Authorization: Bearer huma_sk_...` header
- **Rate limit:** Upstash Redis sliding window — by API key when authenticated, by SHA-256-hashed IP for unauthenticated public reads (30 req/hour)
- **Signing:** Ed25519 via `@noble/ed25519`; private key from Cloudflare Workers Secrets, never the DB.

### Chrome Extension (`apps/extension`)
- **Stack:** Manifest v3, TypeScript, esbuild
- **Purpose (Phase 1):** Inject HUMA score badge next to usernames on X, Farcaster
- **Purpose (Phase 1 extension, Week 5+):** Compute behavioral entropy features client-side (typing cadence, scroll rhythm, pointer entropy, session shape, device entropy) and submit derived hashed/bucketed features only. Raw events never leave the browser.
- **Data:** Calls public API with anonymous read-only key + per-install local cache (24h)

### Attestation Service (`packages/attestation`)
- **Stack:** Pure TypeScript, `@noble/ed25519`
- **Purpose:** Sign every score response; expose a `verify()` helper for SDKs
- **Key storage:** Cloudflare Workers Secrets (production), `.env.local` (dev). Keys are rotated quarterly; public keys remain valid for verification 12 months past rotation.
- **Public key registry:** `GET /v1/verify` returns the list of valid public keys + their validity windows.

### Integration Feedback (Month 3+)
- **Endpoint:** `POST /v1/feedback` — apps report outcomes (`human_confirmed`, `bot_confirmed`, `spam_account`, `ban_evaded`) tied to handles they queried
- **Storage:** `integration_feedback` table, append-only
- **Use:** server-only per-source calibration weights. **Not exposed in the breakdown or OpenAPI spec.**

### Database (Supabase Postgres)
- See `DATABASE_SCHEMA.md` for full schema
- RLS on every table
- Migrations in `db/migrations/`
- Backups: Supabase auto-backups (free tier) + weekly pg_dump to S3 (paid backup later)

### Scoring Engine (`packages/scoring`)
- **Stack:** Pure TypeScript, no external deps
- **Why a package:** shared between API (server-side computation) and dashboard (preview/explain)
- **Inputs:** array of `Signal` records
- **Outputs:** `{ score: 0-100, confidence: 0-1, breakdown: SignalContribution[] }`
- See `SCORING_ALGORITHM.md` for the formula

### Signal Collectors (`packages/signals`)
- **Stack:** TypeScript modules, one per source
- **Each module exports:**
  - `connect(userId)` — initiates OAuth or verification flow
  - `fetch(userId)` — pulls current signal data
  - `score(rawData)` — converts raw data to normalized signal record
- **Pattern:** sources are pluggable; adding a new one means dropping a new module

## Data Flow: User Connects GitHub

```
1. User clicks "Connect GitHub" in dashboard
2. Web App redirects to GitHub OAuth
3. GitHub redirects back to /auth/callback/github with code
4. Web App exchanges code for access_token via API
5. API stores encrypted access_token in user_signals table
6. API fetches GitHub profile data (account age, repos, commits)
7. API stores raw signal in user_signals.raw_data (JSONB)
8. API enqueues score recomputation
9. Worker recomputes score, updates user_scores cache
10. User sees updated score in dashboard
```

## Data Flow: Third-Party App Queries Score

```
1. App calls GET https://api.huma.dev/v1/score/yassine.eth
   with Authorization: Bearer huma_sk_xxx
2. Cloudflare Worker:
   - Validates API key (hash lookup in Postgres)
   - Checks rate limit (Upstash Redis sliding window)
   - Looks up user by handle (multiple resolution strategies)
3. Worker checks score cache:
   - If cached < 1hr, return cached
   - Else trigger recompute
4. Score computed from current signals
5. Response cached and returned:
   {
     "score": 73,
     "age_days": 412,
     "confidence": 0.81,
     "signals": ["github_3y", "x_active_2y", "phone_verified"]
   }
```

## Why Cloudflare Workers for the API

- **Free tier:** 100K requests/day, scales to millions cheaply
- **Edge-deployed:** sub-50ms global latency
- **No cold starts:** unlike Vercel serverless functions
- **Hono framework:** fast, ergonomic, TypeScript-native
- **Upstash + KV:** caching primitives built-in
- **`@noble/ed25519` works on Workers** — pure JS, no native modules, fits the runtime

Trade-off: less mature ecosystem than Node/Express. If you hit a wall, write a small Node companion service on Railway — but stay in TypeScript. The earlier note about a FastAPI fallback is retracted.

## Monorepo Layout

```
huma-protocol/
├── apps/
│   ├── web/                 # Next.js dashboard + marketing
│   ├── api/                 # Hono on Cloudflare Workers
│   └── extension/           # Chrome extension (badges + behavioral collector)
├── packages/
│   ├── scoring/             # Score computation library
│   ├── signals/             # Signal collectors (one module per source)
│   ├── attestation/         # Ed25519 sign / verify, key registry helpers
│   ├── types/               # Shared TypeScript types
│   └── ui/                  # Shared React components (shadcn-based)
├── db/
│   └── migrations/          # SQL migrations, numbered
├── docs/                    # All project documentation (flat)
├── scripts/                 # One-off scripts (seed data, admin tools, key rotation)
├── .github/
│   └── workflows/           # CI: type check, lint, test, deploy
├── CLAUDE.md                # Contributor guide
├── README.md
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── biome.json
```

## Deployment Targets

| Component | Where | Why |
|---|---|---|
| Marketing + Dashboard | Vercel | Best Next.js experience, free hobby tier, automatic preview deploys |
| API | Cloudflare Workers | Edge, cheap, fast |
| Database | Supabase | Postgres + Auth + Storage, generous free tier |
| Redis (rate limit, cache) | Upstash | Free tier, REST API works on Workers |
| Email | Resend | 3K/mo free, developer-friendly |
| Analytics | PostHog | Free for 1M events/mo |
| Logs | Better Stack | Free tier sufficient |
| Domain DNS | Cloudflare | Free, fast, integrates with Workers |

## Performance Targets

| Metric | Target |
|---|---|
| API p50 latency | < 50ms (cached) |
| API p95 latency | < 200ms (cache miss) |
| API p99 latency | < 500ms |
| Score recompute time | < 100ms |
| Web app First Contentful Paint | < 1s |
| Web app Time to Interactive | < 2s |
| Chrome extension badge inject | < 200ms |

## Scaling Path (Don't Build This Yet)

When the free tier limits become real (~10K daily active integrations, ~1M queries/day):

- Move Postgres to dedicated Supabase tier ($25/mo)
- Add read replica for hot queries
- Move hot scoring path to Cloudflare KV instead of Postgres for sub-10ms reads
- Add a queue (Cloudflare Queues or Supabase Realtime) for async signal refresh
- Move billing to Stripe Billing
- Consider Cloudflare D1 (sqlite at edge) for global low-latency reads

None of this is week-1 work. Note it and move on.
