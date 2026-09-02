# HUMA Protocol — Proof-of-Human Reputation for the AI Era

*A lean, low-fee reputation layer that turns sustained human behavior into a portable, sellable credential — built on Solana.*

---

## 1. The Bet in One Sentence

Bot traffic is overtaking the open web, and the existing proof-of-human projects are either too invasive (iris/palm biometrics), too gameable (stamp aggregators), or too expensive per-check to use on every action. The wedge is a **behavior-based, biometric-optional, sub-cent reputation score** that any app can query 1,000+ times per user per day without breaking economics.

---

## 2. The Problem (Validated, Not Theoretical)

- **31–32% of all HTTP requests are bots as of Q1 2026, and AI crawlers are the fastest-growing category.** Cloudflare's CEO publicly forecasts bot traffic will exceed human traffic by 2027.
- **Cloudflare's 2025 internet report:** non-AI bots already generate 47.9% of traffic, AI bots add another 4.2% of HTML query traffic. Human activity is already a minority of web requests.
- **75% of Polymarket volume, 53% of web traffic, 47% of emails, 44% of US equity buy-side execution** is now non-human (Fundstrat).
- Every consumer platform — marketplaces, social, dating, governance, airdrops, agentic checkout — is being forced to add a "are you actually a person?" check, and CAPTCHAs are trivially broken by modern models.

This is no longer a crypto-native problem. It's the trust layer of the entire AI-era internet.

---

## 3. Competitive Landscape — Where Incumbents Are Weak

| Project | Approach | Strength | Weakness |
|---|---|---|---|
| **World (WLD)** | Iris scan via Orb hardware | 18M+ verified, biggest network | Sam Altman trust hit (-98% from peak market cap), biometric backlash, regulatory pressure, hardware bottleneck |
| **Humanity Protocol (H)** | Palm scan, ZK proofs, Ethereum L2 | Less invasive than iris, ZK privacy | Still biometric, still requires hardware, early stage |
| **Human Passport (ex-Gitcoin)** | Stamp aggregator (GitHub, Google, ENS, etc.) | 2M users, $512M protected, no biometrics | Score-gameable, KYC-leaning, no native token, stamps expire every 90 days |
| **BrightID** | Social graph verification | Privacy-friendly, no KYC | Coordination friction, slow to scale, no economic flywheel |
| **Proof of Humanity (UBI)** | Video selfie + vouching | UBI narrative | Tiny user base, off the radar |

**The unclaimed middle:** a protocol that (a) doesn't require biometrics or hardware, (b) is cheaper per-verification than anyone else by 10x, (c) builds reputation that grows over time instead of expiring, (d) is consumer-app-shaped rather than DeFi-shaped.

---

## 4. The Wedge — What HUMA Does Differently

**Core insight: humans leak signal continuously. Bots don't.**

Instead of one-time hardware verification, HUMA aggregates *continuous, low-cost signals* into a reputation score that strengthens with age:

1. **Multi-source attestations (modular):** plug into existing PoP systems (World ID, Humanity Protocol, Human Passport) as one of many inputs, not the foundation. Use what works; don't compete head-on.
2. **Behavioral entropy:** sustained patterns across time — typing cadence, session rhythms, device entropy, social graph density. Bots can fake one signal; faking 20 signals over 6 months at scale costs more than the value of the credential.
3. **Stake-weighted reputation:** users stake $HUMA to vouch for other users. False vouches get slashed. Reputation compounds.
4. **Time-decay-proof:** unlike Passport stamps that expire, HUMA reputation **gains weight with continuous activity**, like a credit score.
5. **Per-check cost under $0.001:** Solana makes 1,000 verifications cost less than one Passport check on Ethereum.

The output is a single API call: `getHumanityScore(wallet)` → 0–100 + age + signals breakdown. Apps decide their threshold.

---

## 5. Token Name — Recommendations

`VERA` is taken several times. Strong available-sounding candidates (verify on CoinGecko/CMC/Solscan before committing):

| Name | Why it works | Vibe |
|---|---|---|
| **HUMA** | Short, evocative, looks like "human" without saying it; works in any language | Recommended primary |
| **SAPI** | From *sapiens*; technical, distinctive, owns the "thinking being" frame | Strong alternate |
| **PULSE** | The heartbeat of being alive; great for marketing | Consumer-friendly |
| **KIN** | "Of our kind"; tribal warmth, three letters | Community-leaning |
| **ANIMA** | Latin for soul/breath; mystical edge | Brand-forward |

**Recommendation: HUMA.** It's short, brandable, pronounceable in every market, and the four letters look like the start of "human" — instant comprehension on a billboard, a tweet, or a button.

---

## 6. Blockchain Choice — Solana

Based on Q1 2026 median fee data across major active chains:

