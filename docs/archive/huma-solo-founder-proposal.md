# HUMA Protocol — Solo Founder Edition

*A proof-of-human reputation API built by one person + Claude Code, shipped for under $2K, designed to earn its way to a real launch.*

---

## The Honest Reframe

The original proposal needed $300K and a team. You have neither, and that's actually fine — the bot crisis doesn't require a foundation in the Caymans to start solving. It requires shipping something useful, getting 1,000 humans to use it, and letting the traction earn the next stage.

**New thesis:** ship a free reputation API in 6–8 weeks of evenings and weekends. Prove pull. Monetize. Then — and only then — talk about a token and chain.

Everything below assumes one person (you) + Claude Code + a few SaaS subscriptions. Nothing else.

---

## 1. The Problem (Unchanged, Still Real)

- **31–32% of all HTTP requests are bots** as of Q1 2026; on track to exceed human traffic by 2027 (Cloudflare).
- **75% of Polymarket volume, 53% of web traffic, 47% of emails, 44% of US equity buy-side execution** is non-human (Fundstrat).
- Worldcoin is wobbling (-98% from peak market cap, biometric backlash). Human Passport has only 2M users after years. Humanity Protocol is early. The category leader slot is open.

You don't need to beat them on biometrics. You need to be **the cheap, easy, biometric-optional reputation API that any indie dev can integrate in 10 minutes.**

---

## 2. What You're Actually Building (v1)

A single HTTP endpoint:

```
GET https://api.huma.dev/score/{identifier}
→ {
    "score": 73,
    "age_days": 412,
    "signals": ["github_3y", "x_active_2y", "phone_verified", "passport_score_24"],
    "confidence": 0.81
  }
```

That's it. No blockchain. No token. No smart contracts. No ZK proofs. No mobile app. No DAO.

**A reputation score does not need to be on-chain to be useful.** It needs to be useful first. On-chain comes when the data is valuable enough to be worth decentralizing.

---

## 3. Architecture — What Claude Code Can Actually Build in 6 Weeks

```
USER ──→ Web app (Next.js) ──→ API (FastAPI or Hono) ──→ Postgres (Supabase)
                                       │
                                       ├─ GitHub OAuth (account age, commits)
                                       ├─ X/Twitter OAuth (account age, ratio)
                                       ├─ Google OAuth (email domain, age)
                                       ├─ Phone via Twilio (SMS verification)
                                       ├─ Gitcoin/Human Passport API (free)
                                       ├─ Worldcoin verification check (free)
                                       └─ ENS / Farcaster FID lookup (free)
                                                │
                                                ▼
                                       Scoring engine (Python or TS)
                                                │
                                                ▼
                                       Cached score in Postgres
                                                │
                                                ▼
                                       Public API + dashboard
```

**Tech stack (Claude Code-friendly, free tier eligible):**

| Layer | Choice | Why | Cost |
|---|---|---|---|
| Frontend | Next.js + Tailwind on Vercel | Claude Code generates this fluently | Free tier |
| Backend | Hono on Cloudflare Workers OR FastAPI on Railway | Both work great with Claude Code | Free tier → $5/mo |
| Database | Supabase (Postgres + auth + storage) | Free tier covers first 10K users | Free → $25/mo |
| Auth | Supabase Auth or Clerk (free under 10K) | Built-in OAuth providers | Free |
| OAuth providers | GitHub, Google, X (free dev tier) | Direct integrations | Free |
| Phone verify | Twilio Verify API | ~$0.05 per verification | ~$50 for first 1K users |
| Email | Resend (free 3K/month) | Notifications, magic links | Free |
| Domain | Porkbun or Namecheap | huma.dev, humaprotocol.xyz, getpulse.io, etc. | $12–$30/yr |
| Analytics | PostHog free tier or Plausible | Track adoption | Free |
| Monitoring | Better Stack free tier | Uptime + logs | Free |

**Total monthly burn at 1K users: ~$0–$30. At 10K users: ~$80–$150.**

---

