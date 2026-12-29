# FAQ

> **Design document. This is not built.** What exists today is the command-line scanner and its verification
> library: see the [scanner README](../scanner/README.md). Web addresses and e-mail addresses under `huma.dev` are
> placeholders in this design. Do not write to them.

Public-facing FAQ. Lives at huma.dev/faq and also embedded in the landing page.

Keep answers tight. Long answers go in dedicated docs/blog posts; FAQ should be skimmable.

---

## Product

### What is HUMA?

HUMA is a reputation API that returns a 0–100 humanity score for any wallet, social handle, or email. Apps integrate it in one API call to filter bots, reward real humans, or gate access by reputation.

### How does the score work?

We aggregate multiple weak signals — GitHub age + activity, X account history, Worldcoin verification (if you have one), Human Passport stamps, ENS, Farcaster, phone verification — into one composite score. No single signal can dominate. Composition wins.

Full algorithm: huma.dev/docs/concepts/scoring

### What's the difference between score and confidence?

Score (0–100) is our estimate of how likely the handle belongs to a real human. Confidence (0–1) is how reliable we think the score itself is. A score of 75 with confidence 0.4 means "we estimate 75 but we don't have enough signals to be sure." A score of 75 with confidence 0.9 is much stronger.

### Is HUMA on a blockchain?

Not in v1. We use Postgres + REST for speed and privacy. In v2 we plan to anchor score attestations on Solana — but only the score and a hash, never PII.

### Why not just use Worldcoin or Human Passport?

You can. We integrate them as inputs. HUMA is the layer above — it combines your World ID, Passport, and other signals so apps integrate once and get a composite score. If you have a World ID, your HUMA score reflects that. If you don't, you can still reach a high score via other signals.

---

## Privacy

### What data does HUMA collect?

- The OAuth tokens for sources you connect (encrypted at rest, never transmitted)
- Public data from those sources (account age, follower counts, etc.)
- Your email and chosen handle
- Hashed IP addresses for rate limiting and security
- Standard analytics (page views, button clicks) via PostHog

### Do you sell my data?

No. Never. The business model is the API itself — apps pay us per query above a free tier.

### Can I delete my data?

Yes. Settings → Delete account. We delete personal data within 14 days. Audit logs are retained 7 years for compliance, with all PII removed.

### Can I export my data?

Yes. Settings → Export data. You get a JSON file with all your signals, scores, history, and API keys.

### Where is my data stored?

Supabase databases in the US (default) or EU (Enterprise option). Encrypted at rest. Encrypted in transit.

### Is the code open source?

The source of the scanner is public under the Business Source License 1.1: you may use it for your own lists, in production too, but not offer it to others as a scoring service. On 2030-01-01 it becomes Apache 2.0. The verification library `@huma-protocol/sdk` is open source under Apache 2.0.

---

## API

### How much does it cost?

- Free: 100 queries/day, 1 signal source
- Pro: $19/month, 10K queries/day, all signal sources
- Team: $99/month, 100K queries/day, white-label
- Enterprise: custom

Full pricing: huma.dev/pricing

### Are there rate limits?

Yes. Per API key:
- Free: 100/day, 1/sec
- Pro: 10K/day, 10/sec
- Team: 100K/day, 50/sec
- Enterprise: custom

### How do I get an API key?

Sign up at app.huma.dev → API Keys → Create. Free keys are instant.

### How fresh are scores?

Cached for 1 hour by default. Pass `?fresh=true` to force a recompute (counts as 10× the rate limit).

### What happens if my API key is rate-limited?

You get a 429 response with `X-RateLimit-Reset` header. Wait until reset or upgrade your tier.

### Is there an SDK?

REST API is the SDK for v1. Official SDKs (TypeScript, Python, Go) coming when we have a clear ask from enough integrators.

### Can I batch lookups?

Yes — `POST /v1/score/batch` with up to 50 handles per request. Counts as 1 query against your rate limit.

---

## Sign-in & Account

### Why do I need to connect OAuth providers?

Each connected provider gives us signals (account age, activity, etc.) that contribute to your score. The more you connect, the higher and more confident your score.

### Can I sign in without OAuth?

You can sign in with email + magic link, but you'll need to connect at least one OAuth provider (or verify your phone) to get a score.

### What if my OAuth provider account is compromised?

Disconnect it from your HUMA dashboard immediately. Your HUMA score will adjust. Reconnect a verified one when ready. Email yassine@boumiza.com if you need urgent help.

### Can I change my primary handle?