| Chain | Median fee | TPS | Verdict |
|---|---|---|---|
| **Solana** | ~$0.0008 | 65,000+ | **Recommended.** Sub-cent fees even under load, consumer-app ecosystem, Firedancer stability upgrade live |
| Base | ~$0.003 | ~1,000 | 3x more expensive, still solid backup |
| Sui | ~$0.001 | high | Strong, but smaller dev ecosystem |
| World Chain | $0 for verified | Ethereum L2 | Free but locks you into WLD ecosystem and trust issues |
| Polygon | ~$0.005 | ~2,000 | Slower momentum |
| Ethereum mainnet | ~$0.50–15 | 15–30 | Disqualified on cost |

**Why Solana wins for this use case:**
- Reputation queries need to be near-free to be called per-action (every post, every comment, every checkout). Solana is the only major chain where $0.001 per call is structurally sustainable.
- Consumer wallets (Phantom, Backpack) have better UX than Ethereum equivalents — critical for non-crypto-native users.
- Compressed NFTs (cNFTs) let HUMA issue reputation credentials at ~$0.00005 each, vs. $0.50+ on Ethereum.
- Firedancer client upgrade has materially reduced the historical outage concern.

---

## 7. Architecture (MVP-Friendly)

```
USER ──→ HUMA App ──→ Signal Collectors ──→ Reputation Engine ──→ On-chain Score (Solana)
                          │                       │
                          ├─ World ID (optional)  ├─ Stake-weighted vouching
                          ├─ Human Passport       ├─ Behavioral entropy
                          ├─ Phone/SMS attest     ├─ Time decay (positive)
                          ├─ Social graph         └─ Slashing on fraud
                          └─ Device entropy
                                  │
                                  ▼
                  API ── getHumanityScore(wallet) ── 3rd-party apps
```

**MVP stack:**
- Solana program in Anchor (Rust) for score storage + staking + slashing
- cNFT for the reputation credential (Metaplex Bubblegum)
- Off-chain signal collection in TypeScript + Postgres
- ZK proofs (using Light Protocol on Solana) for selective disclosure
- Web app + mobile SDK + REST API

**Realistic build time:** 3–5 months with a team of 2 senior engineers + 1 designer. Cost roughly $150K–$300K to MVP if outsourced, materially less if you co-build.

---

## 8. Go-to-Market — Viral, Not Paid

The token *is* the marketing budget. Five-step plan:

1. **Founding 1,000.** Hand-pick 1,000 high-signal crypto-native users (Farcaster power users, top Gitcoin Passport holders, verified Worldcoin users). Free reputation credential + early staking allocation. They become the social proof.

2. **Snapshot existing PoP networks.** Anyone with a Human Passport score >20 or a World ID can claim a starter HUMA score with no friction. **Instant 2M-user TAM on day one** without acquiring a single user from scratch. This is the wedge that beats cold-start.

3. **"Verified human" badge across X/Farcaster.** Public, free integration. Once 50K profiles show the badge, the social pressure makes the next 500K want it. Same dynamic as the blue check, but earned not bought.

4. **Stake-to-vouch viral loop.** To vouch for a friend, you stake $HUMA. The friend gets boosted reputation, you earn rewards if they stay clean, you get slashed if they're a bot. Every existing user has incentive to onboard 5–10 real friends. This is structurally viral and self-policing.

5. **Developer airdrop.** Any app that integrates the API and processes >10K queries gets retroactive $HUMA. Build the supply side of the marketplace by paying integrators in equity-equivalent. Same playbook that won Uniswap and Blur.

**Founder personality on X/Farcaster** through the entire build — daily progress, screenshots, integration wins, slashed-bot trophies. Crypto rewards founders who post.

**Zero paid acquisition until $10M ARR.** Viral mechanics carry it or the thesis is wrong.

---

## 9. Tokenomics (Lean and Defensible)

**Total supply:** 1B HUMA, fixed.

| Allocation | % | Vesting |
|---|---|---|
| Community airdrop & rewards | 40% | 4 years, performance-tied |
| Ecosystem grants (apps, integrators) | 20% | 3 years, milestone-based |
| Team & advisors | 15% | 4 years, 1-year cliff |
| Treasury (DAO-controlled post year 2) | 15% | Locked |
| Initial liquidity | 5% | TGE |
| Public sale (if needed) | 5% | TGE |

**Token utility (the part that matters legally):**
- **Stake to vouch** — locked collateral for vouching credibility (utility, not yield)
- **Pay for queries** — apps querying the API pay in HUMA, which is burned (deflationary, demand-driven)
- **Governance** — score-weighting parameters, slashing rules, signal source approvals
- **No dividend, no buyback-and-distribute, no profit promise** — keeps it on the "utility" side of the Howey test

**Revenue model:**
- Apps pay per-query in HUMA (priced in USD, paid in token at market rate)
- 70% of fees burned, 30% to treasury
- Target: $0.0005 per query, 1B queries/year = $500K initial revenue, scales with adoption

