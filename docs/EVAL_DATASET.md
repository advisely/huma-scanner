# Evaluation Dataset

> **Status.** This is the plan written before the first measurement, for a hosted API that is not built. The measurement
> that was made, on 2,000 Ethereum wallets, is in the [methodology](../scanner/METHODOLOGY.md): ROC-AUC 0.7663, false
> positive rate 9.50%, false negative rate 62.10%.

The pre-launch evidence gate. Without measured separation between human and bot/sybil populations on a held-out dataset, HUMA launches as a polished but unvalidated heuristic — and the credibility damage of a bad first launch is hard to recover from.

This document defines the **minimum corpus, the measurement procedure, and the gate criteria** for opening the public API in Week 4.

---

## Why This Gate Exists

The scoring formula in `SCORING_ALGORITHM.md` looks principled on paper. Whether it actually separates real humans from sybil farmers / bots / scripted accounts is an empirical question that paper math cannot answer.

A launch without an eval set means:
- We can't quote a false-positive rate to customers
- We can't promise a calibration improvement from `/v1/feedback` (no baseline)
- The first integrator who hits a bad threshold becomes the public counter-example
- Calibration only matters if there's something *being* calibrated

The eval set is the **measurement substrate** that later calibration works against.

---

## Minimum Pre-Launch Corpus

### Labeled human accounts: ≥ 1,000

Sources (in priority order):

1. **Self-volunteered HUMA early users** with multiple verified signals — opt-in to be part of the eval corpus. Easiest, highest quality, smallest sample.
2. **Public crypto-active addresses with non-airdrop activity history** — wallets that have paid gas for non-claim transactions across multiple chains across multiple months. Strong (not perfect) human prior.
3. **GitHub accounts with > 3 years of activity and ≥ 100 commits across multiple repos and non-trivial PR review history** — extremely strong human prior.
4. **Known-good lists from partner projects** (when partners exist) — e.g., a quest platform's verified-completer list with their internal labels.

For each labeled account, store: handle(s), label source, label confidence, label timestamp. **Never** store anything we don't already store for normal users — labels are an attribute, not a PII expansion.

### Labeled bot/sybil/farmer accounts: ≥ 1,000

Sources (in priority order):

1. **Published sybil cluster research** — academic and industry reports on airdrop farming (Hop, Optimism, Arbitrum, LayerZero, etc. have public post-mortems with wallet lists). Use these as-is for the "known sybil" class.
2. **Public bot account datasets** — Twitter/X bot research datasets (e.g., Botometer training data, when license permits) for the "automation likelihood" class.
3. **Known-bad lists from partner projects** — appeals-process-confirmed bot bans from anyone willing to share.
4. **Adversarial self-test accounts** — accounts we deliberately farm to measure how far we can push the score with reasonable effort. This becomes the floor on what attackers can do.

For each labeled account, store the same fields as above plus: which sub-class (`sybil_cluster`, `automated_bot`, `farm_account`, `adversarial_selftest`).

### Audit + retention

- The eval set is **stored in a separate Postgres schema** (`eval`) with separate RLS — only the founder (and eventually a small ops team) can read it. It is **not** queryable via the public API.
- The list is itself confidential. Public knowledge of which wallets are in the eval set is a contamination risk.
- Retention: indefinite. Once an account is labeled, it stays labeled even if its score moves. The eval set is the historical record of "what we knew when."

---

## Measurement Procedure

Run weekly during scoring development (Week 3) and at every algorithm version bump:

1. Compute `score`, `confidence`, and full breakdown for every account in both classes using the current `algorithm_version`.
2. Produce:
   - **ROC curve** with AUC
   - **Precision-Recall curve** for the bot class
   - **Calibration curve** (predicted score bucket → observed bot-class rate)
   - **False positive rate (FPR) and false negative rate (FNR) at thresholds 30, 50, 65, 80**
   - **Per-source contribution histograms** for both classes (which signals are doing the lifting? which are correlated noise?)
   - **List of misclassified examples** for manual review (high-score sybils and low-score humans get an eyeball pass)
3. Diff vs the previous run. Significant regressions block deploy.

Output goes into `docs/eval/results-<YYYY-MM-DD>.md` — checked in. The progression is the artifact.

---

## Gate Criteria for Week 4 (Public API Open)

The numeric thresholds below are **placeholders, not permanent benchmarks.** Final numbers must be set *before* the Week 4 deploy based on what's achievable with the v0.1 formula on the actual collected corpus. Setting them now risks two failure modes: too low (we ship a weak score), too high (we never ship).

### Mandatory before opening the public API

- [ ] **Corpus size:** ≥ 1,000 labeled humans + ≥ 1,000 labeled bot-class accounts collected
- [ ] **Measurement reproducible:** `pnpm eval` reproduces the full report from the corpus in < 5 minutes
- [ ] **ROC-AUC target set in writing** before Week 4. **Initial placeholder target: ROC-AUC ≥ 0.75** on the held-out eval set. This is a candidate gate, not a permanent benchmark — adjust based on what the v0.1 formula actually achieves and what the wedge customer needs.
- [ ] **FPR documented at the recommended default threshold** (currently `score ≥ 50` for "probably human"). The number, whatever it is, ships in the docs.
- [ ] **FNR documented at the same threshold.** Same — the number ships.
- [ ] **Calibration curve documented.** Are score-50 accounts actually ~50% likely to be human? If the curve is wildly miscalibrated, the score is misleading regardless of AUC.
- [ ] **Known failure modes catalogued.** At minimum: what kinds of accounts the v0.1 formula systematically over-scores or under-scores. Document, don't hide.
- [ ] **Adversarial baseline:** result of one "how high can we farm a HUMA score with $X of effort" exercise. The number sets the customer-facing "attack ROI" baseline.

### Soft criteria (track but don't block)

- Per-source contribution stability — sources contributing wildly different lift across re-runs are unstable
- Behavioral signal lift (if extension corpus exists) — measured separately since it's opt-in
- Cross-class confidence distribution — confidence on bots should be low, on humans high; if not, the confidence formula needs a retune

---

## Reporting Outward

What we publish to customers:

- The eval methodology (this doc, sanitized)
- The headline metrics (AUC, FPR/FNR at default threshold, calibration shape)
- The known failure modes
- Updated metrics with each algorithm version bump

What we do NOT publish:

- The specific wallet/handle lists in the corpus (contamination)
- The exact composition of the bot-class sub-classes (gives attackers a target)
- Per-source contribution histograms in full detail (gives attackers a recipe)
- The adversarial self-test methodology (gives the next attacker our last attack)

This is the same asymmetry as the calibration weights: results are public, mechanism is internal.

---

## Maintenance

- Add ~50 new labeled accounts per week minimum from Week 4 onward, drawn from new sign-ups (with consent) and from `/v1/feedback` reports that meet a confidence bar
- Retire ineligible labels (e.g., a wallet labeled "human" that later joined a sybil cluster → relabel + investigate why the prior was wrong)
- Re-run the full eval before every `algorithm_version` bump
- Quarterly: audit the eval set for staleness, contamination, and class drift

---

## When the Gate Slips

If the eval gate isn't met by the planned Week 4 date:

- **Acceptable response:** delay the public API open by 1–2 weeks while improving the formula or growing the corpus. Better to launch with the number than to launch without it.
- **Not acceptable:** lowering the placeholder gate to ship on schedule, or launching without an eval at all.

A launch on schedule with a weak score is worse than a launch two weeks late with a credible one. The damage to credibility from "HUMA scored my known-good wallet 22" is asymmetric.
