# Week 1 — Foundation

Goal: monorepo scaffolded, Supabase wired up, dashboard skeleton deployed, GitHub OAuth working end-to-end.

By Sunday night you should be able to: sign in with GitHub, see a dashboard, have your GitHub data in the database.

---

## Prerequisites Checklist (Do Before Coding)

- [ ] Domain bought (recommendation: `huma.dev`)
- [ ] GitHub repo created (public or private, your call)
- [ ] Supabase project created (free tier)
- [ ] Vercel account, linked to GitHub
- [ ] Cloudflare account (for Workers + DNS)
- [ ] X / Farcaster / GitHub handles reserved
- [ ] `.env.example` from this repo copied into project
- [ ] `CLAUDE.md`, `03-architecture/*`, this prompt file copied into repo

---

## The Master Prompt (Paste This Into Claude Code, Session 1)

```
We're building HUMA Protocol — a proof-of-human reputation API.

Read these files in order:
1. /CLAUDE.md (canonical rules — architecture, conventions, do-not-do list)
2. /docs/MOAT.md (defensibility thesis — read before any architectural choice)
3. /docs/ARCHITECTURE.md
4. /docs/TECH_STACK.md
5. /docs/DATABASE_SCHEMA.md (sections: users, user_handles, oauth_credentials)
6. /docs/API_SPEC.md
7. /docs/DESIGN_SYSTEM.md
8. This file: /docs/week-1-foundation.md

Then execute Week 1 tasks in this order. Stop after each task,
let me review, commit, and confirm before moving on.

Tech: pnpm monorepo, Next.js 15 (App Router), TypeScript strict,
Tailwind v4, shadcn/ui, Supabase (auth + DB), Biome (lint + format),
Vitest. Cloudflare Workers + Hono for the API (build that in Week 4).

For week 1, focus only on apps/web. Skip apps/api and apps/extension.

Confirm you've read all the docs, then ask me to confirm I'm ready
to start Task 1.
```

---

## Task 1: Scaffold the monorepo

```
Task 1: Scaffold the monorepo.

Create this structure:

huma-protocol/
├── apps/
│   └── web/           # Next.js 15 app (we add api/extension later)
├── packages/
│   ├── scoring/
│   ├── signals/
│   ├── attestation/   # Ed25519 sign/verify (fleshed out in Week 4; create empty workspace now)
│   ├── types/
│   └── ui/
├── db/migrations/
├── docs/
├── package.json       # root
├── pnpm-workspace.yaml
├── biome.json
├── tsconfig.base.json
├── .gitignore
├── .env.example       # copy from existing
└── README.md          # copy from existing

Initialize each package's package.json. Use pnpm workspaces.
Configure Biome at root with strict TypeScript rules.

Set up apps/web with:
- Next.js 15 App Router
- React 19
- Tailwind CSS v4
- shadcn/ui (init with neutral theme, will customize later)
- next/font for Inter
- TypeScript strict mode
- App directory: app/page.tsx (placeholder landing), app/dashboard/page.tsx (placeholder, auth-gated)

Add scripts to root package.json:
- "dev": "pnpm --filter=web dev"
- "build": "pnpm --filter=web build"
- "lint": "biome check ."
- "format": "biome format --write ."
- "typecheck": "pnpm -r typecheck"

Confirm the project builds (`pnpm dev` runs locally on :3000) before moving on.
```

---

## Task 2: Database schema and migrations

```
Task 2: Create database migrations and types.

In db/migrations/, create:
- 0001_initial_users.sql (the users table from DATABASE_SCHEMA.md)
- 0002_user_handles.sql (user_handles table)
- 0003_oauth_credentials.sql (oauth_credentials table)
- 0004_updated_at_trigger.sql (the updated_at trigger function and triggers
  for these three tables)
- 0005_rls_policies.sql (RLS policies for users + user_handles; service-role-only
  policy for oauth_credentials)

Apply migrations to my Supabase project using the Supabase CLI or by
copy-pasting into the SQL editor. Walk me through it.

Then in packages/types/, create a TypeScript file that mirrors these
table types. Use Supabase's CLI to generate types if available:
`supabase gen types typescript --project-id ... > packages/types/src/database.ts`

Export Database type and convenience types: User, UserHandle, OAuthCredential.

Add a postgres.js client wrapper in apps/web/src/lib/db.ts that's
server-only (use the "server-only" package). Use env var SUPABASE_SERVICE_ROLE_KEY
on the server side and never expose it client-side.
```

---

## Task 3: Supabase Auth + GitHub OAuth

```
Task 3: Wire up Supabase Auth with GitHub provider.

In the Supabase dashboard, enable GitHub OAuth (I'll give you the
client ID and secret to add).

In apps/web:
- src/lib/supabase/client.ts — browser client
- src/lib/supabase/server.ts — server client with cookie handling
- src/lib/supabase/middleware.ts — Next.js middleware for refresh

Create the auth flow:
- app/auth/sign-in/page.tsx — page with "Sign in with GitHub" button
- app/auth/callback/route.ts — OAuth callback handler that exchanges code,
  inserts into users table (use upsert by id), then redirects to /dashboard
- app/auth/sign-out/route.ts — sign-out POST handler

Protect /dashboard/* via middleware that checks for an authenticated
Supabase session. If unauthenticated, redirect to /auth/sign-in.

Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.example.

Test: I can click sign in, get redirected to GitHub, authorize, get
redirected back, see a placeholder dashboard.
```

