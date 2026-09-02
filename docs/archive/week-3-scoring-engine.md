# Week 3 — Scoring Engine

Goal: signals → score. Pure, testable, config-driven scoring library used by the dashboard and (next week) the API.

By Sunday night: my own profile shows a real computed score with full breakdown.

---

## The Master Prompt

```
Continuing HUMA Protocol. Week 2 done — 5 signal sources connecting.
Week 3: build the scoring engine.

Read in order:
- /CLAUDE.md
- /03-architecture/SCORING_ALGORITHM.md (this is the spec, read carefully)
- /03-architecture/DATABASE_SCHEMA.md (sections: user_signals, user_scores)
- /04-design/COMPONENT_LIBRARY.md (SignalBreakdown component)
- This file

Build the scoring engine as a pure TypeScript package in packages/scoring/.
NO database calls, NO external I/O — only functions transforming signals
into scores. The web app calls it; the API (next week) will call it.

Confirm understanding of the algorithm, then ask me to start Task 1.
```

---

## Task 1: Scoring config

```
Task 1: Create the scoring config.

In packages/scoring/src/config.ts, export a frozen config object with
the weights from SCORING_ALGORITHM.md:

export const SCORING_CONFIG_V01 = {
  version: 'v0.1',
  weights: {
    github: { age: 8, commits: 8, repos: 2, followers: 2 },
    x: { age: 8, ratio: 6, posts: 4, engagement: 2 },
    google: { age: 4, workspace: 4, domainAge: 2 },
    phone: { verified: 5 },
    passport: { stampScore: 15, scoreThreshold: 20 },
    worldcoin: { orb: 25, phone: 10 },
    ens: { age: 5, ageMaxYears: 2 },
    fid: { age: 5, casts: 3, followers: 2 },
    timeBonus: { max: 10, maxYears: 5 },
  },
  caps: {
    perSourceMax: 25,
    totalMax: 100,
  },
} as const;

export type ScoringConfig = typeof SCORING_CONFIG_V01;

Export a registry so we can support multiple versions later:
- getConfig('v0.1') → SCORING_CONFIG_V01
```

---

## Task 2: Per-source scoring functions

```
Task 2: Build per-source contribution functions.

In packages/scoring/src/sources/, one file per source:
- github.ts
- x.ts
- google.ts
- phone.ts
- passport.ts
- worldcoin.ts
- ens.ts
- fid.ts

Each exports:
export function scoreXxx(signals: Signal[], config: ScoringConfig): SourceContribution

Where SourceContribution = {
  source: SignalSource,
  contribution: number,         // 0..maxForSource
  maxContribution: number,
  factors: Array<{
    type: string,
    value: number,
    contribution: number,
    explanation: string,
  }>,
}

Implement exactly the formulas in SCORING_ALGORITHM.md. Each factor
gets clamped to its max BEFORE summing.

Write Vitest tests in __tests__/sources/{source}.test.ts that cover:
- Empty signals → contribution = 0
- Each factor at max → factor capped at max
- All factors at max → source contribution capped at source max
- Realistic mix → expected contribution within tolerance
- Edge cases (e.g. very young account, very old account)

Aim for > 95% coverage.
```

---

## Task 3: Compose into final score

```
Task 3: Compose source contributions into the final score.

In packages/scoring/src/compute.ts:

export function computeScore(
  signals: Signal[],
  config: ScoringConfig = SCORING_CONFIG_V01
): ScoreResult {
  // Group signals by source
  // Call each source scorer
  // Sum contributions, cap at 100
  // Compute confidence (see formula in SCORING_ALGORITHM.md)
  // Compute age_days (oldest signal across sources)
  // Build breakdown array
  // Return { score, confidence, age_days, breakdown, algorithm_version }
}

Confidence formula:

confidence =
  0.20 * (numSourcesConnected / 5)
  + 0.20 * crossSourceConsistency
  + 0.15 * (oldestSignalYears / 5)
  + 0.20 * (hasStrongSignal ? 1 : 0)
  + 0.10 * (noRecentDisconnects ? 1 : 0)
  + 0.15 * (recentRefreshFresh ? 1 : 0)

Where:
- crossSourceConsistency = 1 if usernames consistent across sources, else 0.5 fallback
- hasStrongSignal = worldcoin OR passport > 20 OR (github > 5 years AND phone)

Test the composition with realistic profiles:
- Empty user: score 0, confidence 0
- Worldcoin-only: score ~25-35, confidence ~0.4
- Multi-source veteran: score 80+, confidence 0.85+
- Suspicious bot pattern (multiple new accounts): low score, low confidence
```

