# Scoring Algorithm

> **What runs today** is the box under Variant A: `wallet-graph-v0.3.1`, four wallet-graph checks, limits 60 and 80.
> The rest of this page (handles, identity sources, behavioral signals, calibration) is design and is not built.

The core IP. Tune carefully. Versioned (algorithm_version field) so we can evolve without breaking integrations.

## Design Principles

1. **Single number, 0–100.** Easy to threshold (v0.3 Variant A default: exclude below 60, accept at 80+).
2. **No single signal is sufficient.** Even a verified Worldcoin user maxes at ~30 from that signal alone. Composition wins.
3. **Time-weighted.** Older accounts with sustained activity beat newer accounts with the same point-in-time profile.
4. **Bounded contributions.** No single signal can dominate. Caps prevent farming.
5. **Confidence is separate from score.** A score of 73 with confidence 0.4 means "we estimate 73 but we're not sure." Don't conflate.
6. **Transparent.** Always return the breakdown. No black-box ML in v1 (add ML in Phase 3 as a *secondary* signal, not as the score itself).

## Algorithm v0.1 (MVP Formula)

The formula is **use-case-aware** from v0.1. For the Phase 1 wedge (airdrop sybil detection on wallet addresses), wallet-graph signals dominate. For the broader handle-based scoring path (X/GitHub usernames, where the entity has identity-source signals available), the identity formula applies. Both produce a 0–100 score and a signed attestation; only the contributor weights differ.

### Variant A — Wallet-address scoring (Phase 1 wedge primary)

When `handle_type ∈ {wallet, ens}`:

> **⚠ v0.3 CHANGE (2026-09-01) — the formula below describes v0.2 and is superseded for Variant A.**
>
> `onchain_history_contribution` and `time_bonus` **no longer contribute to the score**. Measured on the hard-negative eval (1,991 airdrop-eligible wallets):
>
> | Component | ROC-AUC |
> |---|---|
> | `wallet_cluster_contribution` (the 4 graph features) | **0.7661** |
> | `onchain_history + time_bonus` | **0.2634** — anti-predictive |
> | Combined (what v0.2 shipped) | 0.5772 |
>
> Those 35 of ~85 points rewarded aged wallets carrying transaction volume — precisely what aged-wallet farming produces — and dragged a working signal below the 0.75 target.
>
> **v0.3 Variant A is:** `score = clamp(0, 100, wallet_cluster_contribution × 2)`, i.e. `100 − 2×penalties`, with penalty caps doubled in the breakdown (−30 / −30 / −20 / −50) and default thresholds **60 / 80** (exclude / accept). `age_days` and `tx_count` remain top-level report fields — the operator still sees them, they simply no longer move the number.
>
> **Caveat:** sybil labels are 2024-era and negatives are current, so "age" partly separates label *vintage* rather than sybil-ness; the 0.2634 is likely inflated by that confound. Removal is justified because it measurably helps on the realistic population and aged-wallet farming is cheap — not because age is proven worthless in general.
>
> See `scanner/METHODOLOGY.md` for the measurement.

```
score = round(
  min(100, max(0,
    ( wallet_cluster_contribution // up to 50 points — DOMINANT for this variant
    + onchain_history_contribution// up to 25 points — age + gas + tx graph health
    + linked_identity_contribution// up to 15 points — if the wallet is signed-linked to a HUMA user with handle signals
    + behavioral_contribution     // up to 10 points — only if the linked HUMA user has extension data; otherwise 0
    + time_bonus                  // up to 10 points (oldest contributing signal age)
    ) * calibration_factor        // server-only, derived from integration_feedback; defaults to 1.0
  ))
)
```

**Why this variant exists:** a token foundation scoring a 50K-wallet eligibility list has no identity-source data for most of those wallets — they're addresses, not HUMA users. Identity signals like GitHub age contribute zero. Wallet-graph signals (shared funder, synchronized timing, cluster overlap with known sybils, common withdrawal address, gas-pattern similarity) are what catches airdrop sybils, and they're computable from public on-chain data for any address. This variant is what the airdrop wedge actually buys.

### Variant B — Handle scoring (broader API path)

When `handle_type ∈ {github, x, fid, email_hash, ...}`:

```
score = round(
  min(100, max(0,
    ( github_contribution         // up to 20 points
    + x_contribution              // up to 20 points
    + phone_contribution          // up to 5 points
    + passport_contribution       // up to 15 points
    + worldcoin_contribution      // up to 25 points
    + fid_contribution            // up to 10 points
    + behavioral_contribution     // up to 15 points (requires extension + ≥14 days collection)
    + wallet_cluster_contribution // up to 15 points — if the user has a verified linked wallet
    + time_bonus                  // up to 10 points
    ) * calibration_factor
  ))
)
```

Maximum possible (before calibration): 120 (Variant A) / 135 (Variant B) — capped at 100. Means you can lose one or two contributors and still hit max.

**Scope changes vs earlier drafts:**
- `wallet_cluster_contribution` is **new in v0.1** and is the **dominant** contributor for the airdrop wedge (Variant A, cap 50 pts). For handle-based scoring (Variant B), it caps at 15 pts and acts as a secondary signal. Wallet-graph signals are the actual moat-relevant input for Phase 1.
- `google_contribution` and `ens_contribution` are **removed from v0.1** and deferred to v0.2 (Phase 2).
- `behavioral_contribution` is **deferred from Week 5 to Phase 2** (AI-abuse wedge). It does not help the airdrop wedge — most scored wallets have no associated browser session in our extension. The extension still ships in Week 5 for badge injection; the behavioral *collector* module ships in Phase 2 when the AI-abuse wedge opens.
- `calibration_factor` is **new in v0.1.1** (Month 3+). Server-only per-source multiplier derived from `integration_feedback`. Applied at score-computation time, **not** exposed in the breakdown.

### `wallet_cluster_contribution` — sub-signals

This is the new dominant signal for Variant A. Sub-signals (all computed from public on-chain data):

```
wallet_cluster_contribution =
  // PENALTIES (each subtracts from a 50-point starting position; floor 0)
  - min(15, shared_funder_score)         // multiple wallets funded from same source in tight window
  - min(15, sync_timing_score)           // claims/txs clustered in time with peer wallets
  - min(20, known_cluster_overlap_score) // graph distance to wallets in our labeled-sybil corpus
  - min(10, common_withdrawal_score)     // multiple wallets withdraw to same address post-claim
  - min(8,  gas_pattern_similarity)      // similar gas/MEV behavior across cohort
  + min(50, max(0, 50 - sum_of_penalties))
```

Starts at 50 (presumed clean), subtracts for evidence of farming behavior. Floors at 0. Sub-signal definitions, thresholds, and graph-distance algorithm are **not published** — same asymmetry as calibration weights. Every published sub-signal becomes a recipe for evasion.

**Infrastructure dependency:** wallet-graph computation requires read access to blockchain RPC for the chains the wedge targets (Solana + Ethereum mainnet + Base for Phase 1). Use Helius for Solana, Alchemy or Quicknode for EVM chains. Free tiers cover MVP volume; budget ~$50/mo from Month 3 onward.

## Per-Signal Formulas

All formulas use config values from `packages/scoring/config.ts` so tuning doesn't require code changes.

### GitHub (up to 20 points)

```
github_contribution =
    min(8, age_years / 3 * 8)                  // age: up to 8 pts (max at 3 years)
  + min(8, commits_last_365d / 50 * 8)         // activity: up to 8 pts (max at 50 commits/year)
  + min(2, public_repos / 5 * 2)               // repos: up to 2 pts
  + min(2, followers / 10 * 2)                 // followers: up to 2 pts
```

### X / Twitter (up to 20 points)

```
x_contribution =
    min(8, age_years / 3 * 8)
  + min(6, followers_to_following_ratio_normalized * 6)  // sane ratio
  + min(4, post_count_normalized * 4)
  + min(2, engagement_rate * 2)
```

`followers_to_following_ratio_normalized` is `min(1, log(ratio + 1) / log(50 + 1))` — log-scaled so a normal user gets credit without rewarding influencer farms.

### Google (DEFERRED to v0.2)

Removed from the MVP formula. Will return in Phase 2 if integration demand justifies it. Placeholder for future:

```
google_contribution =
    min(4, account_age_years / 5 * 4)
  + min(4, has_workspace_or_corporate_email ? 4 : 0)
  + min(2, email_domain_age_years / 3 * 2)
```

### Phone (5 points)

```
phone_contribution = is_verified ? 5 : 0
```

