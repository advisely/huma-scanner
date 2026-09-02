// Tests for the offline common_exit sweep.
//
// The sweep's job is to let a scoring change be evaluated without another RPC
// pass. Its failure modes are quiet ones — an empty cache read as a clean run,
// or a peer-graph walk that never terminates — so both are pinned here.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bootstrapDeltaCi,
  candidates,
  largestPeerComponent,
  loadProbedFromState,
} from './sweep-common-exit.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'huma-sweep-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function stateFile(lines: string[]): string {
  const p = join(dir, 'state.ndjson');
  writeFileSync(p, `${lines.join('\n')}\n`);
  return p;
}

const header = JSON.stringify({
  kind: 'header',
  version: 1,
  input_fingerprint: 'abc',
  started_at: '2026-09-01T00:00:00Z',
  total_wallets: 2,
});
const wallet = (address: string, label: string) =>
  JSON.stringify({
    kind: 'wallet',
    data: {
      address,
      chain: 'evm',
      label,
      probe: {
        firstInboundFrom: null,
        firstActivityTs: null,
        recentOutboundTo: [],
        txCount: 0,
        chain: 'evm',
        resolvedAddress: address,
        addressType: 'eoa',
      },
    },
  });

describe('loadProbedFromState — happy path', () => {
  it('reads wallet entries and skips the header', () => {
    const probed = loadProbedFromState(stateFile([header, wallet('0xa', 'known_sybil')]));
    expect(probed).toHaveLength(1);
    expect(probed[0]!.address).toBe('0xa');
  });

  it('preserves the label the scan was given, so the sweep can compute AUC', () => {
    const probed = loadProbedFromState(
      stateFile([header, wallet('0xa', 'known_sybil'), wallet('0xb', 'airdrop_active_unflagged')])
    );
    expect(probed.map((w) => w.label)).toEqual(['known_sybil', 'airdrop_active_unflagged']);
  });

  it('tolerates blank lines', () => {
    expect(loadProbedFromState(stateFile([header, '', wallet('0xa', 'x'), '']))).toHaveLength(1);
  });
});

describe('loadProbedFromState — non-happy path', () => {
  // A zero result is a broken path, not a quiet day (CLAUDE.md lesson #2).
  it('throws on a state file with no wallet entries rather than sweeping an empty cohort', () => {
    expect(() => loadProbedFromState(stateFile([header]))).toThrow(/No probed wallets/);
  });

  it('names --keep-state in the error, since that is the usual cause', () => {
    expect(() => loadProbedFromState(stateFile([header]))).toThrow(/--keep-state/);
  });

  it('throws on a completely empty file', () => {
    expect(() => loadProbedFromState(stateFile([]))).toThrow(/No probed wallets/);
  });

  it('throws on a missing file', () => {
    expect(() => loadProbedFromState(join(dir, 'nope.ndjson'))).toThrow();
  });

  it('throws on a malformed line rather than silently dropping it', () => {
    expect(() => loadProbedFromState(stateFile([header, '{not json']))).toThrow();
  });
});

describe('largestPeerComponent', () => {
  const g = (edges: Record<string, string[]>) =>
    new Map(Object.entries(edges).map(([k, v]) => [k, { common_exit_with: v }]));

  it('returns 1 when nothing is linked', () => {
    expect(largestPeerComponent(g({ a: [], b: [], c: [] }))).toBe(1);
  });

  it('merges a transitive chain into one component', () => {
    expect(largestPeerComponent(g({ a: ['b'], b: ['c'], c: [], d: [] }))).toBe(3);
  });

  it('reports the largest of several components', () => {
    expect(largestPeerComponent(g({ a: ['b'], b: [], c: ['d'], d: ['e'], e: [] }))).toBe(3);
  });

  it('ignores peers that are not in the cohort', () => {
    expect(largestPeerComponent(g({ a: ['ghost'], b: [] }))).toBe(1);
  });

  it('survives a self-edge without looping forever', () => {
    expect(largestPeerComponent(g({ a: ['a'], b: [] }))).toBe(1);
  });

  it('survives a cycle without looping forever', () => {
    expect(largestPeerComponent(g({ a: ['b'], b: ['c'], c: ['a'] }))).toBe(3);
  });

  it('returns 0 for an empty graph', () => {
    expect(largestPeerComponent(new Map())).toBe(0);
  });
});

