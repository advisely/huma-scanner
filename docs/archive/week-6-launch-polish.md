# Week 6 — Launch Polish + Public Launch

Goal: ship. Polish the landing page, write the launch posts, hit Product Hunt and Hacker News, get the first 100 sign-ups.

By Sunday night: the launch is over and you know if you have a real product.

---

## The Master Prompt

```
HUMA Week 6 — launch week. The product works. Now we polish the public
surfaces and launch.

Read:
- /04-design/LANDING_PAGE_SPEC.md (landing page spec)
- /08-marketing/LAUNCH_CHECKLIST.md (do not skip)
- /08-marketing/BUILD_IN_PUBLIC.md
- /08-marketing/content/product-hunt-launch.md
- /08-marketing/content/hacker-news-launch.md

Confirm read. We'll alternate code (Mon-Wed) and launch ops (Thu-Sun)
this week.
```

---

## Mon-Wed: Polish

### Task 1: Landing page

```
Task 1: Build the landing page per /04-design/LANDING_PAGE_SPEC.md.

Components to ship:
- Hero with live LiveScoreLookup widget
- Stats strip (pulls from /v1/stats)
- "The Problem" section with chart
- "How it works" three-card section
- Code example with language tabs
- Use cases (placeholder for now if no real logos)
- Pricing summary (link to full /pricing)
- FAQ accordion
- Final CTA
- Footer

All sections server-rendered. Mobile responsive. Pass Lighthouse > 95.

Generate OG image with @vercel/og: dynamically rendered with the
HUMA wordmark + tagline + huma.dev. Cache for 1 day.

Add /pricing as full pricing page per /02-product/PRICING.md.

Test: full mobile + desktop walkthrough. Sign-up flow works from
landing → /auth/sign-in → /dashboard. Score lookup works on the
hero widget.
```

---

### Task 2: Public profile pages

```
Task 2: Build huma.dev/u/{handle} for public profile views.

Per /04-design/DASHBOARD_SPEC.md but read-only and public.

Show:
- Big ScoreRing
- Confidence + active days
- Signal breakdown (without revealing exact provider data — show
  "GitHub: 8 years active" not "yassine_xyz, 412 commits")
- Connected signal sources as filled circles
- A "Verify me" CTA to anyone visiting if they haven't signed up yet

If handle is not in the database:
- 404 page with "This handle hasn't been verified yet" + sign-up CTA
- Allow the visitor to claim by signing in with that handle

This is a key share surface. The Chrome extension's "View profile"
button links here.

SEO: each profile page is server-rendered with proper OG image
(dynamically generated, showing the handle's score). Sitemap
generated for top 10K scores.
```

---

### Task 3: Leaderboard page

```
Task 3: huma.dev/leaderboard - public leaderboard.

Top 100 highest-scoring verified users. Pull from /v1/leaderboard.

Layout: simple table. Rank, handle (linked to profile), score (with
small ring viz), active days. Filter dropdown: "by source"
(GitHub-strongest, Worldcoin-verified, etc.) - keep it minimal.

Cache at edge for 5 minutes (CDN). Updates frequently enough to feel
live, infrequently enough to keep load low.

This is shareable: "I'm #47 most-human on HUMA today" tweet bait.

Also build "Most Bot-Like Accounts on X Today" (read-only, no need
to verify, just lowest scoring queried-via-API handles). Be careful
with this one — don't accuse real people. Threshold the data: only
show handles with score < 20 AND > 100 queries in the last 7 days,
so it's well-attested.
```

---

### Task 4: Polish dashboard rough edges

```
Task 4: Quick UX wins on the dashboard.

- Skeleton states wherever data loads
- Error states (Sentry-style, but in product)
- Toast notifications for actions (sonner)
- Confirm dialog for destructive actions
- Loading states for all server actions
- Empty states with helpful CTAs
- Mobile responsive throughout
- 404 page styled to brand
- 500 page styled to brand

Profile your bundle. Anything > 200KB without good reason: lazy load.
Aim for First Contentful Paint < 1s on /dashboard.

Check Sentry / PostHog: anything throwing in production should be
fixed before launch.
```

---

## Thu: Launch prep

### Task 5: Pre-launch checklist