Yes, in Settings. Changing your primary handle doesn't affect your score; it only affects how you appear publicly.

### Can I have multiple HUMA accounts?

We don't allow this. Each OAuth account or phone number can only be connected to one HUMA account. This is a sybil-resistance measure.

---

## Scoring

### My score seems too low. Why?

Most common reasons:
1. Only 1-2 signals connected (we reward diversity)
2. Newer accounts (we reward age)
3. Low activity (we reward sustained engagement)

Connect 1-2 more signals and see if it changes.

### My score went down. Why?

A signal you previously had (e.g. a Human Passport stamp) may have expired. Refresh that signal or reconnect. The dashboard breakdown will tell you which sources contributed.

### Can I cheat my score?

It's expensive. We dedupe by OAuth account, phone, and (in some cases) email hash. We reward signal age — you can't fake 5 years of GitHub history without 5 years. Cross-source consistency (same handle across platforms) is rewarded. Behavioral signals (Phase 3) will add more protection.

That said, no system is uncheatable. We aim for "expensive enough to cheat that real signups are cheaper."

### How often is the algorithm updated?

We version it (the scanner is at `wallet-graph-v0.3.1`). Major changes bump the version. We don't change it silently — that would be unfair to existing integrations. Changelog: huma.dev/changelog/scoring

### What's a good score threshold for my app?

- 30+: filters out the worst, lets through most humans
- 50+: balanced — most use cases
- 70+: high-confidence, may exclude newer-but-real accounts
- 90+: very strict, mostly veteran accounts

Test against your real data. See huma.dev/docs/integration/threshold.

---

## Privacy concerns

### Are biometrics required?

No. Optional. You can reach a 70+ score without any biometric signal.

### Will my score be visible to others?

By default, only to you and to apps querying via the API with your handle. You can opt into a public profile at huma.dev/u/{your_handle}.

### Will you tell my employer / family / strangers my score?

No. We don't disclose individual scores except via the public API (which only returns scores for handles, not personal information).

### Are scores reversible?

We don't share PII-to-handle reverse mappings. The API returns scores for given handles only.

### Can a high-score account be associated back to me?

Only if you publicly link your handles to your real identity (most people do). The score itself doesn't expose any information you haven't shared publicly elsewhere.

---

## Business

### Are you raising money?

Not currently. We're solo and bootstrapped on the free tier. We may raise in 2027 or launch a token; both decisions depend on traction.

### Are you launching a token?

Not in v1. Possibly in v2 (Phase 4 of our roadmap) if it makes sense for the network. If we do, existing verified users would get an airdrop. We don't promise tokens to attract sign-ups.

### Who's behind HUMA?

Yassine — solo founder. PLM consultant by day, indie builder by night. Built HUMA in 6 weekends with Claude Code. Based in Quebec, working internationally.

### Where are you registered?

Sole proprietor / Impararia Solutions, registered in Quebec, Canada.

### Can I invest?

Not currently. We may open a SAFE round in 2027 if metrics warrant it.

### Can I partner / integrate?

Yes. yassine@boumiza.com with what you have in mind.

---

## Technical

### What languages can I use?

Any language that can make HTTPS requests. We have curl, JavaScript, Python, and Go examples in the docs.

### What if the API is down?

Status page: status.huma.dev. We aim for 99.9% uptime. If you're an enterprise customer, your contract has SLA terms.

### Can I self-host?

Not in v1. The Enterprise tier includes a private deployment option for sufficient volume.

### Will you support [X chain / X provider / X feature]?

Maybe. Add to our public roadmap on GitHub. We prioritize by integration demand and signal value.

---

## Other

### Why "HUMA"?

Short for "human." Four letters. Pronounceable in English, French, Arabic, Spanish, Japanese. Echoes "puma" (fast), "hum" (sound), "humanity." Available across the channels we need.

### Why now?

31-32% of HTTP requests are bots (Cloudflare Q1 2026). AI-generated content is near-indistinguishable. Cloudflare's CEO predicts bot traffic will exceed human traffic by 2027. Existing PoP solutions all have major friction. The window for a biometric-optional aggregator is now.

### How can I help?

- Use it: get your score, integrate it
- Spread it: install the Chrome extension, share your score
- Contribute: open-source repos accept PRs
- Feedback: reply to any email or DM @huma_protocol on X

### How do I contact you?

- Email: yassine@boumiza.com
- X: @huma_protocol
- Farcaster: /huma
- GitHub: github.com/huma-protocol
