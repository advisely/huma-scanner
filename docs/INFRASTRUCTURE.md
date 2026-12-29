# Infrastructure

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Where everything runs, why, and how it connects. Updated as the stack evolves.

## Topology Overview

```
                          ┌──────────────────┐
                          │  huma.dev / app  │
                          │   (Vercel CDN)   │
                          └────────┬─────────┘
                                   │
                          ┌────────▼─────────┐
                          │  api.huma.dev    │
                          │  (CF Workers)    │
                          └────────┬─────────┘
                                   │
            ┌──────────────────────┼──────────────────────┐
            │                      │                      │
   ┌────────▼─────────┐  ┌─────────▼─────────┐  ┌─────────▼─────────┐
   │   Supabase       │  │   Upstash Redis   │  │  Twilio / Resend  │
   │  (PG + Auth)     │  │  (rate limiting)  │  │   (verify/email)  │
   └──────────────────┘  └───────────────────┘  └───────────────────┘
            │
   ┌────────▼─────────┐
   │  Storage / Vault │
   │  (encrypted)     │
   └──────────────────┘
```

## Layer Details

### Edge / CDN (Cloudflare)
- DNS for huma.dev
- Edge caching for static assets
- WAF rules (block obvious attacks)
- DDoS protection (built-in)
- Custom domains for Workers

### Web (Vercel)
- Next.js 15 app for huma.dev (marketing) and app.huma.dev (dashboard)
- Edge functions for auth-sensitive routes
- Image optimization via @vercel/og
- Free tier: 100 GB/mo bandwidth, generous build minutes
- Region: auto-detected per user (global)

### API (Cloudflare Workers)
- Hono router on Workers runtime
- Custom domain: api.huma.dev
- Global distribution: ~200 PoPs
- Cold start: ~10ms (vs 100ms+ for Lambda)
- Free tier: 100K requests/day, then $0.50/M
- Wrangler-managed secrets, env vars

### Database (Supabase)
- Managed Postgres 15+
- Built-in auth (OAuth + magic links)
- Row-Level Security on every table
- Real-time subscriptions (not used yet, available for later)
- Free tier: 500 MB DB, 50K MAU, 2 GB egress/mo
- Pooler endpoint for Workers (port 6543)
- Direct endpoint for Vercel server functions (port 5432)
- Region: AWS us-east-1 by default, can pin EU for compliance

### Cache + Rate Limiting (Upstash)
- Redis-compatible REST API (works on Workers)
- Sliding window rate limiters per API key
- Score cache (1h TTL)
- Free tier: 10K commands/day
- Region: global replication

### Auth Provider Integrations
Three patterns:
1. **OAuth via Supabase Auth** (GitHub, Google, Twitter): we use Supabase's provider config
2. **OAuth manual** (Discord, Farcaster — future): we implement ourselves
3. **API lookup** (Human Passport): server-side API calls with our key
4. **Verification flow** (Twilio Phone): two-step SMS verification

### Transactional Services
- **Twilio Verify:** phone SMS verification ($0.05 per attempt)
- **Resend:** transactional + marketing email (3K/mo free)
- **Stripe:** subscription payments (2.9% + $0.30 per transaction)

### Observability
- **PostHog** (EU or US): product analytics, feature flags, session replay (off by default)
- **Sentry:** error tracking for web + API
- **Better Stack:** uptime monitoring + log aggregation + status page
- **Cloudflare Analytics:** request-level data on Workers

### Chrome Extension Distribution
- **Chrome Web Store:** primary distribution (manual upload via Developer Dashboard)
- Firefox Add-ons: Phase 2
- Edge Add-ons: auto-syncs from Chrome (no separate work)

### Docs
- **Mintlify:** docs.huma.dev (hosted, free tier)
- Reads our openapi.json
- Custom domain via CNAME

## Environment Tiers

```
local (dev)
  ↓ git push
preview (Vercel preview URLs for PRs)
  ↓ merge to main
production
```

For solo founder mode, skip a staging tier. Use a `huma-staging` Supabase project only when testing destructive migrations.

## Domains and Subdomains

| Subdomain | Service | Purpose |
|---|---|---|
| huma.dev | Vercel | Marketing |
| app.huma.dev | Vercel | Dashboard |
| api.huma.dev | Cloudflare Workers | Public API |
| docs.huma.dev | Mintlify | Documentation |
| status.huma.dev | Better Stack | Status page |
| blog.huma.dev | Vercel (Next.js) | Blog (could be subpath /blog instead) |

## DNS Configuration (Cloudflare)