(Possibly subtract if same phone is linked to many accounts — sybil signal. v0.2.)

### Human Passport (up to 15 points)

```
passport_contribution = min(15, passport_score / 20 * 15)
```

A Passport score of 20+ (their default human threshold) maxes our contribution.

### Worldcoin (up to 25 points)

```
worldcoin_contribution = is_orb_verified ? 25 : (is_phone_verified_only ? 10 : 0)
```

The Orb is the highest-confidence single signal in existence. Reward it heavily.

### ENS (DEFERRED to v0.2)

Removed from the MVP formula. Placeholder for future:

```
ens_contribution = min(5, registration_age_years / 2 * 5)
```

### Behavioral (up to 15 points, v0.1)

Requires the HUMA Chrome extension installed for at least 14 days. Server receives only hashed/bucketed features. The exact mapping from feature bucket to point contribution is **not published** — competitors who fake the features still need to know the LSH families and bucket scoring.

```
behavioral_contribution =
    min(4, typing_cadence_score)             // up to 4 pts — humans show natural variance
  + min(4, scroll_rhythm_score)              // up to 4 pts — distinct from bot scrolling
  + min(3, pointer_entropy_score)            // up to 3 pts — humans curve, bots line-segment
  + min(2, session_shape_entropy_bits / 8 * 2)  // up to 2 pts — bursty bots score low
  + min(2, device_entropy_uniqueness_score)  // up to 2 pts — combined with anti-farm checks
```

Where `*_score` for `typing_cadence`, `scroll_rhythm`, and `pointer_entropy` are derived from LSH-bucketed feature distances against a reference human population maintained server-side. Definitions are versioned (`behavioral_feature_version: 'bv1'`) and rotated when adversarial drift is detected.

Anti-replay: each behavioral submission includes `collection_window_days`, `extension_install_id` (anonymous), and a sequence number. Replaying old submissions caps the contribution at the previous value.

### Farcaster FID (up to 10 points)

```
fid_contribution =
    min(5, account_age_days / 365 * 5)          // age
  + min(3, casts_count / 100 * 3)              // activity
  + min(2, follower_count / 50 * 2)            // network
```

### Time Bonus (up to 10 points)

Reward users whose signals span a long time, even individually weak:

```
time_bonus = min(10, oldest_signal_age_years / 5 * 10)
```

Where `oldest_signal_age_years` is the age of the oldest contributing signal.

## Confidence Score

Independent of the score itself. Represents how reliable the score is. **Retuned vs the earlier draft** — single-signal users now cap closer to 0.30, not 0.45, so we don't oversell isolated Worldcoin-only or Passport-only verifications.

```
confidence = (
    0.30 * min(1, num_signals_connected / 5)           // breadth — heaviest weight
  + 0.15 * (cross_source_consistency)                  // signals don't contradict (computed from value ranges, NOT matching usernames)
  + 0.15 * min(1, oldest_signal_years / 5)             // depth in time
  + 0.10 * (has_at_least_one_strong_signal ? 1 : 0)   // worldcoin OR passport OR (phone + old_github)
  + 0.05 * (no_recent_disconnects ? 1 : 0)            // no churn
  + 0.10 * (recent_signal_refresh ? 1 : 0)            // data is fresh
  + 0.15 * (has_behavioral_signal_14d ? 1 : 0)        // extension installed and collecting ≥ 14 days
)
```

Bounded 0–1. With this weighting:
- 1 signal (any source, no behavioral): confidence ≈ 0.06 + 0.03 + (0.10 if strong else 0) + 0.10 ≈ **0.19–0.29**
- 3 signals + 14-day behavioral: ≈ 0.55–0.70
- 5+ signals + behavioral + multi-year depth: > 0.9

Single-signal Worldcoin-only no longer reads as "confident" — it reads as "we trust the source but the picture is narrow," which is the honest signal to send.

## Edge Cases

### Brand-new user
- Score: low (5–15)
- Confidence: low (< 0.3)
- Apps should treat as "unverified — needs more"

### Whale user (single very strong signal)
- Score: medium (40–60)
- Confidence: medium (0.5–0.7)
- Apps may allow but flag

### Multi-signal verified
- Score: 60+
- Confidence: > 0.7
- Apps treat as confirmed human

### Suspected bot (multiple weak signals all suggesting age but no activity)
- Score: 25–40
- Confidence: low (< 0.4)
- Apps should block or require additional verification