## 4. The 6-Week Build Plan (Evenings + Weekends)

Built entirely with Claude Code as your co-engineer. You drive product decisions; Claude writes the code.

### Week 1 — Foundation
- Buy domain. Set up GitHub repo. Spin up Next.js + Supabase.
- Claude Code prompt: *"Build a Next.js app with Supabase auth, GitHub/Google/X OAuth, a landing page, and a user dashboard. Use Tailwind, shadcn/ui, and the App Router."*
- Deliverable: working login, dashboard skeleton, deployed to Vercel.

### Week 2 — Signal Collectors
- For each provider (GitHub, X, Google, Phone): write a function that fetches the user's account data and stores it in `user_signals` table.
- Claude Code prompt: *"Write a TypeScript module that, given a GitHub OAuth token, fetches account creation date, public repo count, commit count over last 365 days, and follower count. Store results in Supabase."*
- Add: Gitcoin/Human Passport API call, Worldcoin attestation check, ENS/Farcaster lookup.
- Deliverable: every signal flows into the database when a user connects.

### Week 3 — Scoring Engine
- Define the scoring formula. Start simple, refine later. Example v0 formula:

```
score = min(100,
    20 * (github_account_age_years / 3)     // up to 20 points
  + 20 * (x_account_age_years / 3)          // up to 20 points
  +  5 * (phone_verified ? 1 : 0)            // 5 points
  + 15 * (passport_score / 20)               // up to 15 points
  + 25 * (worldcoin_verified ? 1 : 0)        // 25 points (optional, big boost)
  + 10 * (commit_activity_normalized)        // up to 10 points
  +  5 * (follower_ratio_signal)             // up to 5 points
)
```

- Add a `confidence` value based on number of signals present.
- Claude Code prompt: *"Write a scoring function that takes a user's signals JSON and returns score (0–100), confidence (0–1), and a breakdown of which signals contributed. Make weights easily tunable from a config file."*

### Week 4 — Public API + Documentation
- Build the public `GET /score/{handle}` endpoint with rate limiting and API key auth.
- Claude Code prompt: *"Add an API key system to Supabase. Generate keys for users on signup. Add rate limiting (100 free queries/day, then paid). Document the API with OpenAPI/Swagger."*
- Write docs at `docs.huma.dev` using Mintlify or just markdown on the main site.

### Week 5 — Chrome Extension (The Viral Layer)
- A small Chrome extension that adds a "Humanity Score" badge next to X profiles and Farcaster handles.
- Claude Code prompt: *"Build a Chrome extension (manifest v3) that injects a small badge next to every X username on twitter.com and x.com, showing their HUMA score. Cache results for 24 hours. Use the public API at api.huma.dev."*
- This is your viral surface — every X user who installs it markets HUMA for free, every day, to everyone they look at.

### Week 6 — Polish + Launch
- Landing page with clear pitch, live score lookup, and "Get your score" CTA.
- Connect 3 OAuth providers in one click.
- Public leaderboard of highest-scoring humans (vanity loop = sharing).
- Submit to Product Hunt, post to Hacker News, launch thread on X and Farcaster.

**By end of week 6 you have a real product, a real API, a real Chrome extension, and a real launch.**

---

## 5. How Claude Code Actually Carries This

You are not writing this code line-by-line. You are operating Claude Code as a junior engineer who never sleeps. Your role:

1. **Architect.** Decide what to build. Claude doesn't.
2. **Reviewer.** Read every diff. Reject sloppy work. Demand tests.
3. **Product manager.** Define the user flow. Write the prompts in plain language.
4. **Debugger.** When Claude is stuck, you read the error and redirect.

**Concrete workflow:**

