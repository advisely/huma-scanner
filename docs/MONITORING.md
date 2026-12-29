# Monitoring

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

What we watch, what alerts us, and what we look at without prompting.

## Stack

| Tool | What it tracks | When you look at it |
|---|---|---|
| **PostHog** | Product usage: pageviews, events, funnels, retention | Daily (sign-ups), weekly (deep dive) |
| **Sentry** | Errors: stack traces, frequencies, releases | Daily (any new errors?) |
| **Better Stack** | Uptime: synthetic checks every 30-60s | Always — alerts you |
| **Cloudflare Analytics** | API: requests, error rates, latency by region | Weekly |
| **Supabase Dashboard** | DB: query speed, connections, storage | Weekly |
| **Vercel Dashboard** | Web: deploy status, function invocations, errors | After each deploy |
| **Stripe Dashboard** | Revenue: MRR, churn, failed payments | Weekly |

## PostHog Events to Track

Wire these into the web app and API. PostHog SDK is simple — `posthog.capture('event_name', { props })`.

### Critical events (must track)

```ts
// Sign-up funnel
posthog.capture('landing_page_viewed');
posthog.capture('signin_clicked', { method: 'github' | 'google' | 'x' });
posthog.capture('signin_completed', { method, user_id });
posthog.capture('first_signal_connected', { source });
posthog.capture('first_score_computed', { score, confidence });

// Activation funnel
posthog.capture('signal_connected', { source });
posthog.capture('signal_disconnected', { source });
posthog.capture('score_recomputed');
posthog.capture('api_key_created');
posthog.capture('first_api_call'); // from server, set by API after first usage

// Monetization
posthog.capture('pricing_page_viewed');
posthog.capture('upgrade_clicked', { from_tier, to_tier });
posthog.capture('upgrade_completed', { tier });
posthog.capture('downgrade_completed');

// Retention
posthog.capture('returning_session');
posthog.capture('account_deleted');

// Public/Viral
posthog.capture('share_screenshot_generated');
posthog.capture('public_profile_viewed', { handle });
posthog.capture('chrome_extension_install_referred');
```

### Funnels to build in PostHog

1. **Sign-up:** landing_page_viewed → signin_clicked → signin_completed → first_signal_connected → first_score_computed
2. **Upgrade:** pricing_page_viewed → upgrade_clicked → upgrade_completed
3. **API activation:** signin_completed → api_key_created → first_api_call

### Cohort retention
Track 1-day, 7-day, 30-day retention by sign-up cohort. Goal: 30-day retention > 25%.

## Sentry Alert Rules

Configure these in Sentry dashboard:

| Alert | Trigger | Severity |
|---|---|---|
| New error type | First occurrence of a previously-unseen error | Info → email |
| Spike in error rate | Errors > 10x baseline in 5 min | High → SMS + email |
| Sentry-tagged P0 | Code tagged with `level: fatal` | Critical → SMS |
| Performance regression | Web vitals dropped > 20% | Medium → email |

### Tag errors appropriately

```ts
// In API
Sentry.captureException(error, {
  tags: { route: '/v1/score/:handle', tier: 'pro' },
  user: { id: hashedUserId },
  level: 'error',
});

// For known recoverable issues, downgrade to warning
Sentry.captureMessage('OAuth token expired, refreshed automatically', 'warning');
```

### Source maps
Upload during build to make stack traces readable. In Next.js, the Sentry SDK does this automatically with `SENTRY_AUTH_TOKEN` set.

## Better Stack Monitors

Synthetic checks running 24/7 from multiple regions:

| Monitor | URL / Check | Interval | Alert |
|---|---|---|---|
| Landing | `GET https://huma.dev` expect 200 | 1 min | 2 failures → SMS |
| Dashboard | `GET https://app.huma.dev/dashboard/sign-in` expect 200 | 1 min | 2 failures → SMS |
| API stats | `GET https://api.huma.dev/v1/stats` expect 200 JSON | 30 sec | 1 failure → SMS |
| API score (canary) | `GET https://api.huma.dev/v1/score/vitalik.eth` with key, expect 200 + score field | 1 min | 2 failures → SMS |
| Docs | `GET https://docs.huma.dev` expect 200 | 5 min | 2 failures → email |
| TLS expiry | All domains | weekly | < 14 days → email |
| Domain expiry | Registrar check | weekly | < 30 days → email |

### Status Page (status.huma.dev)
Public page showing the above monitors. Updates in real-time. Customers can subscribe to email/SMS notifications.

Include manually-curated incident history (not just monitor history). When you resolve an incident, write a brief note.

## Cloudflare Workers Analytics

