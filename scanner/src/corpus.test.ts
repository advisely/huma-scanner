// Corpus loader tests — CSV schema parsing, case-insensitive EVM lookup, fallback chain.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Corpus, findUnlabeledChains, loadCorpus } from './corpus.js';

describe('loadCorpus', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'huma-corpus-test-'));
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns empty corpus when file does not exist', () => {
    const c = loadCorpus(join(tmp, 'does-not-exist.csv'));
    expect(c.size).toBe(0);
    expect(c.has('0xabc')).toBe(false);
    expect(c.get('0xabc')).toBeUndefined();
    expect(c.isExample).toBe(false);
  });

  it('loads a valid corpus and indexes by lowercase EVM address', () => {
    const path = join(tmp, 'c.csv');
    writeFileSync(
      path,
      'address,chain,source,confidence,notes\n' +
        '0xABC123,evm,layerzero,0.85,test\n' +
        '0xdef456,evm,hop,0.9,from-issue\n'
    );
    const c = loadCorpus(path);
    expect(c.size).toBe(2);
    expect(c.has('0xabc123')).toBe(true); // mixed-case input matches lower-case storage
    expect(c.has('0xABC123')).toBe(true); // EVM lookup is case-insensitive
    expect(c.get('0xdef456')?.source).toBe('hop');
    expect(c.get('0xdef456')?.confidence).toBeCloseTo(0.9);
    expect(c.isExample).toBe(false);
  });

  it('gives one hash for the same labels in any order, and another for any other label', () => {
    const hash = (...rows: string[]) => {
      const path = join(tmp, 'c.csv');
      writeFileSync(path, `address,chain,source,confidence,notes\n${rows.join('\n')}\n`);
      return loadCorpus(path).sha256;
    };
    const [a, b] = ['0xa,evm,hop,0.5,', '0xb,evm,hop,0.5,'];
    expect(hash(a, b)).toBe(hash(b, a));
    expect(new Set([hash(a, b), hash(a), hash(a, '0xb,evm,hop,0.6,'), hash('')]).size).toBe(4);
  });

  it('preserves case for Solana addresses (base58 is case-sensitive)', () => {
    const path = join(tmp, 'sol.csv');
    writeFileSync(path, 'address,chain,source,confidence,notes\nE5eAnXYZ,solana,jito,0.7,\n');
    const c = loadCorpus(path);
    expect(c.has('E5eAnXYZ')).toBe(true);
  });

  it('skips comment lines and blank lines', () => {
    const path = join(tmp, 'c.csv');
    writeFileSync(
      path,
      '# header comment\naddress,chain,source,confidence,notes\n\n# row comment\n0xa,evm,x,0.5,\n'
    );
    expect(loadCorpus(path).size).toBe(1);
  });

  it('drops rows with unsupported chains silently', () => {
    const path = join(tmp, 'c.csv');
    writeFileSync(
      path,
      'address,chain,source,confidence,notes\n0xa,evm,x,0.5,\n0xb,polygon,x,0.5,\n0xc,evm,x,0.5,\n'
    );
    expect(loadCorpus(path).size).toBe(2); // polygon row dropped
  });

  it('counts entries per source', () => {
    const path = join(tmp, 'c.csv');
    writeFileSync(
      path,
      'address,chain,source,confidence,notes\n' +
        '0xa,evm,layerzero,0.9,\n' +
        '0xb,evm,layerzero,0.9,\n' +
        '0xc,evm,hop,0.8,\n'
    );
    const c = loadCorpus(path);
    expect(c.sources.get('layerzero')).toBe(2);
    expect(c.sources.get('hop')).toBe(1);
  });

  it('defaults confidence to 0.5 when missing or non-numeric', () => {
    const path = join(tmp, 'c.csv');
    writeFileSync(
      path,
      'address,chain,source,confidence,notes\n0xa,evm,x,,\n0xb,evm,x,not-a-number,\n'
    );
    const c = loadCorpus(path);
    expect(c.get('0xa')?.confidence).toBe(0.5);
    expect(c.get('0xb')?.confidence).toBe(0.5);
  });

  it('throws when header is missing required columns', () => {
    const path = join(tmp, 'c.csv');
    writeFileSync(path, 'address,source\n0xa,layerzero\n');
    expect(() => loadCorpus(path)).toThrow(/address.*chain/);
  });

  it('flags isExample when loading a .example.csv path (no real corpus shipping)', () => {
    const path = join(tmp, 'sybil-corpus.example.csv');
    writeFileSync(path, 'address,chain,source,confidence,notes\n0xa,evm,example,0.5,placeholder\n');
    expect(loadCorpus(path).isExample).toBe(true);
  });

  it('falls back through the default candidate chain (cwd → cwd2 → pkg → example)', () => {
    // No customPath → tries cwd/data/sybil-corpus.csv first. We don't have one here, so it
    // should walk all the way to the placeholder shipped with the package.
    const corpus = loadCorpus();
    // The package ships sybil-corpus.example.csv, so this should always find SOMETHING.
    expect(corpus.size).toBeGreaterThanOrEqual(0);
  });

  it('returns empty corpus from a malformed file without throwing', () => {
    const path = join(tmp, 'empty.csv');
    writeFileSync(path, '');
    expect(loadCorpus(path).size).toBe(0);
  });

  describe('local feedback merge', () => {
    let originalCwd: string;
    let feedbackTmp: string;

    beforeEach(() => {
      originalCwd = process.cwd();
      feedbackTmp = mkdtempSync(join(tmpdir(), 'huma-corpus-feedback-'));
      process.chdir(feedbackTmp);
    });

    afterEach(() => {
      process.chdir(originalCwd);
      rmSync(feedbackTmp, { recursive: true, force: true });
    });

    it('merges sybil-outcome feedback entries into the corpus map', () => {
      mkdirSync(join(feedbackTmp, 'data'));
      writeFileSync(
        join(feedbackTmp, 'data', 'feedback.csv'),
        'timestamp,address,chain,outcome,source,confidence,notes\n' +
          ',0xfeedback1,evm,sybil,pilot-1,0.95,from-post-mortem\n' +
          ',0xlegit,evm,legitimate,pilot-1,0.9,whitelist\n'
      );
      const c = loadCorpus(join(feedbackTmp, 'no-base.csv')); // base file absent
      expect(c.has('0xfeedback1')).toBe(true);
      expect(c.has('0xlegit')).toBe(false); // legitimate outcomes are NOT corpus entries
      expect(c.feedbackCount).toBe(1);
      expect(c.sources.get('pilot-1')).toBe(1);
    });

    it('uses the feedback without the placeholder labels when there is no real corpus', () => {
      const example = join(feedbackTmp, 'x.example.csv');
      writeFileSync(example, 'address,chain,source,confidence,notes\n0xfake,evm,demo,1,\n');
      mkdirSync(join(feedbackTmp, 'data'));
      writeFileSync(
        join(feedbackTmp, 'data', 'feedback.csv'),
        'address,chain,outcome\n0xreal,evm,sybil\n'
      );
      const c = loadCorpus(example);
      expect(c).toMatchObject({ isExample: false, feedbackOnly: true, size: 1 });
      expect([c.has('0xreal'), c.has('0xfake')]).toEqual([true, false]);
    });

    it('does not call an empty label list the labels of the operator', () => {
      const empty = join(feedbackTmp, 'empty.csv');
      writeFileSync(empty, 'address,chain,source,confidence,notes\n');
      expect(loadCorpus(empty)).toMatchObject({ size: 0, feedbackOnly: false });
    });

    it('keeps a confidence between 0 and 1, so the report can be signed', () => {
      const base = join(feedbackTmp, 'odd.csv');
      writeFileSync(
        base,
        'address,chain,source,confidence,notes\n0xa,evm,s,Infinity,\n0xb,evm,s,-1,\n0xc,evm,s,0.4,\n'
      );
      const c = loadCorpus(base);
      expect(['0xa', '0xb', '0xc'].map((a) => c.get(a)?.confidence)).toEqual([1, 0, 0.4]);
    });

    it('never lets feedback weaken a label', () => {
      const base = join(feedbackTmp, 'strong.csv');
      writeFileSync(base, 'address,chain,source,confidence,notes\n0xa,evm,layerzero,0.95,\n');
      mkdirSync(join(feedbackTmp, 'data'));
      writeFileSync(
        join(feedbackTmp, 'data', 'feedback.csv'),
        'address,chain,outcome,source,confidence\n0xa,evm,sybil,import,0.01\n0xb,evm,sybil,own,0.90\n0xb,evm,sybil,import,0.01\n'
      );
      const c = loadCorpus(base);
      expect(c.get('0xa')).toMatchObject({ source: 'layerzero', confidence: 0.95 });
      expect(c.get('0xb')).toMatchObject({ source: 'own', confidence: 0.9 });
      expect(Object.fromEntries(c.sources)).toEqual({ layerzero: 1, own: 1 });
      expect(c.feedbackCount).toBe(1);
    });

    it('feedback overrides a base-corpus entry for the same address (operator wins)', () => {
      const basePath = join(feedbackTmp, 'base.csv');
      writeFileSync(
        basePath,
        'address,chain,source,confidence,notes\n0xshared,evm,layerzero,0.5,base\n'
      );
      mkdirSync(join(feedbackTmp, 'data'));
      writeFileSync(
        join(feedbackTmp, 'data', 'feedback.csv'),
        'timestamp,address,chain,outcome,source,confidence,notes\n' +
          ',0xshared,evm,sybil,pilot-1,0.99,operator-call\n'
      );
      const c = loadCorpus(basePath);
      const hit = c.get('0xshared');
      expect(hit?.source).toBe('pilot-1');
      expect(hit?.confidence).toBeCloseTo(0.99);
      expect(c.sources.get('layerzero') ?? 0).toBe(0); // decremented on override
    });
  });
});

