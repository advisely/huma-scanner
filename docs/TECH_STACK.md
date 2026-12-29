# Tech Stack

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Every choice + why. Claude Code should not introduce alternatives without explicit approval.

## The Stack

| Layer | Tool | Version target | Why |
|---|---|---|---|
| **Language** | TypeScript | 5.5+ | One language across server, client, extension |
| **Frontend framework** | Next.js | 15 (App Router) | Best DX for full-stack TS, Vercel-native, RSC |
| **Styling** | Tailwind CSS | 4.x | Fast iteration, no CSS files, AI tools generate it well |
| **UI components** | shadcn/ui | latest | Copy-paste, owned in repo, great defaults |
| **Icons** | Lucide React | latest | Free, comprehensive, consistent style |
| **Forms** | react-hook-form + zod | latest | Industry standard, type-safe |
| **Animations** | Framer Motion (sparingly) | latest | Only where it adds clarity |
| **API framework** | Hono | 4.x | Fast, TypeScript-native, runs on Workers |
| **API deployment** | Cloudflare Workers | — | Edge, cheap, no cold starts |
| **Score attestation** | `@noble/ed25519` | latest | Pure-JS Ed25519, runs on Workers, audited |
| **Behavioral hashing** | `@noble/hashes` + custom LSH | latest | SHA-256 + locality-sensitive hashing for behavioral features (extension-side) |
| **Database** | Postgres via Supabase | 16 | RLS, free tier, auth bundled |
| **ORM / DB client** | postgres.js | 3.x | Lightweight, no codegen step like Prisma |
| **Auth** | Supabase Auth | — | OAuth providers built-in, free |
| **Caching / rate limit** | Upstash Redis | — | REST API works on Workers, free tier |
| **Email** | Resend | — | Developer-friendly, 3K/mo free |
| **Phone verification** | Twilio Verify API | — | Battle-tested, cheap |
| **Validation** | zod | 3.x | Single schema for runtime + types |
| **Linter / formatter** | Biome | 1.x | One tool replaces ESLint+Prettier |
| **Package manager** | pnpm | 9+ | Fast, monorepo-friendly |
| **Testing — unit** | Vitest | 2+ | Fast, ESM-native |
| **Testing — e2e** | Playwright | 1.50+ | Best e2e tool, run in CI |
| **Logger** | pino | 9+ | Structured JSON logs |
| **Analytics** | PostHog | latest | Self-host option, free 1M events/mo |
| **Monitoring** | Better Stack (formerly Logtail) | — | Uptime + log aggregation, free tier |
| **Error tracking** | Sentry | latest | Free tier 5K errors/mo |
| **Docs** | Mintlify or fumadocs | — | Mintlify hosted; fumadocs if you want full control |
| **Browser ext bundler** | esbuild | 0.20+ | Fast, simple manifest v3 build |
| **CI** | GitHub Actions | — | Free for public repos |
| **Hosting (Web)** | Vercel | Hobby tier free | Next.js native |
| **Hosting (API)** | Cloudflare Workers | Free tier 100K req/day | Edge, fast |
| **DNS** | Cloudflare | Free | Integrates with Workers |

## What You're Explicitly NOT Using

| Tool | Why not |
|---|---|
| Prisma | Codegen step adds complexity; postgres.js + zod is enough |
| Drizzle | Maybe in v2; postgres.js for v1 |
| tRPC | Public API needs to be plain REST/OpenAPI for non-TS consumers |
| GraphQL | Overkill for one read-mostly endpoint |
| Redux / Zustand / Jotai | Server-side state via URL/Supabase; client state minimal |
| NestJS | Heavyweight; Hono is enough |
| ESLint + Prettier | Replaced by Biome (faster, single config) |
| MongoDB / DynamoDB | Postgres + RLS is the right answer |
| Firebase | Supabase is more open, cheaper at scale |
| Auth0 / Clerk | Supabase Auth is free and good enough |
| Stripe (in MVP) | Add at Month 4 when there's revenue |
| Any blockchain library (v1) | Not until v2 token launch. `@noble/ed25519` is a crypto library, not a blockchain library — it stays. |
| **FastAPI / Python anywhere in the stack** | Removed. Earlier drafts mentioned FastAPI on Railway as an API fallback; that option is retracted. If Workers can't host something, we add a Node service on Railway and stay in TypeScript. One language across the stack is non-negotiable. |

