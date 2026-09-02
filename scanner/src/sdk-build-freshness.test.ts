// Guards against a stale @huma-protocol/sdk build.
//
// The scanner imports `canonicalize` and `verifyReport` from the SDK's compiled
// `dist/`, not from its source. So an SDK source fix has NO effect on the scanner
// until `pnpm --filter @huma-protocol/sdk build` runs, and nothing in `vitest run`
// rebuilds it.
//
// That cost real time on 2026-09-01: the canonicalize `undefined` fix was written,
// its own source-level tests went green, and the scanner kept producing
// unverifiable reports — because the scanner was still running a dist built on
// May 16. The source tests and the scanner tests were testing two different
// pieces of code with the same name.
//
// This test compares the two directly. If it fails, the dist is stale: run
// `pnpm --filter @huma-protocol/sdk build`.

import { canonicalize as fromDist } from '@huma-protocol/sdk';
import { describe, expect, it } from 'vitest';
import { canonicalize as fromSource } from '../packages/sdk/src/canonicalize.js';

describe('@huma-protocol/sdk dist is built from current source', () => {
  const cases: unknown[] = [
    { a: 1, b: undefined },
    { allocation_usd: undefined, allocation_tokens: undefined, score: 100 },
    { wallets: [{ a: 1, allocation_usd: undefined }] },
    [1, undefined, 3],
    { z: 1, a: 2, m: null },
    {},
    [],
    { nested: { deep: { x: undefined, y: 0 } } },
  ];

  it.each(cases.map((c, i) => [i, c] as const))(
    'dist and source canonicalize case %i identically',
    (_i, value) => {
      expect(fromDist(value)).toBe(fromSource(value));
    }
  );

  // The specific regression: a stale dist emits the literal text "undefined",
  // which is not valid JSON and makes every signed report unverifiable.
  it('the BUILT canonicalize never emits the literal text "undefined"', () => {
    expect(fromDist({ allocation_usd: undefined })).toBe('{}');
    expect(fromDist({ a: 1, b: undefined })).not.toContain('undefined');
  });
});