- One feature at a time, scoped to a single Claude Code session.
- Use a `CLAUDE.md` at the repo root documenting your architecture, naming conventions, and "do not do" rules.
- Use the `/agents` system for repeatable tasks: a `db-migrator` agent, a `test-writer` agent, a `signal-collector` agent. (You've already built a public agent repo — `advisely/claude-code-agents-team-nation-of-elites` — same playbook.)
- Use MCP servers for direct integrations: Supabase MCP, GitHub MCP, Twilio MCP. Claude Code can read your database and your GitHub issues directly.
- Commit after every working step. Revert when Claude drifts. Don't let it run unchecked.

**Realistic pace:** with ~15 hours/week of focused evening work + Claude Code, weeks 1–6 above are achievable. You've already shown this capacity with your investment briefing system, the Polymarket TypeScript rebuild spec, and the IMPARARIA SAFe HTML decks.

---

## 6. Go-to-Market — Viral, Solo, Zero Paid

You are the marketing department. Five channels, all free, all leveraging what you already do well.

### Channel 1: Build in Public on X and Farcaster
- Daily progress posts. Screenshots of the dashboard. Screenshots of the Chrome extension catching obvious bots.
- "Day 12: HUMA scored a viral 'tech bro' account at 4/100 — account is 3 days old with 80K followers. Bot or bought."
- Builders reward builders on crypto Twitter. You don't need a million followers; you need 200 right ones.

### Channel 2: Chrome Extension as a Viral Vector
- Every install is a daily ad. Users see scores on every profile they hover over.
- Add a one-click share: *"This account scored 4/100. Probably a bot. Get your own score → huma.dev"*
- Make screenshots gorgeous. People share screenshots, not URLs.

### Channel 3: Free Integrations for Indie Builders
- DM 50 indie devs running airdrops, polls, comment sections, dating apps, Farcaster channels.
- "Free anti-bot API for your project, forever, if you give me feedback and a logo on my homepage."
- Each integration is social proof + a backlink + a real-world test.

### Channel 4: Product Hunt + Hacker News + Reddit
- One launch day. Squad up with 20 friends to upvote in the first hour on PH.
- HN: "Show HN: I built a free API to detect AI bots on social media using behavior signals."
- Reddit: r/SideProject, r/SaaS, r/CryptoCurrency, r/ArtificialIntelligence.

### Channel 5: Public Leaderboards
- "Top 100 most-human accounts on X." "Most bot-like trending accounts today." Updated daily.
- Each is a tweet-worthy receipt that costs you nothing to generate and pulls organic traffic.

**The viral hook is always the same: people love seeing scores about themselves and others.** That's the same dynamic that powered Klout, Stack Overflow rep, Strava segments, and the blue check.

---

## 7. Monetization (Before Tokenizing)

You charge before you tokenize. Tokens come after revenue, never before.

### Free tier
- 100 API queries/day, 1 OAuth provider connected, basic score
- Goal: maximum adoption, viral loop

### Pro ($19/month)
- 10,000 queries/day, all providers, score history, webhook on score change
- Target: indie developers, side projects

### Team ($99/month)
- 100,000 queries/day, priority support, custom score weights, white-label badge
- Target: small SaaS, Discord/Telegram moderators, Farcaster apps

### Enterprise (custom, $500–$5K/month)
- Unlimited queries, on-prem option, dedicated support
- Target: marketplaces, dating apps, governance platforms

**Realistic Y1 path:**
- Month 3: first 5 paying customers ($95–$495 MRR)
- Month 6: 30 customers ($600–$2K MRR)
- Month 12: 100–200 customers ($2K–$10K MRR)

At $5K MRR you've earned the right to raise on traction, not deck.

---

## 8. Free Money You Should Apply For

Apply to all of these in your first 90 days. Each application is 4–8 hours of work and Claude Code can draft the first pass.

| Program | Amount | Realistic odds |
|---|---|---|
| **Solana Foundation Grants** | $5K–$50K | Strong — consumer app on Solana with traction |
| **Superteam Earn bounties** | $200–$5K per task | Easy — paid work while you build |
| **Gitcoin Grants quadratic rounds** | $1K–$30K per round | Strong — proof-of-human is a textbook public good |
| **Optimism RetroPGF** | $5K–$50K | Medium — if you ship public-good integrations |
| **Arbitrum / Base ecosystem grants** | $5K–$25K | Medium — once you have multi-chain |
| **NRC IRAP (Canada)** | $50K–$150K | Medium-strong — AI/identity R&D fits |
| **Mitacs Accelerate (Quebec)** | $15K–$60K | Strong — you've researched this |
| **MEI Quebec digital innovation** | $5K–$50K | Medium |

**Realistic non-dilutive capital in year 1 if you apply diligently: $20K–$80K.** That funds everything plus pays you a partial salary.

---

## 9. When to Add the Chain and Token (And Not Before)

Don't tokenize until you hit all three:
1. **10K+ verified users** with active scores
2. **$5K+ MRR** from real paying customers
3. **20+ third-party app integrations** querying the API

At that point — month 12–18 in this plan — you have leverage to:
- Raise a seed round at a strong valuation, OR
- Launch the token from a position of strength with real utility and real demand for queries

When you do tokenize, the architecture is straightforward:
- Migrate scoring to Solana (you already chose the right chain)
- $HUMA staking for vouching + slashing
- Apps pay queries in HUMA, fees burned
- Existing 10K users get a snapshot airdrop — this is the moment the token becomes worth holding

Everything in the original proposal still applies — it just happens 12–18 months later, funded by traction instead of by a $300K bet.

---

## 10. Realistic Budget

| Item | Cost |
|---|---|
| Domain (year 1) | $20 |
| Vercel Pro (optional, year 2+) | $0 in y1 |
| Supabase Pro (when you outgrow free) | $0–$25/mo from month 4 |
| Twilio SMS verifications (first 1K users) | ~$50 one-time |
| Claude Pro / Max subscription | $20–$200/mo (you have it) |
| Cursor or Claude Code (you have it) | $0 incremental |
| Legal — basic terms of service review | $200–$500 (or use SaaS templates) |
| Misc tooling (PostHog, Resend, etc.) | $0 free tiers |
| **Total cash to launch + first 6 months** | **~$500–$1,500** |

If you get even one Solana Foundation grant ($5K–$10K), you are profitable on cash from day one.

---

## 11. What You're Trading Off

Being honest about the costs of going solo:

- **Slower.** A funded team would ship faster. You'll need to be patient.
- **Less polish at launch.** No fancy brand designer. Use Vercel templates and good Tailwind defaults.
- **No legal foundation.** You operate as a sole proprietor in Quebec until the token stage. That's fine for a free API.
- **You're the bottleneck.** Burnout is the #1 risk. Pace yourself. Use Claude Code aggressively.
- **You might get scooped.** Someone else might launch a token first. Doesn't matter — best product wins, and you're building the better one.

What you keep by going solo:
- 100% ownership
- Full optionality (revenue path, token path, or sell-the-tech path)
- No board, no investors, no dilution until you choose it
- Real product, real users, real revenue before raising

---

## 12. The First Three Days

Don't read this and put it in a folder. Do these three things this weekend:

**Day 1 (Saturday morning):**
- Buy the domain. Reserve handles on X, Farcaster, GitHub.
- Create the GitHub repo. Set up `CLAUDE.md` with your architecture notes.
- Open Claude Code, point it at the repo, and have it scaffold a Next.js + Supabase starter.

**Day 2 (Sunday):**
- Implement GitHub OAuth and store the first signal in your database.
- Tweet a screenshot. *"Day 1 of building a proof-of-human API. 31% of internet traffic is bots. Let's fix that."*

**Day 3 (any weeknight):**
- Add X OAuth.
- Write the v0 scoring function. Hardcode weights. Make it return a number.
- Now you have an MVP that produces a real score from real signals.

Everything else compounds from there.

---

## Bottom Line

You don't need $300K. You need 6 weekends, a $20 domain, and the discipline to ship.

The original proposal was for someone else. This one is for you, with the toolchain you already use daily and the audience you already speak to. The bot crisis is accelerating monthly — every week you delay is a week the category leader slot stays open for someone else.

The first version doesn't have to be perfect. It has to exist.
