# Landing Page Spec — huma.dev

Single-page marketing site. One purpose: get developers to sign up. Everything else cut.

## Page Structure (Top to Bottom)

### 1. Hero (above the fold)

```
[HUMA logo]                                          [Docs] [Pricing] [Sign in]

                Make sybils expensive.

   Signed authenticity scores for any wallet, social handle,
   or email — calibrated against real airdrop and abuse
   outcomes. Verify offline. Built for token foundations
   and abuse-prone apps. Free up to 100 queries/day.

   [ Score a wallet → ]    [ Talk to founder ]

   ┌──────────────────────────────────────────────────────┐
   │  $ curl https://api.huma.dev/v1/score/vitalik.eth    │
   │                                                       │
   │  → { "score": 96, "confidence": 0.94,                │
   │      "age_days": 3200, "signals": 8,                 │
   │      "public_key_id": "huma_pk_2026q2",              │
   │      "signature": "ed25519:..." }                    │
   └──────────────────────────────────────────────────────┘
```

**Notes:**
- Headline: 60px desktop, 40px mobile, Inter 700, tight line-height
- Sub: 18px, text-2 color, max-width 640px (the wedge-specific copy is longer)
- Two CTAs side by side. Primary = green ("Score a wallet" — lower commitment than "Get started"). Secondary = ghost ("Talk to founder" — high-value for the wedge buyer, low-volume so it's tractable).
- Live code block below — actually runs against the API. Shows real result including the signature line. The signature is the point — it's the integration wedge made visible.
- Background: subtle radial gradient from pulse-green-900/10 in top-right corner

**Anti-pattern reminder:** Do NOT re-introduce "Proof you're real" or "The proof-of-human API" headlines. Those collapse the positioning back into a horizontal trust-API frame and forfeit the wedge. See `BRAND.md` "Retired alternates."

### 2. Stats Strip (live, pulls from /v1/stats)

```
   12,453 verified humans   ·   84K queries today   ·   47 apps integrated
```

Single-line, text-2 color, 14px, mono numbers in text-1. Below the hero, before the rest.

### 3. The Problem (Why this matters now)

```
   Token launches leak 50%+ of allocation to sybil farmers.
   AI apps lose months of free-tier credits to fake accounts.
   CAPTCHAs are broken. KYC kills conversion.

   We don't prove humanity. We raise attacker cost.
```

Two-column on desktop, single column mobile. Left: headline + paragraph + one citation link (Cloudflare 2026 bot share + a public airdrop post-mortem). Right: animated SVG showing **sybil capture rate** across notable 2024–2026 airdrops (the wedge metric, not a generic "bots are growing" chart).

- Two-column layout on desktop, single column mobile
- Left: headline + paragraph
- Right: animated SVG chart showing bot share growing 2020 → 2026
- Source citations as small footnote links

### 4. How It Works (3 cards)

```
   1. Connect signals          2. Get a score              3. Apps query it
   ─────────────────           ─────────────────           ─────────────────
   GitHub, X, Google,           Aggregated and             One API call.
   phone, World ID,             time-weighted.             Free up to 100/day.
   Human Passport, ENS.          Updates live.              Sub-cent at scale.

   [icon: chain]                [icon: sparkle]            [icon: code]
```

Three equal cards, dark surface (--bg-2), 1px border, generous padding.

### 5. Code Example (Developer Focus)

```
                     Integrate in 10 minutes.

   ┌───────────────────────────────────────────────────────────┐
   │  // Filter bot accounts from your airdrop list             │
   │  const eligible = await Promise.all(                       │
   │    candidates.map(async (handle) => {                      │
   │      const res = await fetch(                              │
   │        `https://api.huma.dev/v1/score/${handle}`,          │
   │        { headers: { Authorization: `Bearer ${KEY}` } }     │
   │      );                                                    │
   │      const { data } = await res.json();                    │
   │      return data.score >= 50 ? handle : null;              │
   │    })                                                      │
   │  );                                                        │
   └───────────────────────────────────────────────────────────┘

   [ View full docs → ]
