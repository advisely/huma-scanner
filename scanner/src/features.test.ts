// Tests for cohort-feature computation. Pure-function targets, easy to fixture.
// Covers: empty cohort, no-evidence baseline, shared-funder detection, sync-timing
// detection, common-exit detection, and corpus direct-hit penalty.

import { describe, expect, it } from 'vitest';
import type { Corpus } from './corpus.js';
import type { ExchangeIndex } from './exchanges.js';
import {
  type CommonExitTuning,
  DEFAULT_COMMON_EXIT_TUNING,
  type ProbedWallet,
  computeFeatures,
  hasNoHistory,
} from './features.js';
import { walletKey } from './providers.js';

function makeWallet(address: string, overrides: Partial<ProbedWallet['probe']> = {}): ProbedWallet {
  return {
    address,
    chain: 'evm',
    probe: {
      firstInboundFrom: null,
      firstActivityTs: null,
      recentOutboundTo: [],
      txCount: 0,
      chain: 'evm',
      resolvedAddress: address.toLowerCase(),
      addressType: 'eoa',
      ...overrides,
    },
  };
}

const NO_CORPUS: Corpus = {
  size: 0,
  sources: new Map(),
  chains: new Map([['evm', 1]]),
  has: () => false,
  get: () => undefined,
  sha256: '',
  isExample: false,
  feedbackOnly: false,
  feedbackCount: 0,
};

const key = (address: string) => `ethereum:${address.toLowerCase()}`;