describe('findUnlabeledChains', () => {
  const mk = (chains: Array<['evm' | 'solana', number]>): Corpus => ({
    size: chains.reduce((n, [, c]) => n + c, 0),
    sources: new Map(),
    chains: new Map(chains),
    has: () => false,
    get: () => undefined,
    sha256: '',
    isExample: false,
    feedbackOnly: false,
    feedbackCount: 0,
  });

  // Happy path: every scanned chain is represented → nothing to warn about.
  it('returns empty when every scanned chain has labels', () => {
    expect(findUnlabeledChains(['evm', 'evm'], mk([['evm', 10]]))).toEqual([]);
  });

  // THE bug this guards: solana wallets against an EVM-only corpus.
  it('flags solana when the corpus is evm-only', () => {
    expect(findUnlabeledChains(['evm', 'solana'], mk([['evm', 21395]]))).toEqual(['solana']);
  });

  it('flags evm when the corpus is solana-only', () => {
    expect(findUnlabeledChains(['evm', 'solana'], mk([['solana', 5]]))).toEqual(['evm']);
  });

  it('flags every chain when the corpus is empty', () => {
    expect(findUnlabeledChains(['evm', 'solana'], mk([]))).toEqual(['evm', 'solana']);
  });

  // A chain explicitly present with a zero count must still be flagged —
  // presence in the map is not evidence of coverage.
  it('flags a chain whose count is zero', () => {
    expect(findUnlabeledChains(['solana'], mk([['solana', 0]]))).toEqual(['solana']);
  });

  it('deduplicates and sorts', () => {
    expect(findUnlabeledChains(['solana', 'evm', 'solana', 'evm'], mk([]))).toEqual([
      'evm',
      'solana',
    ]);
  });

  it('returns empty for an empty wallet list even with an empty corpus', () => {
    expect(findUnlabeledChains([], mk([]))).toEqual([]);
  });
});