---

## Task 4: Capture GitHub data as first signal

```
Task 4: After OAuth, fetch and store GitHub profile data.

After successful OAuth in the callback route:
1. Use the Supabase session's provider access token to call GitHub API:
   - GET /user
   - GET /user/emails
   - GET /users/{username} (for created_at, public_repos, followers)
2. Store the encrypted access_token in oauth_credentials. Use a helper
   in src/lib/crypto.ts using Node crypto AES-GCM with TOKEN_ENCRYPTION_KEY
   from env.
3. Insert into user_handles: { user_id, handle_type: 'github',
   handle_value: lowercase username, verified: true }
4. Don't compute a score yet — that's Week 3. Just store the raw data.

Add user_signals table migration (0006_user_signals.sql) and insert
a 'github.account_age_days' signal record with signal_value =
days since account creation.

Update packages/types accordingly.

Test: sign in, then look at Supabase tables — I should see one row
in users, one in user_handles, one in oauth_credentials, and one in
user_signals.
```

---

## Task 5: Dashboard skeleton

```
Task 5: Build the dashboard layout and a "My Profile" view.

Use shadcn/ui components throughout. Apply our design tokens from
/04-design/DESIGN_SYSTEM.md (set them up as CSS variables in
apps/web/src/app/globals.css; create both dark and light modes;
default to dark).

Layout:
- app/dashboard/layout.tsx — left sidebar nav + main content area
- Sidebar nav links: Score (default), Signals, API Keys, Usage, Settings, Sign out
- app/dashboard/page.tsx — placeholder ScoreRing with hardcoded
  score=0 + "Connect more signals to see your score" empty state

Build the ScoreRing component per /04-design/COMPONENT_LIBRARY.md
in packages/ui/. SVG-based, no canvas. Animated stroke offset on mount.

The dashboard should pull the authenticated user from Supabase server-side
and display their GitHub handle in the header.

Add a dark/light toggle in the user dropdown menu (top right).

Test: sign in, land on dashboard, see my GitHub handle in the header,
see the ScoreRing component (showing 0), see all nav links.
```

---

## Task 6: Deploy to Vercel

```
Task 6: Deploy the app to Vercel and set up preview deploys.

- Link the GitHub repo to Vercel
- Set all required env vars in Vercel dashboard
- Configure custom domain: app.huma.dev → Vercel (CNAME via Cloudflare DNS)
- Test that the main branch builds and deploys
- Test that PRs get preview deploys

For the GitHub OAuth callback URL, register both:
- http://localhost:3000/auth/callback (dev)
- https://app.huma.dev/auth/callback (prod)

Also do the same for the Supabase project's allowed redirect URLs.

Verify: production sign-in works end-to-end.
```

---

## Task 7: CI

```
Task 7: Set up GitHub Actions CI.

Create .github/workflows/ci.yml that on every PR and push to main:
- Installs pnpm
- Installs deps
- Runs `pnpm typecheck`
- Runs `pnpm lint` (biome check)
- Runs `pnpm test` (no tests yet, but the command should succeed)
- Builds the web app

Use pnpm caching to keep it fast. Target < 2 minutes per run.
```

---

## Definition of Done for Week 1

- [ ] Monorepo set up with pnpm + Biome + TypeScript strict
- [ ] Database schema for users, user_handles, oauth_credentials, user_signals
- [ ] RLS policies in place
- [ ] Supabase Auth wired up with GitHub OAuth
- [ ] After sign-in, GitHub data is stored in the database
- [ ] Dashboard skeleton renders, gated behind auth, with design tokens applied
- [ ] Deployed to Vercel on `app.huma.dev`
- [ ] CI runs on every PR

---

## Time Estimate

- Saturday: Tasks 1–4 (~6 hours active)
- Sunday: Tasks 5–7 (~4 hours active)

If you get stuck on any task, stop and write down what's blocking. Don't let Claude Code thrash — redirect or escalate.

---

## Common Gotchas (Save Yourself Hours)

- **Supabase Auth + Next.js cookies:** the Supabase JS docs for Next.js have changed multiple times. Use the latest `@supabase/ssr` package, not legacy auth-helpers.
- **GitHub OAuth scope:** request only `read:user user:email`. Don't ask for more.
- **Encryption key:** generate with `openssl rand -base64 32`. Store in `.env.local` AND Vercel env vars AND Supabase secret manager. Three places, easy to forget one.
- **Migration sequence:** apply in order. If you skip 0004 (trigger), inserts will work but `updated_at` won't auto-update.
- **Vercel preview URLs:** GitHub OAuth won't work on previews unless you add `https://*.vercel.app` to allowed callback URLs. Just use localhost for dev and main for testing OAuth.

---

## End-of-Week Marketing Action

Before you sleep Sunday night:
1. Tweet: *"Day 2 of building HUMA — a proof-of-human reputation API for the AI era. Sign-in via GitHub works. Dashboard live at app.huma.dev. Day 1 was the easy part."* + screenshot of the dashboard.
2. Cast (Farcaster) the same.
3. Note any pain points in a "future post" list. Future posts about debugging are gold.

Then close the laptop. You'll need the energy for week 2.