## Anti-Gaming Defenses

These are implemented server-side and are NOT exposed via the API:

1. **Same phone → max one user** (database constraint).
2. **Same OAuth provider account → max one user** (`oauth_credentials.UNIQUE`).
3. **Same-phone-many-accounts dampener** — if the verified phone is linked to ≥ 3 active accounts in the last 12 months, `phone_contribution` is multiplied by `1 / (n_linked_accounts)`. **Shipped in v0.1.** (Was queued for v0.2 in an earlier draft — moved up because phone is otherwise trivially recyclable.)
4. **Geographic / temporal anomaly** (v0.1.1) — if all signals were captured from the same IP block in the same minute, `confidence` is capped at 0.4 regardless of breadth.
5. **Behavioral submission replay** (v0.1) — see Behavioral section above; old sequence numbers cap contribution at the previous value.
6. **Per-source calibration** (v0.1.1, Month 3+) — derived from `integration_feedback`. Sources that consistently over-predict humanity in real-world outcomes get dampened. Server-only.
7. **Activity-pattern ML** (Phase 3+) — gradient-boosted overlay model.

### Removed: cross-platform username consistency bonus

The earlier draft proposed rewarding users whose username matches across GitHub / X / Farcaster. This is removed. In practice, sophisticated sybil farmers register matching handles on all three platforms in a single sitting; real humans often have *different* handles per platform because their preferred name was taken somewhere. The signal had the **inverse** of the intended effect. Use cross-source value-range consistency (e.g. activity volume correlating across sources) instead — already captured in the `cross_source_consistency` confidence input.

## Tuning Process

Don't tune in production. Use this workflow:

1. Snapshot 1,000 anonymized real users + 1,000 known-bot accounts (from public bot research datasets)
2. Compute v0.1 scores for both groups
3. Plot distributions. Goal: clear bimodal separation
4. Tune weights to maximize separation
5. Update `config.ts`, bump `algorithm_version` to `v0.2`
6. A/B test in production (10% of queries use v0.2, log both, monitor)
7. Roll out v0.2 when separation improves and no integration partner complains

## ML Approach (Phase 3+, not MVP)

When we have:
- 100K+ labeled user records (verified humans + reported bots)
- Behavioral signal data (typing cadence, session timing)

…train a gradient boosting model (XGBoost or LightGBM) that produces a *second* score (`ml_score`). The final score becomes:

```
final_score = 0.7 * rule_based_score + 0.3 * ml_score
```

The rule-based score is always explainable; ML adds non-linear nuance. Never let ML alone drive the score — it's a black box and users will rightfully demand explanations.

## Algorithm Versioning

Every score response includes `algorithm_version`. When v0.2 ships:

- v0.1 scores remain in the database
- New requests get v0.2 unless they pass `?version=v0.1` (Pro feature)
- Webhooks include the version
- Public changelog at `docs.huma.dev/changelog/scoring`

## TypeScript Reference Implementation

```typescript
// packages/scoring/src/index.ts

import type { Signal, ScoreResult, SignalContribution } from '@huma-protocol/types';
import { config } from './config';

export function computeScore(signals: Signal[]): ScoreResult {
  const contributions: SignalContribution[] = [];

  // GitHub
  const github = signals.filter((s) => s.source === 'github');
  if (github.length) {
    contributions.push(...computeGithub(github));
  }

  // ... repeat per source

  const score = Math.max(0, Math.min(100, sum(contributions.map((c) => c.contribution))));
  const confidence = computeConfidence(signals, contributions);
  const ageDays = computeOldestSignalDays(signals);

  return {
    score: Math.round(score),
    confidence: round(confidence, 2),
    age_days: ageDays,
    breakdown: contributions,
    algorithm_version: 'v0.1',
  };
}
```

Full implementation in the `packages/scoring/` workspace. Always pure functions — no I/O, no side effects, fully testable.

## Testing

The scoring module has 100% test coverage. Cases include:
- All-zero signals → score 0, confidence 0
- Single signal at max → score capped at that signal's max contribution
- All signals at max → score 100, confidence > 0.9
- Mixed real-world profiles drawn from anonymized historical data
- Edge cases: brand-new accounts, dormant accounts, contradiction patterns

See `06-testing/TEST_CASES.md` for the full corpus.