---

## 10. Roadmap

| Phase | Timeline | Milestones |
|---|---|---|
| **0 — Pre-launch** | Months 0–3 | Whitepaper, token design, founding team, legal opinion |
| **1 — MVP** | Months 3–6 | Solana program live on devnet, web app, snapshot integration of Passport/World ID, 1K founding users |
| **2 — Mainnet + TGE** | Months 6–9 | Mainnet launch, $HUMA TGE, X/Farcaster badge integration, first 10 app integrations |
| **3 — Network effects** | Months 9–18 | 1M+ verified humans, 100+ app integrations, mobile SDK, ZK selective disclosure |
| **4 — DAO transition** | Months 18–24 | Governance handover, foundation structure, multi-chain expansion |

---

## 11. Legal Posture (Critical, Don't Skip)

The token is **structured as utility, not security.** Concrete moves:

- **No "investment" language anywhere** in marketing, whitepaper, Twitter
- **No profit-sharing or buyback** — fees burned, not distributed
- **Working product at TGE** — token has functional utility on day one (staking, querying, governance), not just a promise
- **Foundation in a friendly jurisdiction** — Cayman Islands or Switzerland (Zug) are standard for this profile
- **No US public sale** at launch; geo-block US for token purchases until regulatory clarity
- **Privacy by design** — no PII stored on-chain, ZK proofs for sensitive attestations (mitigates GDPR/CCPA exposure)
- **Engage crypto-native counsel early.** Cooley, Latham, or specialized boutiques like Sullivan & Worcester. Budget $30K–$60K for the initial opinion and structuring.

This isn't bulletproof, but it's the standard playbook that has kept utility-token protocols out of major enforcement actions for the last several years.

---

## 12. Risks & Honest Failure Modes

1. **World/Humanity Protocol wins the standard before HUMA scales.** Mitigation: integrate them as inputs, don't compete head-on. Be the reputation layer above the verification layer.
2. **Behavioral signal collection feels like surveillance.** Mitigation: all signal collection is opt-in, client-side, ZK-proven. Users see exactly what's collected. No raw data leaves the device.
3. **Sybil attacks on the vouching system.** Mitigation: stake requirements scale with reputation; slashing is automatic; vouching graphs are analyzed for collusion patterns.
4. **Regulatory clampdown on PoP biometrics also catches HUMA.** Mitigation: biometric inputs are optional, not required. Behavioral + social graph + device + multi-attestation can reach high scores without any biometric.
5. **Token price volatility makes per-query pricing unstable.** Mitigation: queries priced in USD, paid in HUMA at oracle rate, with treasury smoothing reserves.
6. **Cold start on the app-integration side.** Mitigation: pre-build SDKs and reference integrations for 3 high-profile partners before TGE.

---

## 13. What It Costs to Get to Launch

| Item | Cost (USD) |
|---|---|
| MVP engineering (2 devs × 5 months) | $120K–$200K |
| Design (UX + brand) | $20K–$40K |
| Legal (token structuring + foundation setup) | $40K–$80K |
| Security audit (mandatory pre-TGE) | $30K–$60K |
| Smart contract infra + hosting (year 1) | $15K |
| KOL/community seeding (in-kind tokens, not cash) | $0 cash |
| Marketing (organic only) | $0 cash |
| **Total cash burn to TGE** | **~$225K–$395K** |

The token allocation funds everything post-TGE. The hardest dollars are the first ~$300K of pre-launch capital. Realistic raise: $1M–$2M pre-seed at a $10M–$20M valuation from crypto-native angels (Anatoly Yakovenko, Balaji, Multicoin scouts, Variant scouts). The thesis is investable.

---

## 14. Why This Beats the Idea You Started With (JOBS)

- **No payroll API integrations needed** — verification is built into the protocol itself
- **No employment law exposure** — no referral fees for hires, no commission flows
- **Larger TAM** — every app on the internet, not just hiring platforms
- **Stronger tailwind** — bot crisis is accelerating monthly, hiring referrals are a slower-moving market
- **Cleaner token utility** — querying a reputation score is unambiguously a service, not a financial product

You can still build the JOBS use case **on top of HUMA later** as one of the killer apps. Verified humans get hired faster; the reputation graph becomes the substrate.

---

## Bottom Line

The "verified human" market is being created in real-time and the leader is wobbling. There's a 12–24 month window to define the category with a leaner, cheaper, biometric-optional alternative. Solana gives you the fee structure to make it actually usable at internet scale. The token mechanics give you the marketing budget. The legal posture keeps you out of the worst regulatory swamps.

Build cost: ~$300K + 6 months. Win condition: 1M verified humans and 100 app integrations by month 18. If you hit that, you're either the leader or a credible acquisition target for one.