## Dependency Discipline

Rules for adding any new dependency:

1. **Search npm first.** Does the dep have > 100K weekly downloads? Active maintenance (commit in last 90 days)? No critical CVEs?
2. **Read the source.** If it's > 500 LOC for a "simple" utility, write it yourself.
3. **Check bundle size.** `bundlephobia.com`. Anything > 50KB needs justification.
4. **Add to `package.json` of the smallest workspace that needs it.** Don't hoist to root.
5. **Document why.** Add a comment in the PR.

## Versions to Pin

These get pinned exact (no `^` or `~`):
- Next.js (breaking changes between minors)
- React (paired with Next.js)
- Tailwind (config schema can change)
- Supabase JS client (auth flow can change)
- Biome (formatting can change)
- `@noble/ed25519` (any change here affects every score signature ever issued — pin and audit upgrades)
- `@noble/hashes` (behavioral feature hashing — same reason)

Everything else: caret range, monthly Renovate PRs.

## Environments

| Environment | Purpose | Branch | URL |
|---|---|---|---|
| Local | Solo dev | any | localhost:3000 |
| Preview | PR validation | feature/* | vercel preview URLs |
| Staging | Pre-production smoke test | staging | staging.huma.dev |
| Production | Real users | main | huma.dev |

Each environment has its own:
- Supabase project (free tier × 3 is fine)
- Cloudflare Worker deployment
- Upstash Redis instance
- Resend domain

## Local Development Setup (one-time)

```bash
# Prereqs: Node 22.23.2+, pnpm 11, Docker (for local Supabase if needed)
git clone https://github.com/yourname/huma-protocol
cd huma-protocol
pnpm install
cp .env.example .env.local
# Fill in .env.local with your Supabase, OAuth, Twilio keys
pnpm db:migrate         # Apply migrations
pnpm dev                # Starts web (3000) + api (8787)
```

## Cost Snapshot (Year 1, Realistic)

| Tool | Free tier covers | Paid breakpoint | Annual cost (year 1) |
|---|---|---|---|
| Vercel | Hobby (good for ~1M page views) | $20/mo Pro at scale | $0 |
| Supabase | 500 MB DB, 50K MAU | $25/mo Pro | $0–$25/mo from M6 |
| Cloudflare Workers | 100K req/day | $5/mo Workers Paid | $0–$5/mo from M6 |
| Upstash Redis | 10K commands/day | $0.20 per 100K | $0–$10/mo |
| Resend | 3K emails/mo | $20/mo for 50K | $0 |
| Twilio Verify | None — pay as you go | $0.05/verification | ~$50 for 1K verifications |
| PostHog | 1M events/mo | $0.0001/event | $0 |
| Sentry | 5K errors/mo | $26/mo Team | $0 |
| Better Stack | 1GB logs, 10 monitors | $25/mo Pro | $0 |
| Domain | — | $12–$30/year | $20 |

**Estimated cost of these services in year 1: $200–$800**, depending on user volume.

## Don't-Change Decisions

These were made carefully. If you want to change them, write a one-page ADR (architecture decision record) before the change.

- Monorepo with pnpm workspaces
- Next.js App Router (not Pages)
- TypeScript strict mode
- Supabase for DB + Auth (don't split)
- Hono on Cloudflare Workers for API
- Biome (not ESLint+Prettier)
- shadcn/ui (not a component library)
- postgres.js (not Prisma or Drizzle)

## ADR Template (for future changes)

```
# ADR-001: [Title]
Date: YYYY-MM-DD
Status: Proposed / Accepted / Superseded

## Context
What problem are we solving?

## Decision
What did we decide?

## Alternatives Considered
What else did we look at?

## Consequences
What changes as a result? What's the cost?
```

Store ADRs in `docs/adr/`.
