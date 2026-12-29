import { describe, expect, it } from 'vitest';
import { bandOf, bandRanges, groupByBand, reportWarnings } from './bands.js';
import { DEFAULT_THRESHOLDS, type ScoredWallet, type SignedReport } from './score-and-sign.js';

const wallet = (over: Partial<ScoredWallet>): ScoredWallet =>
  ({
    address: '0xa',
    address_type: 'eoa',
    recommended_action: 'accept',
    score: 100,
    ...over,
  }) as ScoredWallet;
const report = (over: Partial<SignedReport>): SignedReport =>
  ({ cohort_size: 3, wallets: [], ...over }) as SignedReport;

describe('bandOf', () => {
  it.each([
    ['exclude', 'high'],
    ['review', 'review'],
    ['accept', 'clean'],
  ] as const)('puts action %s in band %s, whatever the score is', (recommended_action, band) => {
    for (const score of [0, 59, 60, 100]) {
      expect(bandOf(wallet({ recommended_action, score }))).toBe(band);
    }
  });

  it('puts a contract in its own band, not in high risk', () => {
    expect(bandOf(wallet({ address_type: 'contract', recommended_action: 'exclude' }))).toBe(
      'contract'
    );
  });
});

describe('groupByBand', () => {
  it('puts every wallet in exactly one band and keeps the order', () => {
    const wallets = [
      wallet({ address: '1', recommended_action: 'review' }),
      wallet({ address: '2', address_type: 'contract', recommended_action: 'exclude' }),
      wallet({ address: '3', recommended_action: 'review' }),
      wallet({ address: '4', recommended_action: 'exclude' }),
    ];
    const g = groupByBand(wallets);
    expect(g.review.map((w) => w.address)).toEqual(['1', '3']);
    expect(g.contract.map((w) => w.address)).toEqual(['2']);
    expect(g.high.map((w) => w.address)).toEqual(['4']);
    expect(g.clean).toEqual([]);
  });
});

describe('bandRanges', () => {
  it('prints the default bands', () => {
    expect(bandRanges(DEFAULT_THRESHOLDS)).toEqual({
      high: 'score below 60',
      review: 'score 60 to below 80',
      clean: 'score 80 or more',
    });
  });

  it('says so when equal cuts leave no review band', () => {
    expect(bandRanges({ high: 50, clean: 50 }).review).toBe('not used');
  });

  it('prints no number for a report that does not state its thresholds', () => {
    expect(Object.values(bandRanges(undefined)).join()).not.toMatch(/\d/);
  });
});

describe('reportWarnings', () => {
  it('is empty for a complete scan', () => {
    expect(reportWarnings(report({}))).toEqual([]);
  });

  it('gives the counts of a partial scan', () => {
    const [text] = reportWarnings(report({ partial: true, dropped_wallets: 2, input_size: 5 }));
    expect(text).toContain('2 of 5 wallets');
  });

  it('names the chains without labeled data', () => {
    const [text] = reportWarnings(report({ unlabeled_chains: ['solana'] }));
    expect(text).toContain('solana');
    expect(text).toContain('3 of 4');
  });

  it('says how many wallets have no activity', () => {
    const [text] = reportWarnings(report({ no_history_wallets: 3 }));
    expect(text).toMatch(/^3 wallets have no activity.* we could see/);
    // One of them can still be in the labels, and then it does not score clean.
    expect(text).toContain('Unless they are in the sybil labels');
    expect(text).toContain('chain');
  });

  it('says when the only labels are the ones of the operator', () => {
    const corpus = { sha256: 'a', entries: 1, placeholder: false };
    expect(reportWarnings(report({ corpus }))).toEqual([]);
    const [text] = reportWarnings(report({ corpus: { ...corpus, feedback_only: true } }));
    expect(text).toMatch(/recorded with `huma feedback`.*public/);
  });

  it('says that placeholder labels are not real ones', () => {
    const corpus = { sha256: 'ab', entries: 2, placeholder: true };
    expect(reportWarnings(report({ corpus }))[0]).toContain('placeholder');
    expect(reportWarnings(report({ corpus: { ...corpus, placeholder: false } }))).toEqual([]);
  });

  it('warns above the size of the eval, with the share of wallets that share a time window', () => {
    const list = (n: number) => {
      const wallets = Array.from({ length: n }, (_, i) => wallet({ address: `${i}` }));
      for (const [i, w] of wallets.entries()) {
        w.features = { sync_timing_with: i < n / 4 ? ['x'] : [] } as unknown as typeof w.features;
      }
      return report({ wallets, cohort_size: n });
    };
    expect(reportWarnings(list(2000))).toEqual([]);
    const [text] = reportWarnings(list(2004));
    expect(text).toContain('2,004 wallets');
    expect(text).toContain('2,000');
    expect(text).toContain('25%');
  });
});
