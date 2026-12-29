# Incident Response Playbook

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

What to do when production breaks. Solo founder mode — designed for one person to follow under stress.

## Severity Definitions

| Level | Definition | Examples |
|---|---|---|
| **P0** | User data leaked, full outage, active attack | DB exposed, all API returning 500, ransomware |
| **P1** | Major degradation, partial outage, critical vulnerability | API down for 30%+ of users, score computation broken, OAuth provider revoked |
| **P2** | Minor degradation, slow performance | One signal source intermittently failing, dashboard slow but functional |
| **P3** | Cosmetic, non-blocking | Wrong color on one button, typo in copy |

## Response SLAs

| Severity | Acknowledge | Mitigate | Resolve | Post-mortem |
|---|---|---|---|---|
| P0 | 15 min | 1 hour | 4 hours | 48 hours public |
| P1 | 1 hour | 4 hours | 24 hours | 7 days internal |
| P2 | 1 day | 3 days | 1 week | optional |
| P3 | 1 week | as time allows | as time allows | none |

If you can't meet these alone, that's information — start hiring or escalate to a contractor.

## Detection Channels

1. **Better Stack alerts** → SMS + email
2. **Sentry alerts** → email
3. **User reports** via yassine@boumiza.com, X DMs, Discord
4. **Your own daily monitoring** (the 5-min morning check)

Multiple channels reporting the same thing within 5 minutes = real, escalate.

## The Playbook (Run In Order)

### Step 1: Acknowledge (within SLA)

Within 15 minutes for P0:
1. Open `docs/incidents/{YYYY-MM-DD}-{short-name}.md` in your repo (or a new Notion page)
2. Log: detected_at timestamp, reporter, raw symptom (in their words)
3. Reply to the reporter: "Looking into it now, will update in X min"
4. Update `status.huma.dev` to "Investigating"
5. If P0/P1: post on X from @huma_protocol: *"Investigating an issue affecting [scope]. Updates: status.huma.dev"*

### Step 2: Triage (5 min budget)

Run through this in order. Don't deep-dive on first hypothesis.

1. **Is it everything or some?**
   - Hit huma.dev (Vercel)
   - Hit app.huma.dev (Vercel)
   - Hit api.huma.dev/v1/stats (Cloudflare Workers)
   - Hit Supabase dashboard
   - Hit status pages of: Vercel, Cloudflare, Supabase, Upstash, Twilio

2. **What changed in the last 24 hours?**
   - Last deploy time (Vercel + Cloudflare)
   - Last migration applied
   - Any feature flag changes
   - Any DNS changes

3. **Form a hypothesis.** Write it in the incident log. State it as: "I believe X is broken because Y, evidence Z."

### Step 3: Mitigate (Faster Than Resolve)

Goal: stop the bleeding. Fix later.

Common mitigation patterns:

| Symptom | Mitigation |
|---|---|
| Bad deploy | `vercel promote <previous>` or `wrangler rollback` |
| Rate limit cascade | Temporarily raise free tier limits in `api_keys` defaults |
| OAuth provider down | Disable that provider in dashboard, communicate to users |
| Supabase pool exhausted | Restart connection pool from Supabase dashboard |
| Cloudflare Workers error spike | Roll back to previous version |
| Database query slow | Add missing index immediately (`CREATE INDEX CONCURRENTLY`) |
| Single corrupted user | Soft-delete or quarantine that one row |
| Sustained attack | Cloudflare WAF rule blocking source IP range |

Document the mitigation in the incident log with timestamp.

### Step 4: Communicate

Status page update language:
- "Investigating" — we know there's a problem
- "Identified" — we know what's wrong
- "Mitigating" — we're working on a fix
- "Monitoring" — fix deployed, watching it
- "Resolved" — fix confirmed working

X / Farcaster updates only for P0 and P1. Stay calm, factual:

> *"Update: we've identified the issue affecting score lookups (a misconfigured rate limiter after this morning's deploy). Rolling back now. ETA 10 min. Thanks for your patience — status.huma.dev for live updates."*

