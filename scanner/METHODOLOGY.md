# Methodology and results (eval v2, 2026-09-01)

This is the long version of [How well it works](https://github.com/advisely/huma-scanner#how-well-it-works) in the README.
Release 0.8.0 did not change the scoring: all 2,000 wallets of this evaluation still get exactly the same score.

**Question.** Does the wallet-graph score separate known sybils from wallets a customer would actually hand us? This is the project's primary evaluation gate: ship only at ROC-AUC ≥ 0.75 with a false-positive rate under 10% at the default threshold, or don't ship.

> **Eval v1 (AUC 0.9309) is superseded and should not be quoted.** Its negatives were unique EOA senders from recent mainnet blocks — people transacting on a Tuesday, most of whom never touch an airdrop. The deployment population is an *eligibility list*, where every wallet is airdrop-active by construction. v1 therefore measured an easier question than the product answers, and the number was inflated by a wallet-age artifact (median age 1,242 days for the 2024-era sybil labels vs 162 days for current-day negatives). Re-running the identical positives against airdrop-eligible negatives scored **0.4002 — below chance.** The corpus builder and the fixes are in this repository.

**Corpus.** n = 2,000 EVM wallets, 50/50:
- **1,000 `known_sybil`** — random holdout from the LayerZero community mirror, removed from the scan-time corpus so no wallet can flag itself (24,836 of 25,836 labels remain). Identical wallets and seed as v1, so the two runs are directly comparable.
- **1,000 `airdrop_active_unflagged`** — distinct EOA senders to airdrop-eligibility venues (bridge and L2 deposit contracts) over a 400k-block window, minus the full sybil corpus and the CEX allowlist. "Unflagged," not verified clean: the LayerZero list is not exhaustive, so some are undetected sybils. That noise **depresses** measured performance, which is the safe direction for a kill-criterion gate.

**Procedure.** One interleaved scan over the mixed set (`algorithm_version: wallet-graph-v0.3.1`, free-tier Alchemy). **2,000 of 2,000 scored — no wallets dropped, the report is not `partial`.** Wallets that hit rate limits on the first pass were recovered by re-running against the retained probe cache, which costs no RPC.

**The corpus has been scanned more than once, and we publish the spread.** This run scored **0.7663** on the full 2,000. The previous run of the same corpus scored **0.7669** on the 1,991 it managed to probe. Nothing in the scorer changed between them that affects this population, so the ~0.0006 gap is run-to-run variation from re-probing live chain data. A classifier metric quoted to four decimals with no stability band invites more confidence than one run earns.

## Results

| Metric | Value | Our limit |
|---|---|---|
| **ROC-AUC** | **0.7663** | at least 0.75 ✅ |
| FPR @ default threshold (score < 60) | **9.50%** | at most 10% ✅ |
| FNR @ default threshold | 62.10% | ⚠ see below |

Threshold sweep:

| Exclude if score < T | FPR | FNR |
|---|---|---|
| 30 | 5.5% | 96.5% |
| 40 | 5.7% | 85.5% |
| 50 | 7.4% | 72.7% |
| **60 (default)** | **9.5%** | **62.1%** |
| 70 | 11.4% | 51.3% |
| 80 | 15.0% | 37.3% |
| 90 | 27.1% | 24.9% |

T=60 is the most sensitive cut our limits permit: T=70 reaches an FPR of 11.4%.

Calibration by score decile (sybil share per bin):

```
score   10-19  20-29  30-39  40-49  50-59  60-69  70-79  80-89  90-99
n            7     83    112    145    127    127    176    245    978
sybil%   100%    34%    98%    88%    84%    85%    79%    51%    26%
```

**What changed between v1 and v2 — two real defects, both invisible under v1's easier corpus.**

1. **`common_exit` was inverted.** It fired on 100% of clean wallets vs 78% of sybils, and was the most-fired feature. ~85% of the airdrop-active cohort shared the same popular router and token contracts; the 72-entry CEX allowlist could not suppress those. Fixed by skipping exits shared by ≥20% of a cohort — a destination most of the cohort uses carries no clustering information. The feature's discriminative gap flipped from **−21.9 to +51.9**.
2. **The age/activity bonus was anti-predictive.** Decomposing the score: `wallet_cluster` (the four graph features) scored **AUC 0.7661** on its own, while `onchain_history + time_bonus` scored **0.2634** — worth 35 of ~85 points and actively fighting the signal, because it rewards aged wallets carrying transaction volume, which is exactly what aged-wallet farming produces. v0.3 removes both from the score, rescales the cluster contribution to 0–100, and recalibrates thresholds to 60/80.

**A third iteration was attempted and found nothing. Reported because a negative result is evidence too.**

`common_exit` fires on 24% of clean wallets — six times the rate of `shared_funder` and a hundred times `cluster_overlap` — and its peer graph collapses into a single 876-wallet component covering 44% of the cohort. That looks like a defect, so 15 tuning candidates were swept against the same corpus: continuous IDF weighting in place of the binary cliff, minimum peers per destination, minimum distinct shared destinations, and tighter cliff values.

**Every one of the 15 scored significantly worse** (95% CI on ΔAUC excluding zero, downward, paired bootstrap, 500 replicates). Two results explain why:

- **Dropping `common_exit` entirely costs −0.0322 AUC.** The feature carries real signal despite its false-positive rate.
- **The 20% "ubiquitous destination" cliff suppresses zero destinations in this cohort**, yet tightening it to 10%, 5% or 2% degrades AUC monotonically (−0.0222, −0.0188, −0.0154). So the 24% clean firing does *not* come from popular routers being mistaken for farms. It comes from destinations shared by fewer than 2% of the cohort — genuinely rare addresses, which is exactly what the feature is supposed to fire on. It looked like a defect and is not one.

The decision rule — adopt only if the 95% CI on the AUC delta excludes zero, FPR stays under 10%, and AUC clears 0.75 — was written down *before* the numbers were known, and it earned its keep: on a partial 1,587-wallet cohort one candidate led at **+0.0040** with a CI excluding zero, and at the full 2,000 it **flipped to −0.0057**. Picking the best of 16 rows without an interval would have shipped a regression as an improvement.

**Known limitations.**
- **FNR 62% at the default cut.** The tool misses roughly 3 in 5 sybils. It is a ranking-and-evidence layer, not an auto-ban: the operator's call is final.
- **Temporal confound.** Sybil labels are 2024-era; negatives are current. "Age" therefore partly separates label *vintage* rather than sybil-ness, so the 0.2634 above is likely inflated. Dropping the component is justified because it measurably helps on the realistic population and aged-wallet farming is cheap — not because age is proven worthless in general. A corpus with contemporaneous labels could change this.
- Negatives are *unflagged*, not verified clean (see above).
- Cohort features are cohort-composition-dependent by design — representative of a customer scanning one eligibility list.
- Corpus is 100% EVM. Solana has no labels, so `cluster_overlap` cannot fire there; such scans are flagged `unlabeled_chains` in the report.
- Earlier runs were partial (44 and 9 wallets dropped to rate limits) and said so in the signed payload. The run published here is complete: 2,000 of 2,000. A report that drops wallets always flags itself `partial` in-band.
- **The sybils and most labels share a source.** Both come from the LayerZero list. The 1,000 test wallets were removed from the labels, but their funders and exits were not, so `cluster_overlap` can be easier for them than for sybils from another campaign. This works in the scanner's favour, against the label noise described above, and we have not measured by how much. The same goes for the cohort checks: many of the 1,000 belong to one campaign.
- **`huma-fetch-corpus` downloads the LayerZero labels only** (about 21,000). The Hop labels come from `pnpm fetch-hop` in this repository. Accuracy with the LayerZero labels alone has not been measured.

**Reproduce.** The merged label list and the test wallets are not published, and the unflagged wallets depend on the blocks at the time, so you cannot repeat this exact run. You can repeat the method with your own label list in `data/sybil-corpus.csv`. From `scanner/`: `pnpm tsx tools/build-hard-eval-corpus.ts`, scan `eval-all.csv`, then `pnpm tsx tools/compute-eval-metrics.ts --report=<scan.json> --labels=<eval-all.csv> --threshold=60`.
