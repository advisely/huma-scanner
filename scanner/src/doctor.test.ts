// `huma doctor`'s Node-version check.
//
// This existed as a hardcoded `major < 20` until 2026-09-02. When the floor
// moved to >=22.23.2 — Node 20 reached EOL on 2026-04-30 and stopped receiving
// security fixes — that literal would have kept telling operators on an
// unsupported, unpatched runtime that they were fine. The check now reads
// `engines.node` from package.json; these tests pin the comparison itself,
// including the patch-level boundary the floor now depends on.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { satisfiesNodeFloor } from './doctor.js';

describe('satisfiesNodeFloor', () => {
  it('accepts a runtime above the floor (happy path)', () => {
    expect(satisfiesNodeFloor('24.20.0', '>=22.23.2')).toBe(true);
    expect(satisfiesNodeFloor('22.24.0', '>=22.23.2')).toBe(true);
  });

  it('rejects an end-of-life major below the floor (non-happy path)', () => {
    // The case that motivated this: Node 20 is EOL and must fail, where the old
    // hardcoded `major < 20` reported it as ok.
    expect(satisfiesNodeFloor('20.20.2', '>=22.23.2')).toBe(false);
    expect(satisfiesNodeFloor('18.20.4', '>=22.23.2')).toBe(false);
  });

  it('compares the PATCH level, not just the major', () => {
    // The floor is a security patch. A 22.x that predates it is exactly the
    // runtime this check exists to catch, and a major-only comparison passes it.
    expect(satisfiesNodeFloor('22.23.1', '>=22.23.2')).toBe(false);
    expect(satisfiesNodeFloor('22.20.0', '>=22.23.2')).toBe(false);
  });

  it('is inclusive at the exact floor (boundary)', () => {
    expect(satisfiesNodeFloor('22.23.2', '>=22.23.2')).toBe(true);
  });

  it('compares minor before patch, numerically not lexically (boundary)', () => {
    // String comparison would rank "22.9.0" above "22.23.0"; numeric must not.
    expect(satisfiesNodeFloor('22.9.0', '>=22.23.2')).toBe(false);
    expect(satisfiesNodeFloor('22.100.0', '>=22.23.2')).toBe(true);
  });

  it('handles a bare major floor and short version strings (edge)', () => {
    expect(satisfiesNodeFloor('22.0.0', '>=22')).toBe(true);
    expect(satisfiesNodeFloor('21.9.9', '>=22')).toBe(false);
    expect(satisfiesNodeFloor('24', '>=22.23.2')).toBe(true);
  });

  it('tolerates a version with a prerelease or v prefix (edge)', () => {
    expect(satisfiesNodeFloor('v24.20.0', '>=22.23.2')).toBe(true);
    expect(satisfiesNodeFloor('23.0.0-nightly', '>=22.23.2')).toBe(true);
  });

  it('treats unparseable segments as 0 rather than NaN (edge)', () => {
    // NaN comparisons are all false, which would silently report every runtime
    // as failing — a doctor that always says "broken" is as useless as one that
    // always says "fine".
    expect(satisfiesNodeFloor('abc', '>=22.23.2')).toBe(false);
    expect(satisfiesNodeFloor('24.x.y', '>=22.23.2')).toBe(true);
  });
});

describe('engines.node is the single source of truth', () => {
  it('the running Node satisfies the floor this package declares', () => {
    // Guards the pair rather than either half: if engines.node is raised beyond
    // what CI and developers actually run, this fails instead of shipping a
    // manifest nobody can satisfy.
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      engines: { node: string };
    };
    expect(satisfiesNodeFloor(process.versions.node, pkg.engines.node)).toBe(true);
  });

  it('the scanner and the SDK declare the same floor', () => {
    const read = (p: string) =>
      (
        JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')) as {
          engines: { node: string };
        }
      ).engines.node;
    expect(read('../package.json')).toBe(read('../packages/sdk/package.json'));
  });
});