NEVER post in panic. NEVER blame a vendor publicly during an active incident. NEVER use exclamation points.

### Step 5: Resolve

Once mitigation is in place:
1. Identify root cause (not just immediate trigger)
2. Apply permanent fix
3. Verify with smoke test from `06-testing/QA_CHECKLIST.md`
4. Update status to "Resolved"
5. Final X update if posted earlier

### Step 6: Post-Mortem

Within the SLA window. Use this template:

```markdown
# Post-Mortem: {Incident Name}

**Date:** YYYY-MM-DD
**Severity:** P0 / P1 / P2
**Duration:** {detection → resolution} minutes
**Impact:** {users affected, requests failed}

## Summary
One paragraph for someone who wasn't there.

## Timeline
- 14:23 — Alert from Better Stack
- 14:25 — Acknowledged, checked Vercel deploys
- 14:31 — Hypothesis: bad deploy at 14:18
- 14:34 — Rolled back via `vercel promote`
- 14:36 — Confirmed recovery
- 14:42 — Status set to Resolved

## Root Cause
What actually broke and why. No blame.

## What Went Well
- Detection was fast (2 min from break to alert)
- Rollback path was tested

## What Went Wrong
- We deployed Friday afternoon despite the rule
- The bad change passed CI because we lack a test for X

## Action Items
- [ ] Add CI check that catches this class of bug (owner: me, due: this week)
- [ ] Add deploy block on Friday afternoons via GitHub Actions (owner: me, due: this week)
- [ ] Add monitoring for {specific signal} (owner: me, due: this month)

## Action Items Tracking
Track in GitHub Issues with label `post-mortem`.
```

Publish P0 post-mortems publicly (on the blog) within 7 days. Builds trust.

## Known Failure Modes

Document these as you encounter them. Each gets a runbook section.

### "Score returns 500 for one specific handle"
Usually: corrupted signal data for that user. Mitigation: soft-delete the bad signal row, recompute score, observe.

### "OAuth provider rejected all callbacks"
Usually: their API changed, or our redirect URL changed, or our client secret rotated. Mitigation: check provider dashboard, re-verify credentials, re-add redirect URLs.

### "Sudden spike in API errors"
Usually: someone scraping. Mitigation: identify by user-agent or IP, block in Cloudflare, communicate via status page if it affected real users.

### "Supabase connection pool exhausted"
Usually: a slow query holding connections. Mitigation: kill long-running queries (`SELECT pg_terminate_backend(pid)` for offending PIDs in pg_stat_activity), then find the bug.

### "Token encryption keys rotated, all OAuth tokens unreadable"
Critical: this is bad. Mitigation: restore key from backup. Prevention: never rotate this key without a migration plan.

## Communication Templates

### Initial outage post (X / Farcaster)
> *"We're seeing elevated errors affecting [API / dashboard / both]. Investigating. Status: status.huma.dev"*

### Progress update
> *"Update: [what we found]. [What we're doing]. ETA: [estimate]."*

### Resolution
> *"Resolved. [Brief root cause]. Sorry for the disruption. Full post-mortem within 7 days."*

### To affected user (email)
> *Subject: Update on HUMA service interruption today*
>
> Hi {name},
>
> Earlier today between {start} and {end} UTC, some HUMA users experienced {symptom}. The root cause was {plain English}. It's resolved now and we're working to prevent recurrence.
>
> If you have specific concerns about your account, reply here.
>
> Thanks for your patience.

## Don't Do In an Incident

- Don't blame yourself in writing
- Don't promise specific ETAs you can't keep
- Don't make architectural changes during the incident — only mitigation
- Don't fix forward on a P0 — roll back first, fix later
- Don't forget to eat / drink water / sleep — extended incidents kill solo founders
- Don't post technical details that could be reused by an attacker

## Yearly Drill

Once a year (or right after a real incident), run a tabletop:
- Pick a hypothetical incident
- Walk through the playbook end to end
- Note where the runbook is missing or wrong
- Update this doc
