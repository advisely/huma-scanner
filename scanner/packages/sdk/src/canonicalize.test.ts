// Tests for canonical JSON serialization.
//
// THE BUG THIS FILE EXISTS FOR. There was no test file for canonicalize at all.
// The scanner signs `canonicalize(report)` and then writes the report with
// JSON.stringify. The two disagreed about `undefined`: canonicalize walked
// Object.keys() unconditionally and emitted the literal text
// `"allocation_usd":undefined` (not valid JSON) into the signed message, while
// JSON.stringify dropped the key from the file. Every signed report the scanner
// wrote therefore failed `huma verify` — the Layer 0 attestation promise, and
// the entire reason this SDK exists.
//
// scoreWallet always sets allocation_usd/allocation_tokens, and they are
// undefined whenever the input CSV has no allocation columns, which is the
// normal case. So this was not an edge case; it was every real report.
//
// The invariant that must never break again is pinned first: parsing
// canonicalize(x) must yield exactly what parsing JSON.stringify(x) yields.

import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonicalize.js';

/**
 * The load-bearing invariant: parsing canonicalize(v) yields the same CONTENT as
 * parsing JSON.stringify(v).
 *
 * Compared with toEqual, not by re-stringifying: canonicalize sorts keys and
 * JSON.stringify preserves insertion order, so a string comparison fails on any
 * object whose keys are not already alphabetical — which says nothing about the
 * property under test. Ordering is asserted separately in the determinism block.
 */
function parsedBothWays(v: unknown): [unknown, unknown] {
  return [JSON.parse(canonicalize(v)), JSON.parse(JSON.stringify(v) ?? 'null')];
}

describe('canonicalize — agrees with JSON.stringify (the signing/writing contract)', () => {
  const cases: Array<[string, unknown]> = [
    ['a key set to undefined', { a: 1, b: undefined }],
    ['every key undefined', { a: undefined, b: undefined }],
    ['undefined nested in an object', { w: { score: 1, allocation_usd: undefined } }],
    ['undefined inside an array of objects', { wallets: [{ a: 1, allocation_usd: undefined }] }],
    [
      'a real-shaped scored wallet',
      {
        address: '0xabc',
        chain: 'evm',
        label: null,
        score: 100,
        age_days: null,
        allocation_usd: undefined,
        allocation_tokens: undefined,
        signal_breakdown: [{ source: 'wallet_cluster', contribution: 100 }],
      },
    ],
    ['nested empties', { a: {}, b: [], c: null }],
    ['unicode and escapes', { 'ké¥': 'va\\l"ue\n' }],
    ['numbers', { i: 0, neg: -1, f: 1.5, big: 1e21, negzero: -0 }],
    ['booleans and null', { t: true, f: false, n: null }],
    ['deep nesting', { a: { b: { c: { d: [1, { e: undefined, f: 2 }] } } } }],
  ];
  it.each(cases)('%s', (_label, value) => {
    const [viaCanonicalize, viaStringify] = parsedBothWays(value);
    expect(viaCanonicalize).toEqual(viaStringify);
  });
});

describe('canonicalize — undefined handling', () => {
  it('omits an undefined-valued key from an object, as JSON.stringify does', () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('never emits the literal text "undefined" — that is not valid JSON', () => {
    expect(canonicalize({ allocation_usd: undefined })).not.toContain('undefined');
  });

  it('an object of only undefined values canonicalizes to {}', () => {
    expect(canonicalize({ a: undefined })).toBe('{}');
  });

  it('keeps array positions by writing undefined elements as null', () => {
    expect(canonicalize([1, undefined, 3])).toBe('[1,null,3]');
    expect(canonicalize([1, undefined, 3])).toBe(JSON.stringify([1, undefined, 3]));
  });

  it('treats functions and symbols like undefined', () => {
    expect(canonicalize({ a: 1, f: () => 1, s: Symbol('x') })).toBe('{"a":1}');
    expect(canonicalize([() => 1])).toBe('[null]');
  });

  it('a top-level undefined canonicalizes to "null" rather than crashing the signer', () => {
    // JSON.stringify(undefined) returns the VALUE undefined, which would have
    // been interpolated into the parent string as the text "undefined".
    expect(canonicalize(undefined)).toBe('null');
  });

  it('distinguishes an explicitly null value from an absent one', () => {
    expect(canonicalize({ a: null })).toBe('{"a":null}');
    expect(canonicalize({ a: undefined })).toBe('{}');
  });
});

describe('canonicalize — determinism', () => {
  it('sorts keys, so insertion order cannot change the signature', () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe(canonicalize({ a: 2, b: 1 }));
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('sorts nested keys too', () => {
    expect(canonicalize({ o: { z: 1, a: 2 } })).toBe('{"o":{"a":2,"z":1}}');
  });

  it('preserves array order — arrays are sequences, not sets', () => {
    expect(canonicalize([3, 1, 2])).toBe('[3,1,2]');
    expect(canonicalize([1, 2])).not.toBe(canonicalize([2, 1]));
  });

  it('emits no whitespace', () => {
    expect(canonicalize({ a: 1, b: [1, 2] })).not.toMatch(/\s/);
  });

  it('is stable across repeated calls', () => {
    const v = { b: [1, { d: 4, c: 3 }], a: null };
    expect(canonicalize(v)).toBe(canonicalize(v));
  });

  it('a key added with an undefined value does not change the output', () => {
    expect(canonicalize({ a: 1, extra: undefined })).toBe(canonicalize({ a: 1 }));
  });
});

describe('canonicalize — primitives and edge cases', () => {
  it.each([
    [null, 'null'],
    [true, 'true'],
    [false, 'false'],
    [0, '0'],
    [-1, '-1'],
    [1.5, '1.5'],
    ['s', '"s"'],
    ['', '""'],
  ])('canonicalizes %p', (input, expected) => {
    expect(canonicalize(input)).toBe(expected);
  });

  it('handles an empty object and an empty array', () => {
    expect(canonicalize({})).toBe('{}');
    expect(canonicalize([])).toBe('[]');
  });

  it('escapes keys that need escaping', () => {
    expect(canonicalize({ 'a"b': 1 })).toBe('{"a\\"b":1}');
  });

  // JSON.stringify would write null, and the signature would then cover another value.
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'refuses %s, at any depth',
    (n) => {
      expect(() => canonicalize({ a: [{ n }] })).toThrow(/finite/);
    }
  );
});
