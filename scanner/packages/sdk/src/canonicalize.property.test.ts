import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonicalize.js';

// The signer canonicalizes an object in memory; the verifier canonicalizes the
// same object after JSON.stringify -> file -> JSON.parse. A report verifies only
// if both give the same bytes, for ANY report.
//
// fc.assert returns a promise since fast-check 5: without `await` a failing
// property is reported outside its test, and the test itself passes.
const report = fc.object({
  maxDepth: 4,
  values: [
    fc.string({ unit: 'binary' }),
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.boolean(),
    fc.constant(null),
    fc.constant(undefined),
  ],
});

/** The same value with the keys of every nested object in the opposite order. */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, nested]) => [key, reverseKeys(nested)])
  );
}

describe('canonicalize properties', () => {
  it('gives the same bytes before and after a trip through a file', async () => {
    await fc.assert(
      fc.property(report, (value) => {
        expect(canonicalize(JSON.parse(JSON.stringify(value)))).toBe(canonicalize(value));
      })
    );
  });

  it('is valid JSON with the same content', async () => {
    await fc.assert(
      fc.property(report, (value) => {
        expect(JSON.parse(canonicalize(value))).toEqual(JSON.parse(JSON.stringify(value)));
      })
    );
  });

  it('does not depend on key order', async () => {
    await fc.assert(
      fc.property(report, (value) => {
        expect(canonicalize(reverseKeys(value))).toBe(canonicalize(value));
      })
    );
  });
});
