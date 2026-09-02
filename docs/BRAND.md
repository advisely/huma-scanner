# Brand

## Name

**HUMA** (pronounced HOO-mah, not HYOO-mah).

Four letters. Echoes "human" without saying it. Works in English, French, Arabic, Spanish, Japanese. Pronounceable in every market.

### Backup names (if HUMA is taken on critical channels)

1. SAPI — *sapiens* root, technical
2. PULSE — heartbeat / signs of life
3. KIN — "of our kind"
4. ANIMA — soul/breath (Latin)
5. REAL — bold, blunt, hard to beat

### What to check before committing

- [ ] Domain availability: huma.dev, huma.bot, gethuma.com, humaprotocol.xyz, humascore.com
- [ ] X handle: @huma_protocol, @humaprotocol, @huma_dev
- [ ] Farcaster: huma, huma-protocol
- [ ] GitHub org: huma-protocol
- [ ] Trademark search (basic USPTO + EUIPO): "HUMA" in tech class
- [ ] No conflict with existing crypto tokens (verify on CoinGecko, Solscan, CMC)
- [ ] App Store + Play Store handle availability for future mobile

## Tagline Options

**Primary (Phase 1 — wedge-aligned):** *"Make sybils expensive."*

Alternates by audience (all consistent with the "raise attacker cost" frame — see `VISION.md`):
- For Phase 1 wedge (airdrop teams): *"Sybil resistance with signed scores you can verify offline."*
- For developers (broad): *"A signed humanity score API. Drop in. Verify offline."*
- For consumers (extension hook): *"See the score next to every account."*
- For enterprise: *"Stop free-tier abuse without forcing users through KYC."*

Retired alternates (do not use — they re-introduce the "proof of humanity" framing we deliberately moved away from):
- ~~*"Proof you're real."*~~
- ~~*"The proof-of-human API."*~~
- ~~*"Show the world you're a real human."*~~

## Positioning Statement

> For token foundations, ecosystem growth teams, and abuse-prone consumer
> apps losing real value to sybils and bots, HUMA is a signed authenticity
> scoring API that returns a 0–100 abuse-risk score for any wallet, social
> handle, or email — with an Ed25519 attestation downstream apps can
> verify offline.
>
> Unlike Worldcoin (hardware-required) or Human Passport (Web3-only and
> gameable), HUMA is biometric-optional, costs sub-cent per query at
> scale, aggregates every existing verification source into one
> composite signal, and improves continuously as integrating apps report
> back real outcomes via `/v1/feedback`.
>
> We do not prove metaphysical humanity. We raise the cost of operating
> fake accounts at scale, and we let customers measure the savings.

(For the specific Phase 1 buyer, trigger event, and metric this positioning gets sold against, see `WEDGE.md`.)

## Voice & Tone

### Voice (always)
- **Direct.** No buzzwords, no "revolutionary," no "disrupting."
- **Confident, not cocky.** We're solving a real problem; we don't have to oversell.
- **Practical.** Show, don't tell. Code samples over manifestos.
- **Empathetic.** We're on the side of real humans drowning in AI slop.

### Tone (varies by context)
- **In docs:** clear, neutral, exhaustive on the details that matter, terse elsewhere
- **In marketing copy:** sharp, occasional dry humor, never cute
- **On X:** punchy, screenshots-first, build-in-public
- **On Farcaster:** more technical, slightly nerdier, longer threads OK
- **In support:** warm, accountable, fast

### Words we use
human, real, proof, signal, score, verified, trust, behavior, pattern, age, history, attestation, aggregate, portable, open