```
Task 5: Run through /08-marketing/LAUNCH_CHECKLIST.md.

By end of Thursday:
- [ ] All copy reviewed (typos, voice consistency)
- [ ] All links work (use a link-checker)
- [ ] Chrome extension approved (if not, skip the PH launch for extension and just launch the API/dashboard)
- [ ] Product Hunt draft ready (don't publish yet)
- [ ] Hacker News post drafted
- [ ] Reddit posts drafted for r/SideProject, r/SaaS, r/CryptoCurrency
- [ ] Twitter launch thread drafted
- [ ] Farcaster launch cast drafted
- [ ] First 20 supporters lined up (DM friends who said they'd upvote)
- [ ] Email to your list (if any) drafted
- [ ] Status page (status.huma.dev) up and configured
- [ ] Backup contact (you + maybe one friend) for incident response
- [ ] DM a few crypto-Twitter accounts you know with a heads-up

If anything is red, push launch to next week. Better to launch right
than fast.
```

---

## Fri: Launch day

### Task 6: Execute launch day

```
Task 6: Launch day playbook.

00:01 PT (4:01 AM ET): publish Product Hunt
   - Post your tagline + tweet immediately
   - DM your 20 supporters: "Live, please upvote: [link]"

06:00 ET: post Hacker News
   - "Show HN: HUMA — proof-of-human reputation API for the AI era"
   - DO NOT ask for upvotes. DO comment thoughtfully on responses.

08:00 ET: Twitter launch thread (10 tweets)
   - Use /08-marketing/content/x-templates.md "launch thread" template
   - Pin the thread. Tag relevant accounts (no spamming).

09:00 ET: Farcaster cast
   - Less formal than X. Use the @huma_protocol account.
   - Tag major Web3 founders you've talked to.

10:00 ET: Reddit posts
   - r/SideProject (high signal for indie hackers)
   - r/SaaS
   - r/CryptoCurrency (be careful — they smell promo)
   - r/ArtificialIntelligence

12:00 ET: Email to list / Newsletter (if any)

All day: respond to every comment, DM, email. Like, every one.

EXPECT:
- 1-3K visits on launch day
- 50-300 signups
- A few critics on HN saying "this won't work because..."
   ← engage gracefully. Their feedback is gold.
- Server load: probably fine. If not, scale Cloudflare Workers / Supabase.
```

---

## Sat-Sun: Follow-up

### Task 7: Post-launch operations

```
Task 7: Post-launch follow-up.

Saturday:
- Reply to every comment from Friday
- Post screenshots of cool early signups
- Write a blog post: "Launch day numbers" - sign-ups, queries, bugs,
  thank-yous
- Send personal thank-you DMs to the top 20 sharers/commenters

Sunday:
- Review the week's metrics (every metric from /01-strategy/KPIS.md)
- Fix any P1/P0 bugs
- Plan week 7 priorities based on actual user feedback
- Apply to Solana Foundation Grant using the template in
  /01-strategy/GRANT_APPLICATIONS.md
- Apply to first Gitcoin round if one is open
- Set up Discord or Telegram for the community (whichever your
  early users gravitate to)
- Pin your favorite testimonial DM

REST sunday evening. You earned it.
```

---

## Definition of Done for Week 6

- [ ] Landing page is live and looks beautiful
- [ ] Pricing page complete
- [ ] Public profile pages working
- [ ] Leaderboard live
- [ ] Dashboard polished, no rough edges
- [ ] Chrome extension live (if approved) or in queue
- [ ] Launched on Product Hunt, Hacker News, Reddit, X, Farcaster
- [ ] 100+ sign-ups
- [ ] No P0 bugs in production
- [ ] First grant application submitted

---

## Common Gotchas

- **Don't launch on a Tuesday** — Tuesday is Product Hunt's most competitive day. Friday is quieter.
- **Don't launch when you can't respond.** Take Friday off your day job if you can.
- **Don't post on HN before fixing bugs.** HN is unforgiving.
- **Don't argue with critics.** Acknowledge, then either fix or explain.
- **The first 100 users are gold.** They'll forgive bugs. They won't forgive condescension.
- **Track everything.** This is the most valuable analytics data you'll ever have.

---

## What "Working" Looks Like

After Week 6 launch:
- ✅ Excellent week: 500+ signups, 5K+ extension installs, one viral moment
- ✅ Good week: 150 signups, 2K extension installs, no major bugs
- ⚠️ Acceptable week: 50 signups, 500 extension installs, valuable feedback
- ❌ Poor week: < 20 signups, distribution clearly broken

If "Poor": don't quit. Diagnose. Maybe the landing copy is wrong. Maybe the value prop isn't clear. Maybe you launched into a holiday weekend. Try again with adjustments in 2 weeks.

If "Excellent": don't celebrate too long. Move into Phase 2 of /01-strategy/ROADMAP.md.
