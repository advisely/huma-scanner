// Eval tooling tests — happy + non-happy paths for the GO_NO_GO measurement code.
// The metrics here feed the K1/K2 kill criteria, so correctness is load-bearing.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCorpus, rng, shuffle } from './build-eval-corpus.js';
import { loadLabels, rocAuc } from './compute-eval-metrics.js';

// ─── rocAuc (Mann-Whitney) ───

describe('rocAuc', () => {
  it('returns 1.0 when every sybil outranks every clean (perfect separation)', () => {
    // sybilScore higher = more sybil-like. All sybils above all cleans.
    const pairs = [
      { sybilScore: 90, isSybil: true },
      { sybilScore: 80, isSybil: true },
      { sybilScore: 20, isSybil: false },
      { sybilScore: 10, isSybil: false },
    ];
    expect(rocAuc(pairs)).toBe(1);
  });

  it('returns 0.0 when ranking is perfectly inverted', () => {
    const pairs = [
      { sybilScore: 10, isSybil: true },
      { sybilScore: 20, isSybil: true },
      { sybilScore: 80, isSybil: false },
      { sybilScore: 90, isSybil: false },
    ];
    expect(rocAuc(pairs)).toBe(0);
  });

  it('returns 0.5 for perfectly interleaved ranks', () => {
    // sybil, clean, clean, sybil by ascending score → each pair splits 1 win / 1 loss.
    const pairs = [
      { sybilScore: 10, isSybil: true },
      { sybilScore: 20, isSybil: false },
      { sybilScore: 30, isSybil: false },
      { sybilScore: 40, isSybil: true },
    ];
    expect(rocAuc(pairs)).toBeCloseTo(0.5);
  });

  it('returns 0.25 for alternating sybil-clean-sybil-clean (correct Mann-Whitney)', () => {
    // Asserts the implementation matches the textbook value — 1 of 4 sybil×clean
    // pairs has the sybil ranked higher. Guards against an off-by-factor bug.
    const pairs = [
      { sybilScore: 40, isSybil: true },
      { sybilScore: 41, isSybil: false },
      { sybilScore: 42, isSybil: true },
      { sybilScore: 43, isSybil: false },
    ];
    expect(rocAuc(pairs)).toBeCloseTo(0.25);
  });

  it('handles ties with average ranks (all-tied → 0.5)', () => {
    const pairs = [
      { sybilScore: 50, isSybil: true },
      { sybilScore: 50, isSybil: true },
      { sybilScore: 50, isSybil: false },
      { sybilScore: 50, isSybil: false },
    ];
    expect(rocAuc(pairs)).toBeCloseTo(0.5);
  });

  it('is order-independent (same multiset, different input order → same AUC)', () => {
    const a = [
      { sybilScore: 90, isSybil: true },
      { sybilScore: 10, isSybil: false },
      { sybilScore: 80, isSybil: true },
      { sybilScore: 20, isSybil: false },
    ];
    const b = [a[3]!, a[1]!, a[2]!, a[0]!];
    expect(rocAuc(a)).toBeCloseTo(rocAuc(b));
  });

  // non-happy paths
  it('returns NaN when there are no positives (cannot compute)', () => {
    expect(Number.isNaN(rocAuc([{ sybilScore: 10, isSybil: false }]))).toBe(true);
  });

  it('returns NaN when there are no negatives', () => {
    expect(Number.isNaN(rocAuc([{ sybilScore: 10, isSybil: true }]))).toBe(true);
  });

  it('returns NaN on empty input', () => {
    expect(Number.isNaN(rocAuc([]))).toBe(true);
  });
});

// ─── rng + shuffle (seeded determinism — the eval must be reproducible) ───

describe('rng / shuffle', () => {
  it('same seed → identical sequence (reproducibility is a hard requirement)', () => {
    const a = rng(0x48554d41);
    const b = rng(0x48554d41);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it('different seeds → different sequences', () => {
    const a = rng(1);
    const b = rng(2);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).not.toEqual(seqB);
  });

  it('outputs stay in [0, 1)', () => {
    const r = rng(42);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('shuffle is a permutation (no elements added, lost, or duplicated)', () => {
    const input = Array.from({ length: 100 }, (_, i) => i);
    const out = shuffle([...input], rng(7));
    expect(out).toHaveLength(100);
    expect([...out].sort((x, y) => x - y)).toEqual(input);
  });

  it('shuffle with the same seed is deterministic', () => {
    const input = Array.from({ length: 50 }, (_, i) => `0x${i}`);
    const a = shuffle([...input], rng(99));
    const b = shuffle([...input], rng(99));
    expect(a).toEqual(b);
  });

  it('shuffle of an empty array is empty (non-happy path)', () => {
    expect(shuffle([], rng(1))).toEqual([]);
  });

  it('shuffle of a single element is that element', () => {
    expect(shuffle(['only'], rng(1))).toEqual(['only']);
  });
});

// ─── loadCorpus (parses the labeled-sybil CSV) ───

function withTempCsv(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'huma-eval-'));
  const path = join(dir, 'corpus.csv');
  writeFileSync(path, content);
  return path;
}

describe('loadCorpus', () => {
  it('parses valid EVM rows', () => {
    const path = withTempCsv(
      'address,chain,source,confidence,notes\n' +
        '0xAB5801A7D398351B8BE11C439E05C5B3259AEC9B,evm,layerzero,0.85,"test"\n'
    );
    const rows = loadCorpus(path);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.address).toBe('0xab5801a7d398351b8be11c439e05c5b3259aec9b'); // lowercased
    expect(rows[0]!.confidence).toBe(0.85);
  });

  it('skips non-EVM rows (non-happy path)', () => {
    const path = withTempCsv(
      'address,chain,source,confidence,notes\n' +
        'E5eAnLzBVLBWthdTBV5jxD8Wmt5SEtdLYZViBfMHXfuR,solana,manual,0.9,"sol"\n'
    );
    expect(loadCorpus(path)).toHaveLength(0);
  });

  it('skips malformed addresses (non-happy path)', () => {
    const path = withTempCsv(
      'address,chain,source,confidence,notes\n' + 'notanaddress,evm,layerzero,0.85,"bad"\n'
    );
    expect(loadCorpus(path)).toHaveLength(0);
  });

  it('returns empty for header-only or empty files (non-happy path)', () => {
    expect(loadCorpus(withTempCsv('address,chain,source,confidence,notes\n'))).toHaveLength(0);
    expect(loadCorpus(withTempCsv(''))).toHaveLength(0);
  });

  it('ignores comment lines', () => {
    const path = withTempCsv(
      '# comment\naddress,chain,source,confidence,notes\n' +
        '# another\n0xab5801a7d398351b8be11c439e05c5b3259aec9b,evm,lz,0.85,"x"\n'
    );
    expect(loadCorpus(path)).toHaveLength(1);
  });
});

// ─── loadLabels ───

describe('loadLabels', () => {
  it('maps addresses to labels, lowercased', () => {
    const path = withTempCsv(
      'address,chain,label\n0xAB5801A7D398351B8BE11C439E05C5B3259AEC9B,evm,known_sybil\n'
    );
    const m = loadLabels(path);
    expect(m.get('0xab5801a7d398351b8be11c439e05c5b3259aec9b')).toBe('known_sybil');
  });

  it('returns empty map for empty input (non-happy path)', () => {
    expect(loadLabels(withTempCsv('')).size).toBe(0);
  });
});