Built into the Workers dashboard. Watch:
- Requests per second (capacity planning)
- Error rate per route (target: < 0.1%)
- CPU time p95 (must stay under 50ms free tier limit)
- Subrequest count per route (don't fanout too much)

Add `wrangler tail` to live-stream logs during incidents:

```bash
wrangler tail huma-api --format=pretty
```

## Supabase Dashboard

Weekly checks:
- DB size (vs. free tier 500 MB limit)
- Active connections (free tier: 60 max)
- Query duration p95
- Slow query log

If a query is consistently slow:
1. Look at query plan: `EXPLAIN ANALYZE`
2. Add an index
3. Rewrite the query
4. Cache the result

## Vercel Dashboard

After each deploy:
- Build duration (creeping up?)
- Function invocations (cost driver)
- Error rate
- Web vitals (LCP, FID, CLS)

## Stripe Dashboard

Weekly review:
- MRR (recurring revenue)
- New customers
- Failed payments (act on these — recover them)
- Churned customers (note the reason, follow up)
- Refunds (any patterns?)

## Custom Dashboards to Build

### PostHog Dashboard: "Daily HUMA"
Show in one screen:
- Daily sign-ups (line chart, 30 days)
- Daily API queries (line chart, 30 days)
- Conversion to first signal (funnel)
- Top sources by user count
- Top integrating apps (by API key activity)

### PostHog Dashboard: "Monetization"
- MRR (from Stripe, integrated)
- New Pro subscriptions
- Churn rate
- Free → Pro conversion %

### Better Stack Custom Status
A page showing:
- Last 90 days uptime per service
- Current response times
- Active incidents (manually maintained)

## What to Watch (Cadence)

### Every morning (5 min)
- Better Stack overview (all green?)
- Sentry: any new errors overnight?
- PostHog: today's sign-ups so far
- Stripe: any failed payments?

### Every Friday (30 min)
- Full QA checklist (see `06-testing/QA_CHECKLIST.md`)
- Weekly metrics review per KPIs.md
- Supabase: DB usage, slow queries
- Cloudflare: API error rate trend
- PostHog: retention cohort
- Stripe: MRR delta

### Every month (1 hour)
- Full PostHog dashboard review
- Cost review per cloud provider
- User feedback aggregation (themes in support tickets)
- Adjust marketing focus based on highest-converting channels

## Alerting Hygiene

Goals:
- An alert wakes you up only if it requires immediate action
- Most alerts are informational (email/Slack), not paging
- Practice receiving alerts so you trust them

Anti-goals:
- Alert fatigue (you ignore real alerts because there are too many)
- False alerts (alert on synthetic check flapping)
- Generic alerts ("something is wrong" with no context)

### Alert format

```
[P1] HUMA API error rate spike
Service: api.huma.dev
Errors: 47 in last 5 min (vs. baseline 2/min)
Top endpoint: /v1/score/:handle (32 errors, 5xx)
Sentry: https://sentry.io/...
Better Stack: https://betterstack.com/...
```

Every alert should include: severity, what's affected, top contributing cause, link to investigate further.

## On-Call (When Solo)

You ARE on-call. Make it sustainable:

- Phone allowed to interrupt with SMS alerts only for P0/P1
- Don't check Sentry on weekends unless there's an alert
- Take a day off after a major incident
- Set "after-hours" expectations on the contact page

When you eventually have help:
- Pager rotation
- Hand-off doc updated weekly
- Document every common alert and resolution

## Logging Standards

Apply in both web and API:

```ts
// Structured logs only — never console.log strings
logger.info('Score computed', {
  user_id: hashedUserId,
  algorithm_version: 'v0.1',
  score: 73,
  duration_ms: 47,
});

logger.error('OAuth token refresh failed', {
  user_id: hashedUserId,
  provider: 'github',
  error_code: 'token_expired',
});
```

NEVER log:
- Raw OAuth tokens or API keys
- Raw email addresses (log hash only)
- Raw phone numbers
- Stack traces with sensitive data in args

ALWAYS log:
- Request IDs (for tracing across services)
- User IDs (hashed if cross-service)
- Algorithm version when relevant
- Timing for performance investigation

## Cost Monitoring

Track monthly:
- Vercel
- Cloudflare Workers
- Supabase
- Upstash
- Resend
- Twilio
- PostHog
- Sentry
- Better Stack
- Domain renewal
- Stripe fees

Set a budget alert in your bank/credit card app for total cloud spend > $200/mo. If you hit it, audit immediately.

## Future Monitoring

When the product grows:
- Add Grafana for unified dashboards (Phase 2)
- Add Loki or similar for log aggregation
- Add Tempo for distributed tracing
- Add custom Prometheus metrics on Workers
- Run synthetic checks from multiple geographies

For Phase 1 solo: the stack above is sufficient. Don't over-engineer monitoring.