describe('candidate grid', () => {
  it('puts the shipped baseline first, so every delta is read against it', () => {
    expect(candidates()[0]!.name).toContain('baseline');
  });

  it('has unique candidate names', () => {
    const names = candidates().map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('the baseline candidate is the shipped default, unmodified', () => {
    const base = candidates()[0]!.tuning;
    expect(base).toEqual({
      ubiquitousShare: 0.2,
      ubiquitousMinCohort: 20,
      minPeers: 1,
      minSharedExits: 1,
      idf: false,
      cexWeight: 0.25,
    });
  });

  it('includes a drop-the-feature control', () => {
    expect(candidates().some((c) => c.name.includes('drop common_exit'))).toBe(true);
  });
});

describe('bootstrapDeltaCi', () => {
  const labels = Array.from({ length: 200 }, (_, i) => i % 2 === 0);
  // A scorer that separates perfectly, and one that is pure noise.
  const perfect = labels.map((y) => (y ? 90 : 10));
  const constant = labels.map(() => 50);

  it('is deterministic — the same inputs give the same interval', () => {
    const a = bootstrapDeltaCi({ sybilScores: constant, labels }, { sybilScores: perfect });
    const b = bootstrapDeltaCi({ sybilScores: constant, labels }, { sybilScores: perfect });
    expect(a).toEqual(b);
  });

  it('a candidate identical to the baseline has an interval containing zero', () => {
    const [lo, hi] = bootstrapDeltaCi({ sybilScores: perfect, labels }, { sybilScores: perfect });
    expect(lo).toBeLessThanOrEqual(0);
    expect(hi).toBeGreaterThanOrEqual(0);
  });

  it('a genuinely better candidate has an interval strictly above zero', () => {
    const [lo] = bootstrapDeltaCi({ sybilScores: constant, labels }, { sybilScores: perfect });
    expect(lo).toBeGreaterThan(0);
  });

  it('a genuinely worse candidate has an interval strictly below zero', () => {
    const [, hi] = bootstrapDeltaCi({ sybilScores: perfect, labels }, { sybilScores: constant });
    expect(hi).toBeLessThan(0);
  });

  it('returns lo <= hi', () => {
    const [lo, hi] = bootstrapDeltaCi({ sybilScores: constant, labels }, { sybilScores: perfect });
    expect(lo).toBeLessThanOrEqual(hi);
  });

  it('a different seed gives a different but similar interval', () => {
    // Deliberately noisy scorers: with a perfect-vs-constant pair the delta is
    // exactly 0.5 in every replicate, so no seed could ever move the interval.
    const noisyA = labels.map((y, i) => (y ? 60 : 40) + (i % 7) * 3);
    const noisyB = labels.map((y, i) => (y ? 58 : 42) + (i % 5) * 4);
    const a = bootstrapDeltaCi({ sybilScores: noisyA, labels }, { sybilScores: noisyB }, 500, 1);
    const b = bootstrapDeltaCi({ sybilScores: noisyA, labels }, { sybilScores: noisyB }, 500, 2);
    expect(a).not.toEqual(b);
    expect(Math.abs(a[0] - b[0])).toBeLessThan(0.1);
  });

  it('a single-class cohort yields NaN rather than a fabricated interval', () => {
    const allSybil = Array.from({ length: 50 }, () => true);
    const [lo, hi] = bootstrapDeltaCi(
      { sybilScores: allSybil.map(() => 50), labels: allSybil },
      { sybilScores: allSybil.map(() => 60) }
    );
    expect(Number.isNaN(lo)).toBe(true);
    expect(Number.isNaN(hi)).toBe(true);
  });
});

describe('bootstrapDeltaCi — multiple-comparison correction', () => {
  const labels = Array.from({ length: 300 }, (_, i) => i % 2 === 0);
  const base = labels.map((y, i) => (y ? 55 : 45) + (i % 11));
  const cand = labels.map((y, i) => (y ? 57 : 44) + (i % 9));

  it('a smaller alpha yields a wider interval', () => {
    const wide = bootstrapDeltaCi(
      { sybilScores: base, labels },
      { sybilScores: cand },
      500,
      7,
      0.05 / 15
    );
    const narrow = bootstrapDeltaCi(
      { sybilScores: base, labels },
      { sybilScores: cand },
      500,
      7,
      0.05
    );
    expect(wide[0]).toBeLessThanOrEqual(narrow[0]);
    expect(wide[1]).toBeGreaterThanOrEqual(narrow[1]);
  });

  it('defaults to alpha 0.05 when not given', () => {
    const explicit = bootstrapDeltaCi(
      { sybilScores: base, labels },
      { sybilScores: cand },
      500,
      7,
      0.05
    );
    const implicit = bootstrapDeltaCi({ sybilScores: base, labels }, { sybilScores: cand }, 500, 7);
    expect(implicit).toEqual(explicit);
  });

  it('an extreme alpha does not index past the end of the replicate array', () => {
    const [lo, hi] = bootstrapDeltaCi(
      { sybilScores: base, labels },
      { sybilScores: cand },
      50,
      7,
      0.0001
    );
    expect(Number.isFinite(lo)).toBe(true);
    expect(Number.isFinite(hi)).toBe(true);
  });
});
