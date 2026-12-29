// What every output must say in the same words: which band a wallet is in, where
// the cut-offs are, and what limits this scan had.
//
// The band comes from the SIGNED recommended_action. No renderer compares a score
// with a number of its own: that is how reports came to list wallets as clean
// while the signed file said "review".

import type { ScoreThresholds, ScoredWallet, SignedReport } from './score-and-sign.js';

export type Band = 'contract' | 'high' | 'review' | 'clean';

const BAND_OF_ACTION = { exclude: 'high', review: 'review', accept: 'clean' } as const;

export function bandOf(w: ScoredWallet): Band {
  // Contracts carry the action "exclude" too, and are listed apart from it.
  return w.address_type === 'contract' ? 'contract' : BAND_OF_ACTION[w.recommended_action];
}

export function groupByBand(wallets: ScoredWallet[]): Record<Band, ScoredWallet[]> {
  const groups: Record<Band, ScoredWallet[]> = { contract: [], high: [], review: [], clean: [] };
  for (const w of wallets) groups[bandOf(w)].push(w);
  return groups;
}

/** The scores each band covers, in words. Reports from 0.7.0 and older state no cut-offs. */
export function bandRanges(
  thresholds: ScoreThresholds | undefined
): Record<Exclude<Band, 'contract'>, string> {
  if (!thresholds) {
    const unknown = 'cut-off not stated';
    return { high: unknown, review: unknown, clean: unknown };
  }
  const { high, clean } = thresholds;
  return {
    high: `score below ${high}`,
    review: high === clean ? 'not used' : `score ${high} to below ${clean}`,
    clean: `score ${clean} or more`,
  };
}

/** Wallets in the eval behind the published error rates (README.md). */
const EVAL_WALLETS = 2000;

/** Limits of this scan that the reader must see before the numbers. */
export function reportWarnings(r: SignedReport): string[] {
  const out: string[] = [];
  if (r.partial) {
    out.push(
      `Partial scan: ${r.dropped_wallets} of ${r.input_size} wallets could not be read and are not in this report. Links to those wallets are missing too.`
    );
  }
  if (r.unlabeled_chains?.length) {
    out.push(
      `No labeled sybil data for: ${r.unlabeled_chains.join(', ')}. Wallets there are scored on 3 of 4 features and look cleaner than they may be.`
    );
  }
  if (r.corpus?.placeholder) {
    out.push(
      'Only placeholder sybil labels were loaded, so no wallet was compared with known sybils.'
    );
  }
  if (r.corpus?.feedback_only) {
    out.push(
      'The only sybil labels were the ones recorded with `huma feedback`. The public list was not loaded, so known sybils from it are not recognized. `huma-fetch-corpus` gets it.'
    );
  }
  if (r.no_history_wallets) {
    const n = r.no_history_wallets;
    out.push(
      `${n.toLocaleString('en-US')} ${n === 1 ? 'wallet has' : 'wallets have'} no activity that we could see on the network given in the list. Unless ${n === 1 ? 'it is' : 'they are'} in the sybil labels, ${n === 1 ? 'it scores' : 'they score'} clean because there is too little to compare. Check the chain column if that is unexpected.`
    );
  }
  if (r.cohort_size > EVAL_WALLETS) {
    const synced = r.wallets.filter((w) => w.features.sync_timing_with.length > 0).length;
    out.push(
      `This list has ${r.cohort_size.toLocaleString('en-US')} wallets. The published error rates were measured on ${EVAL_WALLETS.toLocaleString('en-US')} and may not hold here: in a larger list more wallets start in the same 4 hours by chance. That signal fired for ${Math.round((100 * synced) / r.cohort_size)}% of these wallets.`
    );
  }
  return out;
}

/** The labels a report was scored with, or null when it does not say. */
export function corpusLine(r: SignedReport): { entries: string; hash: string } | null {
  if (!r.corpus) return null;
  return {
    entries: `${r.corpus.entries.toLocaleString('en-US')} entries`,
    hash: String(r.corpus.sha256).slice(0, 12),
  };
}

export const HOW_TO_VERIFY =
  'The JSON file of this scan is Ed25519-signed. This page is not, so take decisions from the JSON. Check it with `huma verify <report>.json --public-key=<key>`. Get the public key from the sender through a separate channel: a key that arrives with the report proves nothing about who signed it.';

export const CAVEATS = [
  'Four cohort features are used: shared funder, sync timing, common exit, and overlap with the labeled-sybil corpus.',
  'Scores are cohort-relative. A wallet that scores clean in this scan may be flagged in a larger list, where its peers become visible.',
  'Recent activity is sampled, not exhaustive: free RPC tiers limit how deep each wallet is read.',
];
