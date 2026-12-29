# Environment Setup

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

How to go from a fresh machine to a working dev environment in 30-60 minutes.

## Prerequisites

- macOS, Linux, or Windows with WSL2
- Git
- A modern terminal (iTerm2 / Warp / Windows Terminal)
- A modern code editor (VS Code, Cursor, Neovim)
- Anthropic API key (for Claude Code)

## Step 1: Install Tools

```bash
# Node.js 22.23.2+ via mise (preferred) or nvm
curl https://mise.run | sh
mise use --global node@20

# Or via nvm:
# curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash
# nvm install 20
# nvm use 20

# pnpm
npm install -g pnpm

# wrangler (Cloudflare Workers CLI)
pnpm add -g wrangler

# Supabase CLI
brew install supabase/tap/supabase
# or for Linux:
# curl -fsSL https://supabase.com/install.sh | sh

# Claude Code (the secret weapon)
npm install -g @anthropic-ai/claude-code

# Verify
node --version    # v20+
pnpm --version    # 9+
wrangler --version
supabase --version
claude --version
```

## Step 2: Clone Repo

```bash
git clone git@github.com:advisely/huma-scanner.git
cd huma-protocol
```

If the repo isn't created yet, scaffold per Week 1 build prompt instead.

## Step 3: Install Dependencies

```bash
pnpm install
```

This installs deps for all workspace packages and apps.

## Step 4: Set Up Environment Variables

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

You need to fill in real values for each. Here's what you need from each service:

### Supabase
1. Create project at supabase.com (free tier)
2. Get from "Project Settings → API":
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only, NEVER expose)
3. Get from "Project Settings → Database":
   - `DATABASE_URL` (use the connection pooler URL for port 6543)
   - `DIRECT_URL` (direct connection on port 5432)

### Upstash Redis
1. Create database at upstash.com (free tier)
2. Get from dashboard:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

### Encryption Key
Generate locally and store:

```bash
openssl rand -base64 32
```

Set as `TOKEN_ENCRYPTION_KEY` — this encrypts OAuth tokens at rest. CRITICAL: same value in dev, prod, and Workers. Lose it = lose all OAuth credentials.

### Twilio (Phone Verification)
1. Sign up at twilio.com (gets $15 trial credit)
2. Create a "Verify Service" in the console
3. Get:
   - `TWILIO_ACCOUNT_SID`
   - `TWILIO_AUTH_TOKEN`
   - `TWILIO_VERIFY_SERVICE_SID`

### Resend (Email)
1. Sign up at resend.com (free tier 3K emails/mo)
2. Verify your domain (huma.dev) with DNS records
3. Create API key:
   - `RESEND_API_KEY`
4. Set:
   - `EMAIL_FROM=hello@huma.dev`

### OAuth Providers (Configure in Supabase Dashboard)

For each provider you want to support, register an OAuth app and add credentials in Supabase Auth → Providers.

**GitHub:**
- Settings → Developer settings → OAuth Apps → New OAuth App
- Homepage URL: `https://app.huma.dev`
- Callback URL: `https://YOUR-PROJECT.supabase.co/auth/v1/callback`
- Get Client ID + Client Secret, paste into Supabase

**Google:**
- console.cloud.google.com → OAuth consent screen → Create OAuth client
- Authorized redirect URI: same Supabase callback
- Get Client ID + Secret

**Twitter (X):**
- developer.twitter.com → Create project → OAuth 2.0 settings
- Callback: same Supabase callback
- Get Client ID + Secret

Add `localhost:3000/auth/callback` and your Vercel preview URLs for dev.

### Human Passport
1. Sign up at developer.passport.xyz
2. Create a scorer
3. Get:
   - `HUMAN_PASSPORT_API_KEY`
   - `HUMAN_PASSPORT_SCORER_ID`

### Worldcoin (Phase 2)
Skip for v1 development.

### PostHog
1. Sign up at posthog.com (cloud, free tier)
2. Get project API key:
   - `NEXT_PUBLIC_POSTHOG_KEY`
   - `NEXT_PUBLIC_POSTHOG_HOST=https://app.posthog.com`

### Sentry
1. Create project at sentry.io
2. Get DSN:
   - `NEXT_PUBLIC_SENTRY_DSN`
   - `SENTRY_DSN` (for Workers)
   - `SENTRY_AUTH_TOKEN` (for source map upload during build)

### Stripe (when payments turn on)
1. Set up at stripe.com (test mode for dev)
2. Get keys:
   - `STRIPE_SECRET_KEY` (sk_test_...)
   - `STRIPE_PUBLISHABLE_KEY` (pk_test_...)
   - `STRIPE_WEBHOOK_SECRET` (whsec_...)

## Step 5: Set Up Database

Apply migrations to your local Supabase project:

```bash
# Link the local project to your Supabase remote
supabase link --project-ref YOUR_PROJECT_ID

# Push all migrations
supabase db push

# Or for ad-hoc local development, use Supabase local:
supabase start  # spins up local Postgres + Auth in Docker
supabase db reset  # applies migrations to local
```

For Week 1, the migrations table is empty — that's fine. Future weeks add migrations to `db/migrations/`.

## Step 6: Generate Types

```bash
supabase gen types typescript --project-id YOUR_PROJECT_ID > packages/types/src/database.ts
```

Re-run any time you add a migration.

## Step 7: Start Dev Server

```bash
# Web app (Next.js dashboard + marketing)
pnpm dev
# Opens http://localhost:3000

# API (in a separate terminal)
cd apps/api
pnpm dev
# Runs on http://localhost:8787 via Wrangler

# Chrome extension (in another terminal, once that app exists)
cd apps/extension
pnpm watch
# Then load unpacked from apps/extension/dist in Chrome
```

## Step 8: Verify Setup

Quick smoke test:

1. Open `http://localhost:3000` — landing page renders
2. Click "Sign in" → OAuth flow → redirected back
3. Land on dashboard
4. Connect GitHub signal → see your handle stored
5. (If API running) `curl http://localhost:8787/v1/stats` → JSON response

If any step fails, see Troubleshooting below.

## Step 9: Configure Claude Code

```bash
# Run from repo root
claude

# Or use the API directly via Anthropic API key in env:
export ANTHROPIC_API_KEY=sk-ant-...
claude
```

Reference your `CLAUDE.md` file at the repo root automatically. Use the build prompts in `05-build-prompts/`.

## Troubleshooting

### "Supabase auth callback fails"
Check:
- Redirect URL exact match (`http://localhost:3000/auth/callback`)
- OAuth provider client ID + secret in Supabase dashboard
- Cookie domain settings

### "Wrangler can't connect to Supabase"
Cloudflare Workers can't use port 5432 (direct Postgres). Use the **pooler** URL on port 6543.

### "Type imports failing"
Run `supabase gen types typescript ... > packages/types/src/database.ts` and ensure `packages/types` is built / referenced by tsconfig paths.

### "Postgres connection refused"
For local Supabase: `supabase status` to check it's running. `supabase stop && supabase start` to restart.

### "Argon2 fails on Workers"
Use `@noble/hashes` or a Worker-compatible Argon2 package, not `argon2` (which needs Node native bindings).

### "OAuth tokens won't decrypt"
The `TOKEN_ENCRYPTION_KEY` must be identical across all environments (dev, prod, Worker secrets). Verify with:

```bash
# Locally
grep TOKEN_ENCRYPTION_KEY .env.local

# In Worker
wrangler secret list | grep TOKEN
```

### "Tests fail with 'Database not found'"
Set up a separate test Supabase project. Add to `.env.test`:
```
DATABASE_URL=postgres://test-project-url
```

## Daily Dev Workflow

```bash
# Morning startup
git pull
pnpm install  # if anything changed
pnpm dev  # web app

# In a second terminal
cd apps/api && pnpm dev

# In a third terminal (optional, for tests in watch mode)
pnpm test --watch

# In Claude Code
claude
# Then paste the relevant prompt from 05-build-prompts/
```

## Production Env Vars

For Vercel: add via Vercel dashboard → Project → Settings → Environment Variables
For Cloudflare Workers: add via `wrangler secret put VAR_NAME`

Never commit production secrets to git. Use `.env.example` as the schema (with empty values), and the real `.env.local` is gitignored.

## Useful Aliases

Add to your shell config (~/.zshrc or ~/.bashrc):

```bash
# HUMA shortcuts
alias huma='cd ~/code/huma-protocol'
alias huma-dev='cd ~/code/huma-protocol && pnpm dev'
alias huma-api='cd ~/code/huma-protocol/apps/api && pnpm dev'
alias huma-deploy='cd ~/code/huma-protocol && git push origin main'
alias huma-logs='wrangler tail huma-api'
```

## Editor Setup (VS Code Recommended Extensions)

- ESLint (if you're using ESLint)
- Biome (if Biome is configured)
- Tailwind CSS IntelliSense
- Prisma (if using; we're using raw SQL though)
- GitLens
- Error Lens
- TypeScript Vue Plugin (if Vue, n/a)
- Claude Code extension

Add to `.vscode/settings.json` (committed):

```json
{
  "editor.formatOnSave": true,
  "editor.defaultFormatter": "biomejs.biome",
  "typescript.tsdk": "node_modules/typescript/lib",
  "files.exclude": {
    "**/.next": true,
    "**/node_modules": true,
    "**/dist": true
  }
}
```

## When You Hire / Onboard

This document is the onboarding doc. A new contributor should be productive in under a day reading just this + `CLAUDE.md`.

If a step is unclear, fix this doc.
