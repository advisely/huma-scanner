# QA Checklist

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Manual checks before every deploy to production. Takes ~10 minutes. Skipping it costs hours of regression debugging.

## Pre-Deploy (before merging to main)

### Code Quality
- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes
- [ ] `pnpm test` passes (unit + integration)
- [ ] No `console.log` debugging left in code
- [ ] No `TODO` comments without GitHub issue links
- [ ] No commented-out code blocks
- [ ] All new env vars added to `.env.example`
- [ ] Migrations applied and committed

### Documentation
- [ ] If API changed: `API_SPEC.md` updated
- [ ] If schema changed: `DATABASE_SCHEMA.md` updated
- [ ] If scoring changed: `SCORING_ALGORITHM.md` updated + version bumped
- [ ] CHANGELOG entry added

## Smoke Test (after preview deploy, before merging)

### Web App
- [ ] Landing page loads
- [ ] Sign-in page loads
- [ ] OAuth sign-in succeeds (use a clean session)
- [ ] Dashboard loads after sign-in
- [ ] Score ring shows real number
- [ ] Signals page shows all 5 sources
- [ ] Can disconnect a signal
- [ ] Can reconnect a signal
- [ ] Can create an API key
- [ ] API key shows correct prefix in list
- [ ] Can revoke an API key
- [ ] Sign out works

### API
- [ ] `GET https://api.huma.dev/v1/stats` returns valid JSON
- [ ] `GET https://api.huma.dev/v1/score/vitalik.eth` returns 200 with valid score
- [ ] Auth header required for paid endpoints; unauthenticated 401s
- [ ] Rate limit headers present
- [ ] Bad input returns 400 with `INVALID_REQUEST` code
- [ ] Unknown handle returns 404 with `HANDLE_NOT_FOUND` code

### Chrome Extension
- [ ] Loads on Chrome stable
- [ ] Injects badges on twitter.com profile page
- [ ] Injects badges on x.com profile page
- [ ] Injects badges on warpcast.com profile page
- [ ] Hover popup shows breakdown
- [ ] "Share screenshot" button works
- [ ] Settings page persists changes
- [ ] No console errors on host page

## Cross-Browser
- [ ] Chrome (Mac + Windows)
- [ ] Edge (Windows)
- [ ] Safari (Mac, iPhone) — graceful degradation OK
- [ ] Firefox — graceful degradation OK
- [ ] Mobile Safari — web app should work, no extension

## Cross-Device
- [ ] iPhone Safari (320–428px viewport)
- [ ] iPad Safari (768–1024px)
- [ ] Desktop 1280px
- [ ] Desktop 1920px
- [ ] Ultrawide 3440px (no layout breaks)

## Accessibility
- [ ] All interactive elements reachable via Tab
- [ ] Focus indicators visible (2px outline)
- [ ] Screen reader announces form errors (axe DevTools or Lighthouse)
- [ ] No color-only state indicators
- [ ] Sufficient contrast (Lighthouse a11y > 95)
- [ ] All images have alt text
- [ ] Form fields properly labeled

## Performance
- [ ] Landing page Lighthouse Performance > 95
- [ ] LCP < 1.2s
- [ ] CLS < 0.05
- [ ] No layout shifts on font load
- [ ] Images optimized (WebP or AVIF, proper sizing)
- [ ] No unnecessary JS on landing page

## Security
- [ ] No secrets in client-side code (search for `SUPABASE_SERVICE`, `STRIPE_SECRET`, etc.)
- [ ] No `console.log` of tokens or PII
- [ ] HTTPS enforced (HSTS header)
- [ ] CSP header set correctly (test with `securityheaders.com`)
- [ ] CORS allows only expected origins
- [ ] No XSS vectors (test by trying `<script>alert(1)</script>` in any input)
- [ ] No SQL injection (parameterized queries everywhere — search for `${` in SQL)

## Privacy / Legal
- [ ] Privacy policy linked from footer
- [ ] Terms of service linked from footer
- [ ] Cookie banner (if applicable) loads
- [ ] Data export endpoint works (`GET /v1/me/export`)
- [ ] Account delete endpoint works (`DELETE /v1/me`)

## Observability
- [ ] Sentry receives errors (test by triggering one)
- [ ] PostHog receives events (test sign-up flow)
- [ ] Better Stack monitors all green
- [ ] Status page reflects reality

## After-Deploy Verification (Production)

- [ ] All pages load (random sample of routes)
- [ ] API key from production works
- [ ] No new Sentry errors in last 15 minutes
- [ ] DB connection stable (Supabase dashboard)
- [ ] Workers requests succeeding (Cloudflare dashboard)

## Rollback Plan

If anything breaks after deploy:

1. **Vercel:** `vercel rollback` reverts to previous deployment
2. **Cloudflare Workers:** `wrangler rollback` or redeploy previous SHA
3. **Database:** rollback migrations only if data is at risk; usually fix forward
4. **Chrome Extension:** can't rollback easily — uploads are immutable. Push a hotfix update.

Communicate the rollback in #status channel + status.huma.dev + X.

## Weekly QA (Beyond Per-Deploy)

Every Friday:
- [ ] Run full QA checklist on production
- [ ] Check uptime stats (target: 99.9%)
- [ ] Review error rate (target: < 0.1%)
- [ ] Review p95 latency (target: < 200ms)
- [ ] Read the top 5 support tickets and identify trends
- [ ] Check the user-reported scores: are any falsely low?
- [ ] Practice restore from yesterday's backup (Sup quarterly minimum)

## "Don't Deploy On Friday Afternoon"

Solo founder rule: **major releases ship Monday–Wednesday.** Friday deploys go bad and there's no team to help debug over the weekend.

Hotfixes can ship anytime, but follow the principle: small, reversible, tested locally.