---

## Task 4: Wire scoring into dashboard

```
Task 4: Connect the scoring engine to the dashboard.

In apps/web:

1. Server action `computeMyScore()` in app/dashboard/actions.ts:
   - Loads current signals for authenticated user from user_signals
   - Calls computeScore(signals)
   - Upserts result into user_scores table (with expires_at = now + 1 hour)
   - Returns the ScoreResult

2. app/dashboard/page.tsx:
   - On page load, server-side check: is cached score in user_scores
     valid (expires_at > now)?
   - If yes, use it; if no, recompute
   - Pass result to <ScoreRing />, <SignalBreakdown /> components

3. Cache invalidation:
   - Any time signals change (Week 2 wire-up), the trigger already
     sets expires_at = now()
   - Server action checks expires_at and recomputes accordingly

4. Show breakdown:
   - Render <SignalBreakdown /> for each source
   - Per /04-design/COMPONENT_LIBRARY.md spec
   - Order sources by contribution desc

Test: connect 3 sources, see my score render, see breakdown, hit
refresh → score updates if any signal changed.
```

---

## Task 5: Score history

```
Task 5: Track score over time.

When user_scores is upserted, also insert into a new score_history
table:

CREATE TABLE score_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score SMALLINT NOT NULL,
  confidence NUMERIC(3,2) NOT NULL,
  algorithm_version TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_history_user_time ON score_history(user_id, recorded_at DESC);

Add migration 0007_score_history.sql.

Only insert if the score actually changed from the previous entry
(avoid spam). Check the last record before inserting.

Build a "Score over time" chart on the dashboard using Recharts
(install in apps/web). Min 7 days, max 90 days. If history is empty
(first computation), show "Connect more signals to start building history."
```

---

## Task 6: Edge cases and explanation tooltips

```
Task 6: Handle edge cases and add explanation UX.

Edge cases:
- User has 0 signals: show "Connect signals to compute your score"
- User has 1 signal: show score but with prominent confidence warning
- User has a strong signal but no others: explain "You'd benefit from
  one more independent signal"

Add tooltip on each SignalBreakdown row that explains the formula:
"GitHub age 5.2 years × 8 / 3 = 8.0 (capped)"

Add a "What is this?" link below the score ring that opens a modal
explaining how the score works, with link to docs.

Add a "Why is my score this number?" interactive: hover over each
breakdown row → highlight which signals contributed.
```

---

## Task 7: Tune with real data (informal)

```
Task 7: Tune the weights based on real users.

Get 5–10 friends to connect their accounts (DM them on X). Look at
their scores. Do they feel right? Adjust weights in config.ts.

If you find yourself wanting to bump someone with strong GitHub history
but no Web3 footprint, the weights are off. Iterate.

When the weights change meaningfully, bump version to v0.2:
1. Add SCORING_CONFIG_V02 to config.ts (don't modify v0.1)
2. Update the dashboard to use v0.2 by default
3. Old user_scores rows are auto-recomputed next time they're accessed
4. Log "algorithm_version" in every score response so we can track
   adoption
```

---

## Definition of Done for Week 3

- [ ] packages/scoring/ exists with pure functions + 95%+ test coverage
- [ ] Per-source scorers for all 5 connected sources
- [ ] Composition function with confidence calculation
- [ ] Dashboard shows real computed score with full breakdown
- [ ] Score history table + 7-day chart
- [ ] Explanation UX for the score
- [ ] At least 5 real test users, scoring feels right

---

## Time Estimate

- Sat: Tasks 1-3 (scoring core, ~6 hours)
- Sun: Tasks 4-7 (dashboard wiring, polish, tuning, ~6 hours)

---

## Common Gotchas

- **Don't recompute on every page load.** Cache reads from user_scores. Recompute only when cache is expired or invalidated.
- **Time math is fiddly.** Use `date-fns` for date diffs. Test around DST and leap years.
- **Log scaling for ratios:** `Math.log(ratio + 1) / Math.log(50 + 1)` — the +1 avoids `log(0)`.
- **Caps before sums.** Always cap each factor's contribution before summing into source contribution; cap source contribution before summing into total.
- **Round at the end.** Compute in floats, round to int only when returning. Otherwise you get rounding errors compounding.

---

## End-of-Week Marketing

```
Day 21 update: HUMA now computes real scores.

Mine: 73 (confidence 81%)
@vitalik would be ~96 if he signed up
A new spammy bot account scored 4

You can already see who's real. Public API drops next week.

[screenshot of dashboard with score ring + breakdown]
```

This is the moment people start to "get it." Make the screenshot beautiful.
