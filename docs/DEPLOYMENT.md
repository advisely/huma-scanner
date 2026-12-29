# Deployment

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

## Targets

| Component | Where | Domain | Triggered by |
|---|---|---|---|
| Marketing + Dashboard | Vercel | huma.dev + app.huma.dev | push to main |
| API | Cloudflare Workers | api.huma.dev | push to main |
| Docs | Mintlify (hosted) or Vercel | docs.huma.dev | push to main |
| Chrome Extension | Chrome Web Store | — | manual upload |
| Status Page | Better Stack | status.huma.dev | manual update |

## Initial Setup (Do Once)

### 1. Vercel

```bash
# Install CLI
pnpm add -g vercel

# Link repo
cd huma-protocol
vercel link  # follow prompts

# Set up project for apps/web
vercel --cwd apps/web

# Set env vars
vercel env add SUPABASE_URL production
vercel env add SUPABASE_SERVICE_ROLE_KEY production
# ... etc for every var in .env.example

# Custom domains
# In Vercel dashboard: Settings → Domains
# Add: huma.dev, www.huma.dev, app.huma.dev
# Follow DNS instructions (Cloudflare CNAME)
```

### 2. Cloudflare Workers

```bash
# Install CLI
pnpm add -g wrangler

# Login
wrangler login

# In apps/api:
cd apps/api
wrangler init  # already done if you ran week 4 prompt

# Set secrets
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_SERVICE_ROLE_KEY
wrangler secret put UPSTASH_REDIS_REST_URL
wrangler secret put UPSTASH_REDIS_REST_TOKEN
wrangler secret put TOKEN_ENCRYPTION_KEY
# ... etc

# Configure custom domain in wrangler.toml:
# routes = [
#   { pattern = "api.huma.dev/*", custom_domain = true }
# ]

# Deploy
wrangler deploy --env production
```

### 3. DNS (Cloudflare)

In Cloudflare DNS for huma.dev:

| Type | Name | Content | Proxied |
|---|---|---|---|
| CNAME | @ | cname.vercel-dns.com | No |
| CNAME | www | cname.vercel-dns.com | No |
| CNAME | app | cname.vercel-dns.com | No |
| CNAME | api | (auto-created by Workers custom domain) | Yes |
| CNAME | docs | (Mintlify CNAME or Vercel) | No |
| CNAME | status | (Better Stack CNAME) | No |

Enable for the zone:
- Always Use HTTPS
- Min TLS 1.2
- HSTS (max-age 31536000)
- Auto-minify off (Vercel handles)
- Brotli on
- Rocket Loader off (breaks Next.js)

### 4. Supabase

In Supabase dashboard:
- Create three projects: `huma-prod`, `huma-staging`, `huma-test`
- For each, copy:
  - Project URL
  - anon key (public)
  - service_role key (server-only)
- Run migrations from `db/migrations/` against each
- Enable email confirmations off (we use OAuth)
- Configure OAuth providers (GitHub, Google, Twitter)
- Set allowed redirect URLs: `https://app.huma.dev/auth/callback`, `http://localhost:3000/auth/callback`

### 5. Upstash Redis

- Create one Redis database per env (prod, staging)
- Region: pick same as Cloudflare Workers default (e.g. global)
- Plan: free tier (10K requests/day)
- Note REST API URL + token for env vars

### 6. Resend

- Verify huma.dev domain
- Add DNS records (Cloudflare DNS, Resend provides)
- Create API key
- Set EMAIL_FROM as hello@huma.dev

### 7. Twilio

- Buy a Twilio number ($1/mo) — only needed for some Verify config
- Create a Verify Service
- Note Account SID, Auth Token, Verify Service SID
- Set fraud detection to default

### 8. PostHog

- Create EU or US instance based on user base
- Get project API key
- Add to env vars

### 9. Better Stack

- Create monitors for:
  - https://huma.dev (every 1 min)
  - https://app.huma.dev (every 1 min)
  - https://api.huma.dev/v1/stats (every 30 sec)
  - https://docs.huma.dev (every 5 min)
- Set up status page at status.huma.dev (CNAME to Better Stack)
- Configure email + SMS alerts to you

### 10. Sentry

- Create project, get DSN
- Add to env vars
- Install Sentry SDK in apps/web and apps/api

## CI/CD Flow

```
git push origin feature/x
  ↓
GitHub Actions: typecheck + lint + test
  ↓
Vercel: preview deploy (auto)
  ↓
[manual review on preview URL]
  ↓
PR merged to main
  ↓
GitHub Actions: re-run tests
  ↓
Vercel: production deploy (auto)
  ↓
Cloudflare Workers: production deploy (via GH Actions)
  ↓
Better Stack: receive health pings, alert if status changes
```

## Deployment Commands

```bash
# Web (manual, but Vercel auto-deploys on main):
pnpm --filter=web build
vercel --prod

# API:
cd apps/api
wrangler deploy --env production

# Extension:
cd apps/extension
pnpm build
pnpm package  # creates ZIP for store upload
# Manually upload via Chrome Web Store Developer Dashboard

# Docs (if using Vercel):
pnpm --filter=docs build
vercel --prod
```

## Environment Promotion

```
dev (local)
  ↓ (push to feature branch)
preview (Vercel preview URLs)
  ↓ (merge PR)
staging (staging.huma.dev — optional)
  ↓ (manual promotion)
production (huma.dev)
```

For solo founder mode, you can skip staging and go preview → production. Just be disciplined about manual QA on preview.

## Rollback

### Web (Vercel)
```bash
# List recent deployments
vercel ls

# Promote a previous deployment to production
vercel promote <deployment-url> --scope <team>
```

### API (Cloudflare Workers)
```bash
# Workers keeps last 10 versions
wrangler deployments list
wrangler rollback [version-id]
```

### Database
Don't rollback. Fix forward with a new migration that undoes the bad one. Migrations are versioned, never rewrite history.

### Extension
Can't rollback. Push a fix update.

## Monitoring Daily

Every morning, look at:
1. Better Stack overview — all green?
2. Sentry — any new errors overnight?
3. PostHog dashboard — sign-ups + queries trending up?
4. Supabase dashboard — DB load OK?
5. Cloudflare dashboard — Worker error rate < 1%?

Takes 5 minutes. Catches problems early.

## When You Hit Free Tier Limits

| Service | Free tier ceiling | Upgrade trigger | Cost |
|---|---|---|---|
| Vercel | 100 GB bandwidth/mo | When > 80 GB consistently | $20/mo Pro |
| Supabase | 500 MB DB, 50K MAU | When > 80% of DB | $25/mo Pro |
| Cloudflare Workers | 100K req/day | When > 80% on busy days | $5/mo Workers Paid |
| Upstash | 10K req/day | When > 80% | $0.20/100K (negligible) |
| Resend | 3K emails/mo | When > 2.5K | $20/mo for 50K |
| Better Stack | 10 monitors, 1GB logs | When > 8 monitors | $25/mo |
| Sentry | 5K errors/mo | When > 4K | $26/mo |

Upgrade only when you have to. Don't pre-upgrade.

## Production Checklist (Before Launch)

- [ ] All custom domains live
- [ ] All env vars set in all environments
- [ ] Sentry, PostHog, Better Stack receiving data
- [ ] DNS records have SPF/DKIM/DMARC for email
- [ ] Privacy policy + ToS published
- [ ] Status page configured
- [ ] Backup strategy enabled (Supabase auto-backups)
- [ ] At least one incident response practice run
- [ ] Security headers verified (`securityheaders.com` grade A)
- [ ] SSL Labs grade A or A+ (`ssllabs.com/ssltest/`)