### Words we avoid
revolutionary, disrupt, paradigm, ecosystem (overused), seamless, leverage, synergy, harness, unleash, unlock (when it doesn't unlock anything), proudly, exciting (let the reader decide)

## Visual Identity (brief — full details in `04-design/DESIGN_SYSTEM.md`)

### Logo
Wordmark with the H as a vertical pulse line. Mark works alone as a square favicon.

### Color
- **Primary:** "Pulse green" — a calm, alive green. Hex `#0FA46E`
- **Background:** Near-black `#0A0A0B` and pure white `#FFFFFF` (dual theme)
- **Accent:** "Signal amber" `#F59E0B` for warnings/scores
- **Score gradient:** red (0) → amber (50) → green (100)

### Typography
- **Display + body:** Inter (variable). Free, modern, clean.
- **Mono (code, scores):** JetBrains Mono. Free, distinctive.

### Aesthetic
Quiet, technical, confident. Closer to Linear or Vercel than to crypto-bro maximalism. No 3D renders, no gradients-on-gradients, no "metaverse" imagery.

## Messaging by Audience

### Phase 1 wedge: Token foundations + ecosystem growth teams (PRIMARY)
- Headline: *"Make sybil farming expensive — and prove it in your post-mortem."*
- Sub: *"Signed authenticity scores, calibrated against real airdrop outcomes. CSV bulk-scan, live claim defense, and a written post-mortem after every drop."*
- Proof: dollar value of sybil payout avoided in pilot drops; FPR at the customer-chosen threshold.

### Developers (broad)
- Headline: *"A signed authenticity score for any wallet or handle. Verify offline."*
- Sub: *"Free at low volume. Sub-cent at scale. Signed Ed25519 attestations so your code can check our claims without trusting our uptime."*
- Proof: code sample as the hero — including a 3-line `verify()` snippet — not an illustration.

### Phase 2 wedge: AI app founders fighting free-tier abuse
- Headline: *"Stop free-tier credit drain without forcing users through KYC."*
- Sub: *"One API call before issuing credits. Calibrated against the abuse patterns your peers actually see."*
- Proof: $ value of abused credits avoided; activation-rate impact on legitimate users.

### Consumer users (Chrome extension — distribution + behavioral data path)
- Headline: *"See the authenticity score next to every account."*
- Sub: *"A signed score next to every X and Farcaster profile, free. Optional behavioral verification stays in your browser — we never see what you typed."*
- Proof: screenshot of a notorious bot account scoring 4/100, signature ✓.

### Enterprise (Phase 3+)
- Headline: *"Outcome-calibrated abuse scoring with on-prem deployment."*
- Sub: *"Plug HUMA into your auth flow. Threshold tuning per your historical outcomes. SLA-backed."*
- Proof: case study with one anchor customer (acquire one early).

## What HUMA Will Never Say

- "Web3 is the future of identity" → cringe; we're a tool, not a movement
- "AI bots are evil" → AI is fine; we just need to know what's human
- "Decentralization at all costs" → we use centralized infrastructure where it makes sense
- "Get rich with our token" → not how we talk, ever, even when we have a token

## Story (Origin Narrative)

> *In 2026, more than a third of internet traffic became non-human. CAPTCHAs broke. Token launches were drained by sybil farms — some projects lost more than half their airdrop allocation to bots. Free-tier AI products collapsed under fake-account abuse. The few proof-of-personhood systems that existed either required an iris scan or were trivially gamed.*
>
> *HUMA started as a weekend project: a single API that returned a signed authenticity score by aggregating every existing signal — your GitHub age, your social graph, your World ID if you had one, your behavior over time. No biometrics required. Sub-cent per query. Verifiable offline.*
>
> *The first real customers weren't theoretical "humans on the internet" — they were token foundations a few weeks out from a launch, watching sybil clusters form in real time and asking for something they could ship by Friday.*
>
> *It turns out a lot of people wanted that.*

That's the story you tell on the about page, in interviews, on a podcast.

## Brand Don'ts

- Don't put a 3D human head on the homepage
- Don't use stock photos of "diverse smiling people"
- Don't use emoji in product copy (in casual social posts is fine)
- Don't capitalize random Words For Emphasis
- Don't write in ALL CAPS except in code constants
- Don't use exclamation points in product. Save them for moments that matter.

## Founder Voice (Yours)

You're not anonymous. Your background — PLM consulting, Hydro-Québec, IMPARARIA, AI tooling, real day job — is the credibility. People trust someone who has shipped before, especially in enterprise/regulated environments.

Lean into:
- Bilingual, international perspective (Montreal + KSA + EU)
- Multi-decade in PLM/identity/audit-trail thinking
- Hands-on with Claude Code, MCP, AI orchestration
- Builder, not a thought leader

Avoid:
- Crypto-bro persona
- VC-courting language
- Calling yourself a "founder" before there's traction
- Posting hot takes outside the domain
