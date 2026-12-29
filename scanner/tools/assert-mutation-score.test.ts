// Tests for the CI mutation-score gate. Happy path, non-happy path, edges.
//
// This helper decides whether CI goes red on the module whose output is signed,
// so a bug here silently disarms the gate — the same class of failure as a test
// file the runner never globs.

import { describe, expect, it } from 'vitest';
import { mutationScore } from './assert-mutation-score.js';

function mutant(status: string, line = 1, mutatorName = 'ConditionalExpression') {
  return { status, mutatorName, location: { start: { line } } };
}

function report(...statuses: string[]) {
  return {
    files: { 'src/score-and-sign.ts': { mutants: statuses.map((s, i) => mutant(s, i + 1)) } },
  };
}

describe('mutationScore', () => {
  it('scores 100% when every mutant is killed (happy path)', () => {
    const r = mutationScore(report('Killed', 'Killed', 'Killed'));
    expect(r).toMatchObject({ detected: 3, valid: 3, score: 100 });
    expect(r.survivors).toEqual([]);
  });

  it('counts Timeout as detected — a hung mutant is a caught mutant', () => {
    expect(mutationScore(report('Killed', 'Timeout')).score).toBe(100);
  });

  it('reports survivors with file, line and mutator (non-happy path)', () => {
    const r = mutationScore(report('Killed', 'Survived'));
    expect(r.score).toBe(50);
    expect(r.survivors).toEqual(['src/score-and-sign.ts:2 [ConditionalExpression] Survived']);
  });

  it('counts NoCoverage against the score, not as ignorable', () => {
    // An untested mutant is an undetected one. Folding NoCoverage into the
    // excluded set is how a gate flatters itself into passing.
    const r = mutationScore(report('Killed', 'NoCoverage'));
    expect(r.score).toBe(50);
    expect(r.survivors).toHaveLength(1);
  });

  it('excludes Ignored and CompileError from both numerator and denominator', () => {
    const r = mutationScore(report('Killed', 'Ignored', 'CompileError'));
    expect(r).toMatchObject({ detected: 1, valid: 1, score: 100 });
  });

  it('returns score 0 for a report with no testable mutants (edge)', () => {
    // Must NOT read as 100%: a run that measured nothing is broken, not perfect.
    // A zero result is a broken filter, not a quiet day.
    expect(mutationScore({ files: {} })).toMatchObject({ valid: 0, score: 0 });
    expect(mutationScore(report())).toMatchObject({ valid: 0, score: 0 });
    expect(mutationScore(report('Ignored', 'CompileError'))).toMatchObject({ valid: 0, score: 0 });
  });

  it('aggregates across multiple files (edge)', () => {
    const r = mutationScore({
      files: {
        'a.ts': { mutants: [mutant('Killed'), mutant('Survived', 7)] },
        'b.ts': { mutants: [mutant('Killed'), mutant('Killed')] },
      },
    });
    expect(r).toMatchObject({ detected: 3, valid: 4, score: 75 });
    expect(r.survivors).toEqual(['a.ts:7 [ConditionalExpression] Survived']);
  });

  it('does not round a near-miss up to the threshold (edge)', () => {
    // 99 of 100 killed must be 99, not "100 after rounding" — the gate compares
    // against 100 and a rounded score would let one survivor through.
    const statuses = Array.from({ length: 100 }, (_, i) => (i === 0 ? 'Survived' : 'Killed'));
    const r = mutationScore(report(...statuses));
    expect(r.score).toBe(99);
    expect(r.score).toBeLessThan(100);
  });
});