describe('computeFeatures', () => {
  it('returns no penalties for a single isolated wallet', () => {
    const wallets = [makeWallet('0xaaa')];
    const result = computeFeatures(wallets, NO_CORPUS);
    const f = result.get(key('0xaaa'))!;

    expect(f.shared_funder_penalty).toBe(0);
    expect(f.sync_timing_penalty).toBe(0);
    expect(f.common_exit_penalty).toBe(0);
    expect(f.cluster_overlap_penalty).toBe(0);
    expect(f.evidence).toContain(
      'No cohort-level or corpus evidence of sybil patterns in this scan'
    );
  });

  it('flags shared-funder when multiple wallets share an inbound source', () => {
    const wallets = [
      makeWallet('0xa1', { firstInboundFrom: '0xfunder' }),
      makeWallet('0xa2', { firstInboundFrom: '0xfunder' }),
      makeWallet('0xa3', { firstInboundFrom: '0xfunder' }),
      makeWallet('0xb1', { firstInboundFrom: '0xdifferent' }), // unrelated wallet
    ];
    const result = computeFeatures(wallets, NO_CORPUS);

    // a1, a2, a3 share a funder → all penalized
    expect(result.get(key('0xa1'))!.shared_funder_penalty).toBeGreaterThan(0);
    expect(result.get(key('0xa1'))!.shared_funder_with).toEqual(
      expect.arrayContaining(['0xa2', '0xa3'])
    );

    // b1 has a different funder → no penalty
    expect(result.get(key('0xb1'))!.shared_funder_penalty).toBe(0);
    expect(result.get(key('0xb1'))!.shared_funder_with).toEqual([]);
  });

  it('flags sync-timing when wallets share a first-activity bucket (4h window)', () => {
    const BASE_TS = 1700000000; // arbitrary unix timestamp
    const wallets = [
      makeWallet('0xa1', { firstActivityTs: BASE_TS }),
      makeWallet('0xa2', { firstActivityTs: BASE_TS + 60 }), // +1 min, same bucket
      makeWallet('0xb1', { firstActivityTs: BASE_TS + 60 * 60 * 24 * 30 }), // +30 days, different bucket
    ];
    const result = computeFeatures(wallets, NO_CORPUS);

    expect(result.get(key('0xa1'))!.sync_timing_penalty).toBeGreaterThan(0);
    expect(result.get(key('0xa1'))!.sync_timing_with).toContain('0xa2');
    expect(result.get(key('0xb1'))!.sync_timing_penalty).toBe(0);
  });

  it('flags common-exit when multiple wallets send to the same recipient', () => {
    const wallets = [
      makeWallet('0xa1', { recentOutboundTo: ['0xexit', '0xother1'] }),
      makeWallet('0xa2', { recentOutboundTo: ['0xexit', '0xother2'] }),
      makeWallet('0xa3', { recentOutboundTo: ['0xexit'] }),
      makeWallet('0xb1', { recentOutboundTo: ['0xunrelated'] }),
    ];
    const result = computeFeatures(wallets, NO_CORPUS);

    expect(result.get(key('0xa1'))!.common_exit_penalty).toBeGreaterThan(0);
    expect(result.get(key('0xa1'))!.common_exit_with).toEqual(
      expect.arrayContaining(['0xa2', '0xa3'])
    );
    expect(result.get(key('0xb1'))!.common_exit_penalty).toBe(0);
  });

  it('fires cluster_overlap direct-hit when wallet is in the corpus (non-example)', () => {
    const corpus: Corpus = {
      size: 1,
      sources: new Map([['layerzero', 1]]),
      chains: new Map([['evm', 1]]),
      has: (addr) => addr === '0xab12',
      get: (addr) =>
        addr === '0xab12'
          ? {
              address: '0xab12',
              chain: 'evm',
              source: 'layerzero',
              confidence: 0.85,
              notes: 'test entry',
            }
          : undefined,
      sha256: '',
      isExample: false,
      feedbackOnly: false,
      feedbackCount: 0,
    };
    const wallets = [makeWallet('0xab12', { resolvedAddress: '0xab12' })];
    const result = computeFeatures(wallets, corpus);
    const f = result.get(key('0xab12'))!;

    expect(f.cluster_overlap_penalty).toBeGreaterThan(0);
    expect(f.cluster_overlap_hits).toHaveLength(1);
    expect(f.cluster_overlap_hits[0]!.kind).toBe('direct');
    expect(f.cluster_overlap_hits[0]!.source).toBe('layerzero');
    expect(f.evidence.some((e) => e.includes('Direct corpus hit'))).toBe(true);
  });

  it('does NOT fire cluster_overlap when the corpus is the example/placeholder', () => {
    const exampleCorpus: Corpus = {
      size: 5,
      sources: new Map([['example', 5]]),
      chains: new Map([['evm', 1]]),
      has: (addr) => addr === '0xab12',
      get: (addr) =>
        addr === '0xab12'
          ? {
              address: '0xab12',
              chain: 'evm',
              source: 'example',
              confidence: 0.5,
              notes: '',
            }
          : undefined,
      sha256: '',
      isExample: true, // ← the example placeholder is ignored to avoid noise
      feedbackOnly: false,
      feedbackCount: 0,
    };
    const wallets = [makeWallet('0xab12', { resolvedAddress: '0xab12' })];
    const result = computeFeatures(wallets, exampleCorpus);

    expect(result.get(key('0xab12'))!.cluster_overlap_penalty).toBe(0);
    expect(result.get(key('0xab12'))!.cluster_overlap_hits).toHaveLength(0);
  });

  it('fires cluster_overlap funder-hit when the funder address is in the corpus', () => {
    const corpus: Corpus = {
      size: 1,
      sources: new Map([['layerzero', 1]]),
      chains: new Map([['evm', 1]]),
      has: (addr) => addr === '0xfunder',
      get: (addr) =>
        addr === '0xfunder'
          ? { address: '0xfunder', chain: 'evm', source: 'layerzero', confidence: 0.85, notes: '' }
          : undefined,
      sha256: '',
      isExample: false,
      feedbackOnly: false,
      feedbackCount: 0,
    };
    const wallets = [makeWallet('0xclean', { firstInboundFrom: '0xfunder' })];
    const result = computeFeatures(wallets, corpus);
    const hits = result.get(key('0xclean'))!.cluster_overlap_hits;
    expect(hits.some((h) => h.kind === 'funder')).toBe(true);
    expect(result.get(key('0xclean'))!.cluster_overlap_penalty).toBeGreaterThan(0);
  });

  it('fires cluster_overlap exit-hit when an outbound recipient is in the corpus', () => {
    const corpus: Corpus = {
      size: 1,
      sources: new Map([['hop', 1]]),
      chains: new Map([['evm', 1]]),
      has: (addr) => addr === '0xexit',
      get: (addr) =>
        addr === '0xexit'
          ? { address: '0xexit', chain: 'evm', source: 'hop', confidence: 0.9, notes: '' }
          : undefined,
      sha256: '',
      isExample: false,
      feedbackOnly: false,
      feedbackCount: 0,
    };
    const wallets = [makeWallet('0xclean', { recentOutboundTo: ['0xexit', '0xunrelated'] })];
    const result = computeFeatures(wallets, corpus);
    const hits = result.get(key('0xclean'))!.cluster_overlap_hits;
    expect(hits.some((h) => h.kind === 'exit')).toBe(true);
  });

  it('stacks direct + funder + exit hits and caps cluster_overlap at 25', () => {
    const inCorpus = new Set(['0xab12', '0xfunder', '0xexit1', '0xexit2', '0xexit3']);
    const corpus: Corpus = {
      size: inCorpus.size,
      sources: new Map([['layerzero', inCorpus.size]]),
      chains: new Map([['evm', 1]]),
      has: (addr) => inCorpus.has(addr),
      get: (addr) =>
        inCorpus.has(addr)
          ? { address: addr, chain: 'evm', source: 'layerzero', confidence: 1.0, notes: '' }
          : undefined,
      sha256: '',
      isExample: false,
      feedbackOnly: false,
      feedbackCount: 0,
    };
    const wallets = [
      makeWallet('0xab12', {
        resolvedAddress: '0xab12',
        firstInboundFrom: '0xfunder',
        recentOutboundTo: ['0xexit1', '0xexit2', '0xexit3'],
      }),
    ];
    const result = computeFeatures(wallets, corpus);
    expect(result.get(key('0xab12'))!.cluster_overlap_penalty).toBeLessThanOrEqual(25);
    expect(result.get(key('0xab12'))!.cluster_overlap_hits.length).toBeGreaterThanOrEqual(3);
  });

  it('returns empty result map for empty cohort', () => {
    const result = computeFeatures([], NO_CORPUS);
    expect(result.size).toBe(0);
  });

  it('a singleton cohort cannot trigger ANY cohort signal', () => {
    const wallets = [
      makeWallet('0xalone', {
        firstInboundFrom: '0xfunder',
        firstActivityTs: 1700000000,
        recentOutboundTo: ['0xexit'],
      }),
    ];
    const f = computeFeatures(wallets, NO_CORPUS).get(key('0xalone'))!;
    expect(f.shared_funder_penalty).toBe(0);
    expect(f.sync_timing_penalty).toBe(0);
    expect(f.common_exit_penalty).toBe(0);
  });

  it('mixed-chain cohort: solana and EVM wallets do not cross-pollinate cohort signals (same funder/exit space is just bucketed by raw addr)', () => {
    // Both reference the same string "shared_origin" — verifies the bucketing is by raw
    // string and doesn't accidentally split by chain. Real-world EVM and Solana addresses
    // never collide as strings, so this is a defensive test of the lookup function.
    const wallets = [
      { ...makeWallet('0xa1', { firstInboundFrom: 'shared_origin' }), chain: 'evm' as const },
      { ...makeWallet('SolA', { firstInboundFrom: 'shared_origin' }), chain: 'solana' as const },
    ];
    const f = computeFeatures(wallets, NO_CORPUS);
    expect(f.get(key('0xa1'))!.shared_funder_with).toContain('SolA');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Ubiquitous-exit suppression.
//
// The 2026-08-31 hard-negative eval measured common_exit firing on 100% of
// airdrop-active CLEAN wallets vs 78% of known sybils — inverted, on the
// most-fired feature of the four, driving ROC-AUC to 0.40 (below chance).
// ~85% of the clean cohort shared the same handful of contract addresses
// (routers/tokens), which the 72-entry CEX allowlist could not suppress.
// A destination most of the cohort shares carries no clustering information.
// ─────────────────────────────────────────────────────────────────────────────

describe('computeFeatures — ubiquitous exit suppression', () => {
  const POPULAR = '0xrouter';
  const COLLECTOR = '0xcollector';

  /** n wallets, all sending to a popular contract. */
  function cohortAllSharing(n: number, exit: string): ProbedWallet[] {
    return Array.from({ length: n }, (_, i) => makeWallet(`0xw${i}`, { recentOutboundTo: [exit] }));
  }

  it('suppresses an exit shared by the whole cohort (the measured 100% case)', () => {
    const wallets = cohortAllSharing(40, POPULAR);
    const res = computeFeatures(wallets, NO_CORPUS);
    for (const w of wallets) {
      expect(res.get(walletKey(w))!.common_exit_penalty).toBe(0);
    }
  });

  it('still penalizes a genuinely rare shared exit in a large cohort', () => {
    // 38 wallets share a popular router; 2 also share a private collector —
    // the real sybil pattern, which must survive the suppression.
    const wallets = cohortAllSharing(38, POPULAR);
    wallets.push(makeWallet('0xs1', { recentOutboundTo: [POPULAR, COLLECTOR] }));
    wallets.push(makeWallet('0xs2', { recentOutboundTo: [POPULAR, COLLECTOR] }));
    const res = computeFeatures(wallets, NO_CORPUS);
    expect(res.get(key('0xs1'))!.common_exit_penalty).toBeGreaterThan(0);
    expect(res.get(key('0xs2'))!.common_exit_penalty).toBeGreaterThan(0);
    expect(res.get(key('0xs1'))!.common_exit_with).toContain('0xs2');
    // A wallet touching only the popular router stays clean.
    expect(res.get(key('0xw0'))!.common_exit_penalty).toBe(0);
  });

  it('does not suppress in a small cohort, where share is meaningless', () => {
    // Below the 20-wallet floor the fraction carries no information, so the
    // original behavior must be preserved.
    const wallets = cohortAllSharing(4, COLLECTOR);
    const res = computeFeatures(wallets, NO_CORPUS);
    expect(res.get(key('0xw0'))!.common_exit_penalty).toBeGreaterThan(0);
  });

  it('suppresses at exactly the 20% share threshold', () => {
    // 100 wallets: 20 share the exit (exactly 20%) → suppressed.
    const wallets = [
      ...Array.from({ length: 20 }, (_, i) =>
        makeWallet(`0xs${i}`, { recentOutboundTo: [POPULAR] })
      ),
      ...Array.from({ length: 80 }, (_, i) => makeWallet(`0xo${i}`)),
    ];
    const res = computeFeatures(wallets, NO_CORPUS);
    expect(res.get(key('0xs0'))!.common_exit_penalty).toBe(0);
  });

  it('keeps the penalty just below the threshold', () => {
    // 100 wallets: 19 share the exit (19% < 20%) → still suspicious.
    const wallets = [
      ...Array.from({ length: 19 }, (_, i) =>
        makeWallet(`0xs${i}`, { recentOutboundTo: [COLLECTOR] })
      ),
      ...Array.from({ length: 81 }, (_, i) => makeWallet(`0xo${i}`)),
    ];
    const res = computeFeatures(wallets, NO_CORPUS);
    expect(res.get(key('0xs0'))!.common_exit_penalty).toBeGreaterThan(0);
  });

  it('leaves the other three features untouched', () => {
    const wallets = cohortAllSharing(30, POPULAR).map((w, i) => ({
      ...w,
      probe: { ...w.probe, firstInboundFrom: '0xfunder', firstActivityTs: 1_700_000_000 + i },
    }));
    const res = computeFeatures(wallets, NO_CORPUS);
    const f = res.get(key('0xw0'))!;
    expect(f.common_exit_penalty).toBe(0);
    expect(f.shared_funder_penalty).toBeGreaterThan(0);
    expect(f.sync_timing_penalty).toBeGreaterThan(0);
  });
});

// ── CEX exit weighting ───────────────────────────────────────────────────────
// The comment on this branch always claimed "weighted at 25%", but it was coded
// as `cexCount * 1` against the non-CEX `log2(n+1)*4` curve. That is 25% only at
// n=1: at n=4 it was 43%, and at n>=10 the CEX branch alone saturated the
// 10-point cap — i.e. a retail user cashing out to several exchange deposit
// addresses shared with cohort peers took the maximum penalty the allowlist
// exists to spare them. These tests pin the ratio at every n so the two branches
// cannot drift apart again.
describe('common_exit — CEX exits are weighted at a quarter of a non-CEX exit', () => {
  const CEX = ['0xcex1', '0xcex2', '0xcex3', '0xcex4', '0xcex5', '0xcex6'];

  function exchangeIndex(addresses: string[]): ExchangeIndex {
    const set = new Set(addresses);
    return {
      size: set.size,
      exchanges: new Map([['Binance', set.size]]),
      has: (a) => set.has(a),
      get: (a) =>
        set.has(a)
          ? { address: a, chain: 'evm', exchange: 'Binance', walletType: 'deposit', notes: '' }
          : undefined,
    } as ExchangeIndex;
  }

  /** Two wallets sharing exactly `exits`, so every exit is a cohort overlap. */
  function penaltyFor(exits: string[], cexAddrs: string[]): number {
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: exits }),
      makeWallet('0xb', { recentOutboundTo: exits }),
    ];
    return computeFeatures(wallets, NO_CORPUS, exchangeIndex(cexAddrs)).get(key('0xa'))!
      .common_exit_penalty;
  }

  it.each([1, 2, 3, 4, 6])(
    'at n=%i the CEX penalty is a quarter of the same count of non-CEX exits',
    (n) => {
      const exits = CEX.slice(0, n);
      const cex = penaltyFor(exits, exits);
      const nonCex = penaltyFor(exits, []);
      expect(cex).toBe(Math.min(10, Math.round(Math.log2(n + 1) * 4 * 0.25)));
      expect(cex).toBeLessThan(nonCex);
    }
  );

  // The specific failure the old code produced.
  it('a wallet whose shared exits are ALL known CEX addresses never hits the cap', () => {
    expect(penaltyFor(CEX, CEX)).toBeLessThan(10);
  });

  it('six CEX exits score below one non-CEX exit', () => {
    expect(penaltyFor(CEX, CEX)).toBeLessThanOrEqual(penaltyFor(['0xcollector'], []));
  });

  it('mixes CEX and non-CEX additively, not by replacement', () => {
    const mixedWallets = [
      makeWallet('0xa', { recentOutboundTo: ['0xcex1', '0xcollector'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xcex1', '0xcollector'] }),
    ];
    const mixed = computeFeatures(mixedWallets, NO_CORPUS, exchangeIndex(['0xcex1'])).get(
      key('0xa')
    )!;
    expect(mixed.common_exit_penalty).toBe(Math.round(Math.log2(2) * 4 + Math.log2(2) * 4 * 0.25));
    expect(mixed.evidence.join(' ')).toContain('weighted at 25%');
  });

  it('still caps the combined penalty at 10', () => {
    const many = Array.from({ length: 20 }, (_, i) => `0xexit${i}`);
    expect(penaltyFor(many, [])).toBe(10);
  });

  it('a CEX exit shared with nobody scores zero', () => {
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: ['0xcex1'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xsomethingelse'] }),
    ];
    const f = computeFeatures(wallets, NO_CORPUS, exchangeIndex(['0xcex1'])).get(key('0xa'))!;
    expect(f.common_exit_penalty).toBe(0);
  });

  it('with no exchange index supplied every shared exit is treated as non-CEX', () => {
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: ['0xcex1'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xcex1'] }),
    ];
    expect(computeFeatures(wallets, NO_CORPUS).get(key('0xa'))!.common_exit_penalty).toBe(4);
  });
});

// ── common_exit tuning ───────────────────────────────────────────────────────
// These knobs exist so tools/sweep-common-exit.ts can measure candidates against
// the shipped code path. The contract that matters most is the first test: the
// defaults must reproduce the pre-parameterisation behavior exactly, or every
// number ever published against this feature silently changes meaning.
describe('common_exit tuning', () => {
  /** `n` wallets all sending to `exit`, plus `extra` distinct-exit wallets as filler. */
  function cohort(n: number, exit: string, filler = 0): ProbedWallet[] {
    return [
      ...Array.from({ length: n }, (_, i) => makeWallet(`0xs${i}`, { recentOutboundTo: [exit] })),
      ...Array.from({ length: filler }, (_, i) =>
        makeWallet(`0xf${i}`, { recentOutboundTo: [`0xsolo${i}`] })
      ),
    ];
  }

  const penaltyOf = (ws: ProbedWallet[], addr: string, t?: Partial<CommonExitTuning>) =>
    computeFeatures(
      ws,
      NO_CORPUS,
      undefined,
      t ? { ...DEFAULT_COMMON_EXIT_TUNING, ...t } : undefined
    ).get(key(addr))!;

  it('DEFAULT_COMMON_EXIT_TUNING documents the shipped values', () => {
    expect(DEFAULT_COMMON_EXIT_TUNING).toEqual({
      ubiquitousShare: 0.2,
      ubiquitousMinCohort: 20,
      minPeers: 1,
      minSharedExits: 1,
      idf: false,
      cexWeight: 0.25,
    });
  });

  it('passing the defaults explicitly is identical to passing nothing', () => {
    const ws = cohort(5, '0xcollector', 30);
    const implicit = computeFeatures(ws, NO_CORPUS);
    const explicit = computeFeatures(ws, NO_CORPUS, undefined, DEFAULT_COMMON_EXIT_TUNING);
    for (const [addr, f] of implicit) expect(explicit.get(addr)).toEqual(f);
  });

  describe('ubiquitousShare (binary cliff)', () => {
    it('suppresses a destination at or above the share', () => {
      // 10 of 40 = 25% >= 20% → suppressed
      expect(penaltyOf(cohort(10, '0xrouter', 30), '0xs0').common_exit_penalty).toBe(0);
    });

    it('keeps a destination just below the share', () => {
      // 7 of 40 = 17.5% < 20% → full weight
      expect(penaltyOf(cohort(7, '0xrouter', 33), '0xs0').common_exit_penalty).toBeGreaterThan(0);
    });

    it('reports the suppression in evidence rather than staying silent', () => {
      expect(penaltyOf(cohort(10, '0xrouter', 30), '0xs0').evidence.join(' ')).toContain(
        'ignored — reached by too much of the cohort'
      );
    });

    it('does not suppress below ubiquitousMinCohort, where a share is meaningless', () => {
      // 5 of 5 = 100%, but the cohort is under the minimum → no suppression
      expect(penaltyOf(cohort(5, '0xrouter'), '0xs0').common_exit_penalty).toBeGreaterThan(0);
    });

    it('ubiquitousShare = 1 disables the cliff entirely', () => {
      const f = penaltyOf(cohort(10, '0xrouter', 30), '0xs0', { ubiquitousShare: 1 });
      expect(f.common_exit_penalty).toBeGreaterThan(0);
    });
  });

  describe('idf (continuous weighting)', () => {
    it('a rare destination outscores a common one, with no cliff between them', () => {
      const rare = penaltyOf(cohort(2, '0xrare', 98), '0xs0', { idf: true }).common_exit_penalty;
      const common = penaltyOf(cohort(40, '0xbusy', 60), '0xs0', { idf: true }).common_exit_penalty;
      expect(rare).toBeGreaterThan(common);
    });

    it('still assigns a destination above the cliff some weight, unlike the cliff', () => {
      const ws = cohort(30, '0xbusy', 70); // 30% of 100 → suppressed by the cliff
      expect(penaltyOf(ws, '0xs0').common_exit_penalty).toBe(0);
      expect(penaltyOf(ws, '0xs0', { idf: true }).common_exit_penalty).toBeGreaterThan(0);
    });

    it('a destination the whole cohort reaches scores zero', () => {
      expect(penaltyOf(cohort(100, '0xeveryone'), '0xs0', { idf: true }).common_exit_penalty).toBe(
        0
      );
    });

    it('ignores ubiquitousShare when enabled', () => {
      const ws = cohort(30, '0xbusy', 70);
      const a = penaltyOf(ws, '0xs0', { idf: true, ubiquitousShare: 0.01 }).common_exit_penalty;
      const b = penaltyOf(ws, '0xs0', { idf: true, ubiquitousShare: 0.99 }).common_exit_penalty;
      expect(a).toBe(b);
    });
  });

  describe('minPeers', () => {
    it('minPeers = 2 drops a destination shared with only one other wallet', () => {
      const ws = cohort(2, '0xpair', 40);
      expect(penaltyOf(ws, '0xs0').common_exit_penalty).toBeGreaterThan(0);
      expect(penaltyOf(ws, '0xs0', { minPeers: 2 }).common_exit_penalty).toBe(0);
    });

    it('minPeers = 2 keeps a destination shared with two others', () => {
      expect(
        penaltyOf(cohort(3, '0xtrio', 40), '0xs0', { minPeers: 2 }).common_exit_penalty
      ).toBeGreaterThan(0);
    });
  });

  describe('minSharedExits', () => {
    it('minSharedExits = 2 drops a wallet sharing exactly one destination', () => {
      const ws = cohort(3, '0xone', 40);
      expect(penaltyOf(ws, '0xs0').common_exit_penalty).toBeGreaterThan(0);
      expect(penaltyOf(ws, '0xs0', { minSharedExits: 2 }).common_exit_penalty).toBe(0);
    });

    it('minSharedExits = 2 keeps a wallet sharing two destinations', () => {
      const ws = [
        makeWallet('0xa', { recentOutboundTo: ['0xe1', '0xe2'] }),
        makeWallet('0xb', { recentOutboundTo: ['0xe1', '0xe2'] }),
        ...Array.from({ length: 40 }, (_, i) =>
          makeWallet(`0xf${i}`, { recentOutboundTo: [`0xsolo${i}`] })
        ),
      ];
      expect(penaltyOf(ws, '0xa', { minSharedExits: 2 }).common_exit_penalty).toBeGreaterThan(0);
    });
  });

  describe('edge cases', () => {
    it('a duplicated recipient counts once, not twice', () => {
      const ws = [
        makeWallet('0xa', { recentOutboundTo: ['0xe', '0xe', '0xe'] }),
        makeWallet('0xb', { recentOutboundTo: ['0xe'] }),
      ];
      const dup = computeFeatures(ws, NO_CORPUS).get(key('0xa'))!;
      const clean = computeFeatures(
        [
          makeWallet('0xa', { recentOutboundTo: ['0xe'] }),
          makeWallet('0xb', { recentOutboundTo: ['0xe'] }),
        ],
        NO_CORPUS
      ).get(key('0xa'))!;
      expect(dup.common_exit_penalty).toBe(clean.common_exit_penalty);
    });

    it('a wallet sending only to itself gets no peers and no penalty', () => {
      const ws = [
        makeWallet('0xa', { recentOutboundTo: ['0xa'] }),
        makeWallet('0xb', { recentOutboundTo: ['0xother'] }),
      ];
      expect(computeFeatures(ws, NO_CORPUS).get(key('0xa'))!.common_exit_penalty).toBe(0);
    });

    it('an empty exit list never fires', () => {
      const ws = [makeWallet('0xa'), makeWallet('0xb', { recentOutboundTo: ['0xe'] })];
      expect(computeFeatures(ws, NO_CORPUS).get(key('0xa'))!.common_exit_penalty).toBe(0);
    });

    it('peers never include the wallet itself', () => {
      const f = penaltyOf(cohort(4, '0xshared', 40), '0xs0');
      expect(f.common_exit_with).not.toContain('0xs0');
      expect(f.common_exit_with).toHaveLength(3);
    });

    it('the peer list stays capped at 10 even in a large group', () => {
      expect(penaltyOf(cohort(15, '0xshared', 100), '0xs0').common_exit_with).toHaveLength(10);
    });
  });
});

// Boundary + reachability cases surfaced by mutation testing. Stryker kept
// `cohortSize < min` -> `<=` and `span <= 0` -> `false` alive: the first was an
// untested boundary, the second was unreachable at the shipped tuning. Both are
// on the path that decides whether a wallet is penalised, so a
// surviving mutant here counts as a missing test.
describe('common_exit — boundaries found by mutation testing', () => {
  function cohortOfExactly(n: number, exit: string): ProbedWallet[] {
    return Array.from({ length: n }, (_, i) => makeWallet(`0xs${i}`, { recentOutboundTo: [exit] }));
  }

  it('a cohort of exactly ubiquitousMinCohort DOES get suppression (< not <=)', () => {
    // 20 of 20 = 100% >= 20%. At cohortSize === 20 the guard must fall through
    // to the cliff; `<=` would skip suppression and score the whole cohort.
    const f = computeFeatures(cohortOfExactly(20, '0xrouter'), NO_CORPUS);
    expect(f.get(key('0xs0'))!.common_exit_penalty).toBe(0);
  });

  it('a cohort one below the minimum does NOT get suppression', () => {
    const f = computeFeatures(cohortOfExactly(19, '0xrouter'), NO_CORPUS);
    expect(f.get(key('0xs0'))!.common_exit_penalty).toBeGreaterThan(0);
  });

  it('idf on a 2-wallet cohort with suppression forced on returns full weight, not NaN', () => {
    // span = log2(2/2) = 0. Without the `span <= 0` guard this divides by zero
    // and the penalty becomes NaN, which would propagate into a signed report.
    const f = computeFeatures(cohortOfExactly(2, '0xexit'), NO_CORPUS, undefined, {
      ...DEFAULT_COMMON_EXIT_TUNING,
      idf: true,
      ubiquitousMinCohort: 0,
    });
    const p = f.get(key('0xs0'))!.common_exit_penalty;
    expect(Number.isNaN(p)).toBe(false);
    expect(p).toBe(4);
  });

  it('idf on a 1-wallet cohort with suppression forced on does not produce NaN', () => {
    const f = computeFeatures(cohortOfExactly(1, '0xexit'), NO_CORPUS, undefined, {
      ...DEFAULT_COMMON_EXIT_TUNING,
      idf: true,
      ubiquitousMinCohort: 0,
    });
    expect(Number.isNaN(f.get(key('0xs0'))!.common_exit_penalty)).toBe(false);
  });
});

// Evidence text is operator-facing and ships inside the signed report, so it is
// part of the contract, not decoration. Mutation testing kept the two
// `if (count > 0)` guards around these ev.push calls alive because nothing
// asserted which lines appear — a mutant could have emitted "Shares 0 non-CEX
// exit recipient(s)" on every clean wallet and no test would have noticed.
describe('common_exit — evidence lines', () => {
  const exchangeIndex = (addrs: string[]) => {
    const set = new Set(addrs);
    return {
      size: set.size,
      exchanges: new Map([['Binance', set.size]]),
      has: (a: string) => set.has(a),
      get: (a: string) =>
        set.has(a)
          ? { address: a, chain: 'evm', exchange: 'Binance', walletType: 'deposit', notes: '' }
          : undefined,
    } as ExchangeIndex;
  };

  it('emits the non-CEX line only when a non-CEX exit is shared', () => {
    const shared = [
      makeWallet('0xa', { recentOutboundTo: ['0xcollector'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xcollector'] }),
    ];
    expect(computeFeatures(shared, NO_CORPUS).get(key('0xa'))!.evidence.join(' ')).toContain(
      'Shares 1 non-CEX exit recipient(s) with 1 other wallet(s)'
    );
  });

  it('does NOT emit the non-CEX line when only a CEX exit is shared', () => {
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: ['0xcex1'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xcex1'] }),
    ];
    const ev = computeFeatures(wallets, NO_CORPUS, exchangeIndex(['0xcex1'])).get(
      key('0xa')
    )!.evidence;
    expect(ev.join(' ')).not.toContain('non-CEX exit recipient');
    expect(ev.join(' ')).toContain('Shares 1 CEX exit recipient(s) (Binance)');
  });

  it('does NOT emit the CEX line when only a non-CEX exit is shared', () => {
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: ['0xcollector'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xcollector'] }),
    ];
    const ev = computeFeatures(wallets, NO_CORPUS, exchangeIndex(['0xcex1'])).get(
      key('0xa')
    )!.evidence;
    expect(ev.join(' ')).not.toContain('CEX exit recipient(s) (');
  });

  it('emits neither line, and the no-evidence fallback, when nothing is shared', () => {
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: ['0xsolo1'] }),
      makeWallet('0xb', { recentOutboundTo: ['0xsolo2'] }),
    ];
    const ev = computeFeatures(wallets, NO_CORPUS).get(key('0xa'))!.evidence;
    expect(ev.join(' ')).not.toContain('exit recipient(s)');
    expect(ev).toEqual(['No cohort-level or corpus evidence of sybil patterns in this scan']);
  });

  it('emits both lines when a wallet shares one of each', () => {
    const exits = ['0xcex1', '0xcollector'];
    const wallets = [
      makeWallet('0xa', { recentOutboundTo: exits }),
      makeWallet('0xb', { recentOutboundTo: exits }),
    ];
    const ev = computeFeatures(wallets, NO_CORPUS, exchangeIndex(['0xcex1']))
      .get(key('0xa'))!
      .evidence.join(' ');
    expect(ev).toContain('Shares 1 non-CEX exit recipient(s)');
    expect(ev).toContain('Shares 1 CEX exit recipient(s)');
  });
});

describe('one address on two networks', () => {
  const on = (network: 'base' | 'ethereum', address: string): ProbedWallet => ({
    address,
    chain: 'evm',
    network,
    probe: {
      firstInboundFrom: '0xfunder',
      firstActivityTs: 1_700_000_000,
      recentOutboundTo: ['0xexit'],
      txCount: 1,
      chain: 'evm',
      resolvedAddress: address,
      addressType: 'eoa',
    },
  });

  it('is never its own peer', () => {
    const f = computeFeatures([on('base', '0xa'), on('ethereum', '0xa')]);
    expect([...f.keys()]).toEqual(['base:0xa', 'ethereum:0xa']);
    for (const w of f.values()) {
      expect(w).toMatchObject({
        shared_funder_penalty: 0,
        sync_timing_penalty: 0,
        common_exit_penalty: 0,
        shared_funder_with: [],
      });
    }
  });

  it('is recognised when one row gives a name and the other the address', () => {
    const named = { ...on('base', '0xa'), address: 'name.eth' };
    const f = computeFeatures([named, on('ethereum', '0xa')]);
    for (const w of f.values()) expect(w.shared_funder_with).toEqual([]);
  });

  it('counts as one peer for the others', () => {
    const f = computeFeatures([on('base', '0xa'), on('ethereum', '0xa'), on('base', '0xb')]);
    const b = f.get('base:0xb')!;
    expect(b.shared_funder_with).toEqual(['0xa']);
    expect(b.sync_timing_with).toEqual(['0xa']);
    expect(b.common_exit_with).toEqual(['0xa']);
    expect(b.shared_funder_penalty).toBe(5); // log2(1 peer + 1) * 5
  });
});

it('stays fast when most of a large list shares its exits', () => {
  const exits = Array.from({ length: 20 }, (_, i) => `0xe${i}`);
  const wallets = Array.from({ length: 4000 }, (_, i) =>
    makeWallet(`0x${i}`, { recentOutboundTo: exits, firstInboundFrom: null, firstActivityTs: null })
  );
  const start = performance.now();
  computeFeatures(wallets);
  // About 0.1 s. Building a list of peers for every wallet and exit took over 20 s.
  expect(performance.now() - start).toBeLessThan(2000);
});

describe('wallets without activity', () => {
  const empty = { txCount: 0, firstActivityTs: null, recentOutboundTo: [] };

  it('get an evidence line that names the network, and no penalty', () => {
    const w = { ...makeWallet('0xa', empty), network: 'base' as const };
    const f = computeFeatures([w, makeWallet('0xb')]).get('base:0xa')!;
    expect(f.evidence.join()).toMatch(/No activity on base.*chain/);
    expect(f).toMatchObject({ shared_funder_penalty: 0, sync_timing_penalty: 0 });
  });

  it.each([
    ['sent something', { txCount: 1, firstActivityTs: null }],
    ['received something', { txCount: 0, firstActivityTs: 1_700_000_000 }],
  ])('a wallet that only %s has a history', (_name, probe) => {
    const w = makeWallet('0xa', probe);
    expect(hasNoHistory(w)).toBe(false);
    expect(computeFeatures([w]).get(key('0xa'))!.evidence.join()).not.toContain('No activity');
  });

  it('a contract is not counted', () => {
    expect(hasNoHistory(makeWallet('0xa', empty))).toBe(true);
    expect(hasNoHistory(makeWallet('0xa', { ...empty, addressType: 'contract' }))).toBe(false);
  });
});