| Type | Name | Content | Proxied |
|---|---|---|---|
| A | huma.dev | 76.76.21.21 (Vercel) | No |
| CNAME | www | huma.dev | No |
| CNAME | app | cname.vercel-dns.com | No |
| CNAME | api | (auto-created by CF Workers) | Yes |
| CNAME | docs | cname.mintlify.app | No |
| CNAME | status | (Better Stack CNAME) | No |
| TXT | @ | (Resend SPF record) | — |
| TXT | resend._domainkey | (DKIM) | — |
| TXT | _dmarc | v=DMARC1; p=quarantine; rua=mailto:dmarc@huma.dev | — |

## Free Tier Capacity Math

How long can we run on free tiers?

| Service | Free Capacity | Approx. user limit |
|---|---|---|
| Vercel | 100 GB bandwidth/mo | ~50K active users browsing dashboard |
| Cloudflare Workers | 100K req/day | ~1K active API users at moderate load |
| Supabase | 500 MB DB | ~100K users with full signal history |
| Supabase | 50K MAU | 50K monthly active users |
| Upstash | 10K commands/day | ~2K active API users |
| Resend | 3K emails/mo | ~3K signups/mo + transactional |
| Twilio Verify | None free; ~$0.05 each | budget $25-50/mo for phone verifications |
| PostHog | 1M events/mo | ~10K daily active users |
| Better Stack | 10 monitors, 1 GB logs/mo | sufficient for years |
| Sentry | 5K errors/mo | hopefully much more than we'll have |

The first bottleneck (around 1-5K daily API users) will be Cloudflare Workers and Upstash. Both upgrade for ~$5-25/mo.

The DB bottleneck (around 100K users) will be Supabase's free tier DB size. Upgrades to $25/mo.

Total infrastructure cost at 100K users (rough): ~$100-200/mo. Sustainable on free tier through your first 10K users.

## Backup Strategy

- **Supabase:** auto-daily backups on Pro tier ($25/mo). On free, manual `pg_dump` weekly to S3 or your laptop.
- **Cloudflare Workers:** code is in git, no state to back up
- **Vercel:** code is in git
- **User-uploaded data:** we don't accept uploads (intentional simplification)

Test restore process quarterly. Document the runbook in this folder.

## Disaster Recovery

| Scenario | Recovery time | Plan |
|---|---|---|
| Vercel down | 0 mins (you don't switch) | Status page; wait |
| Cloudflare down | 0 mins | Status page; wait |
| Supabase down | 0 mins (no failover currently) | Status page; communicate |
| Account compromise of your Supabase account | 4 hours | Recover via Supabase support; new project as fallback |
| Cloudflare account compromise | 4 hours | Recover via support; DNS at registrar can override |
| Domain expires | n/a | Auto-renew, lock domain at registrar |
| Database corruption | 4-24 hours | Restore from backup; data loss = time since last backup |
| All of your devices stolen | 1-7 days | All systems accessible from any device with MFA + recovery codes |

Document recovery codes for:
- Cloudflare
- Supabase
- Vercel
- Stripe
- GitHub
- Domain registrar
- Email
- Google/Apple ID

Print them. Lock them in a safe.

## Performance Targets

| Surface | Target |
|---|---|
| Landing page LCP | < 1.2s |
| Dashboard FCP | < 1s |
| API p50 latency | < 50ms (cached) |
| API p95 latency | < 200ms (cache miss) |
| API p99 latency | < 500ms |
| Chrome extension badge inject | < 50ms |
| Score recompute | < 100ms |

Measured via PostHog (web vitals) and Better Stack (synthetic checks).

## Security Layers

- TLS 1.3 enforced everywhere
- HSTS preload submitted
- Strict CSP headers
- SameSite=Strict cookies
- X-Frame-Options: DENY
- X-Content-Type-Options: nosniff
- Cloudflare WAF + bot management
- Argon2id for API key hashing
- AES-GCM for OAuth token storage
- Daily automated dependency scanning (Dependabot)
- Monthly secrets rotation reminder
- Annual external pen-test once revenue justifies

## Future Infrastructure Decisions

### When to add a Solana RPC node
Phase 4. Use Helius or Triton initially (managed). Self-host once we have meaningful chain volume.

### When to introduce a dedicated DB read replica
When read load > 80% of single-instance capacity. Supabase Pro tier includes this.

### When to migrate off Workers to a beefier compute
If we hit Worker CPU limits (50ms per request). The scoring computation runs locally in <10ms, so we're nowhere close yet.

### When to add a CDN beyond Vercel/CF
We probably don't. Both already have global edges. Adding Akamai-style CDN is for unusual edge cases.

### When to multi-region the DB
When EU customers demand data residency. Spin up a separate Supabase project in eu-west, replicate via logical replication.