```

Tabs above the code block: `JavaScript / Python / cURL / Go`. Real syntax highlighting.

### 6. Use Cases (Wedge-first; Logos + Mini Case Studies)

```
                       Built for the apps losing real value to fake accounts.

   Airdrop sybil defense   AI free-tier abuse       Vote integrity
   ──────────────────────  ─────────────────────    ─────────────────
   "Cut sybil claims       "Stopped 84% of the      "Filtered 12K
   by 73%. Post-mortem     credit drain on our      duplicate voters
   in the doc kit."        free tier."              before snapshot."

   [Logo: Token project]   [Logo: AI app]           [Logo: DAO]
```

**Order matters:** Airdrop sybil defense is FIRST and stays first until at least 10 token-project logos exist. This is the wedge — see `WEDGE.md`. Resist the urge to lead with the more "universal" comment-section / Discord-moderation use cases — they dilute the buyer signal.

When you don't have real logos yet, use abstract placeholders + "Coming soon" badge. **Do not invent fake case study numbers.** Use the formulation "Pilot in progress" or leave the percentage blank until real data exists. (See `CLAUDE.md` rule #9.)

### 7. Pricing (Brief, Link to Full)

```
                       Pricing that scales with you.

   Free                Pro                 Team                Enterprise
   $0/mo               $19/mo              $99/mo              Custom
   ──────              ──────              ──────              ──────
   100 req/day         10K req/day         100K req/day        Unlimited
   1 source            All sources         All sources         SLA + dedicated
                                            White-label         Custom signals
                                                                 On-prem option

   [Start free]        [Upgrade]           [Upgrade]           [Talk to us]
```

Four cards. Middle two with subtle "most popular" highlight on Pro.

### 8. FAQ (Accordion)

```
   Frequently asked

   ▸ Do I need to verify biometrically?
   ▸ How does the score work?
   ▸ Can my data be deleted?
   ▸ Is this on a blockchain?
   ▸ How is this different from Worldcoin?
   ▸ Is the code open source?
```

Expandable on click. Each answer 2–4 sentences.

### 9. Final CTA

```
              Make the next sybil farm too expensive to run.

                       [ Score a wallet ]
                       [ Talk to founder → ]
```

Centered, large, full-width section with subtle pulse-green-500/5 background. The secondary CTA explicitly targets the wedge buyer — a token-team operator reading this page wants a conversation more than a sign-up flow.

### 10. Footer

```
   HUMA Protocol                  Docs              Company              Legal
   Proof you're real.             Quickstart        About                Terms
                                  API reference      Blog                 Privacy
   © 2026 HUMA Protocol           Status            Contact              Security
                                  Changelog
                                                    [X] [GitHub] [Farcaster]
```

Single-line copyright. Social icons inline. Light gray border-top.

## Performance Targets

- LCP < 1.2s
- CLS < 0.05
- FID < 100ms
- Lighthouse score > 95 across the board
- Total page weight < 200KB (no hero video, optimized images)

## Build Notes (for Claude Code)

- Use Next.js App Router server components throughout — no client hydration needed for marketing
- One client component: the live code example with API call
- One client component: pricing card hover states
- One client component: FAQ accordion
- All other content is static and statically generated
- Images: `next/image` with explicit width/height
- Fonts: `next/font/google` for Inter, self-host JetBrains Mono via WOFF2

## Hero Variants to A/B Test (Week 8+)

All variants stay inside the wedge / attacker-cost frame. None re-introduce the retired "proof of human" framing.

V1 (current): "Make sybils expensive."
V2: "The signed authenticity score your post-mortem can quote."
V3: "Calibrated by 47 token launches. Verified in 3 lines of code."
V4: "Sub-cent abuse scoring with Ed25519 attestations."

Use PostHog feature flags to randomize across visitors. Decide after 5K unique visitors **OR** after the first 5 wedge-customer conversations — whichever produces a clearer signal. Founder-conversation data outweighs pageview metrics at this stage.
