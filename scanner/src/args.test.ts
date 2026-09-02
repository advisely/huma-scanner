// CLI argument parsing — happy path, non-happy path, and edge cases.
//
// The regression that motivated this file: `huma scan w.csv --out reports/x`
// silently wrote true.json / true.md / true.html into the CURRENT directory,
// because the old inline parser only understood `--flag=value`. There was no
// test for scan.ts at all, which is why it survived.

import { describe, expect, it } from 'vitest';
import { ArgError, type ArgSpec, SCAN_ARG_SPEC, parseArgs } from './args.js';

const SPEC: ArgSpec = {
  subcommand: 'scan',
  flags: { out: 'value', verbosity: 'value', explain: 'boolean', 'no-resume': 'boolean' },
};

describe('parseArgs — happy path', () => {
  it('parses a bare positional', () => {
    expect(parseArgs(['w.csv'], SPEC)).toEqual({ positional: ['w.csv'], flags: {} });
  });

  it('strips the leading subcommand', () => {
    expect(parseArgs(['scan', 'w.csv'], SPEC).positional).toEqual(['w.csv']);
  });

  it('parses --flag=value', () => {
    expect(parseArgs(['w.csv', '--out=reports/x'], SPEC).flags).toEqual({ out: 'reports/x' });
  });

  // THE REGRESSION. This form used to yield out='true' and drop the path.
  it('parses --flag value (space form) — the bug that wrote true.json', () => {
    const { positional, flags } = parseArgs(['w.csv', '--out', 'reports/x'], SPEC);
    expect(flags).toEqual({ out: 'reports/x' });
    expect(positional).toEqual(['w.csv']); // path must NOT leak into positionals
    expect(flags.out).not.toBe('true');
  });

  it('parses boolean flags', () => {
    expect(parseArgs(['w.csv', '--explain'], SPEC).flags).toEqual({ explain: true });
  });

  it('parses a hyphenated boolean flag', () => {
    expect(parseArgs(['w.csv', '--no-resume'], SPEC).flags).toEqual({ 'no-resume': true });
  });

  it('mixes both flag forms and multiple positionals', () => {
    const r = parseArgs(
      ['scan', 'a.csv', '--out', 'o', '--verbosity=off', '--explain', 'b.csv'],
      SPEC
    );
    expect(r.flags).toEqual({ out: 'o', verbosity: 'off', explain: true });
    expect(r.positional).toEqual(['a.csv', 'b.csv']);
  });

  it('accepts flags before the positional', () => {
    expect(parseArgs(['--explain', 'w.csv'], SPEC).positional).toEqual(['w.csv']);
  });
});

describe('parseArgs — non-happy path', () => {
  it('rejects an unknown flag instead of silently ignoring it', () => {
    expect(() => parseArgs(['w.csv', '--bogus'], SPEC)).toThrow(ArgError);
  });

  // The typo case: silently ignored before, so the run lacked the feature asked for.
  it('suggests a near match for a typo', () => {
    try {
      parseArgs(['w.csv', '--expalin'], SPEC);
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ArgError);
      expect((e as ArgError).hint).toContain('--explain');
    }
  });

  it('lists known flags when no near match exists', () => {
    try {
      parseArgs(['w.csv', '--zzzzzzzz'], SPEC);
      expect.unreachable('should have thrown');
    } catch (e) {
      expect((e as ArgError).hint).toContain('--out');
    }
  });

  it('rejects a value flag with no value at end of argv', () => {
    expect(() => parseArgs(['w.csv', '--out'], SPEC)).toThrow(/--out needs a value/);
  });

  it('rejects a value flag followed by another flag rather than swallowing it', () => {
    expect(() => parseArgs(['w.csv', '--out', '--explain'], SPEC)).toThrow(/--out needs a value/);
  });

  it('rejects an empty inline value', () => {
    expect(() => parseArgs(['w.csv', '--out='], SPEC)).toThrow(/--out needs a value/);
  });

  it('rejects a value passed to a boolean flag', () => {
    expect(() => parseArgs(['w.csv', '--explain=yes'], SPEC)).toThrow(/does not take a value/);
  });

  it('throws ArgError, not a bare Error, so the CLI can render a hint', () => {
    try {
      parseArgs(['--nope'], SPEC);
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ArgError);
      expect((e as ArgError).name).toBe('ArgError');
    }
  });
});

describe('parseArgs — edge cases', () => {
  it('handles empty argv', () => {
    expect(parseArgs([], SPEC)).toEqual({ positional: [], flags: {} });
  });

  it('handles a subcommand with nothing after it', () => {
    expect(parseArgs(['scan'], SPEC)).toEqual({ positional: [], flags: {} });
  });

  it('does not strip a subcommand that is not first', () => {
    expect(parseArgs(['w.csv', 'scan'], SPEC).positional).toEqual(['w.csv', 'scan']);
  });

  it('treats everything after -- as positional', () => {
    const r = parseArgs(['w.csv', '--', '--out', '--explain'], SPEC);
    expect(r.positional).toEqual(['w.csv', '--out', '--explain']);
    expect(r.flags).toEqual({});
  });

  it('allows a value containing = signs', () => {
    expect(parseArgs(['--out=a=b=c'], SPEC).flags.out).toBe('a=b=c');
  });

  it('allows a value that looks like a path with spaces', () => {
    expect(parseArgs(['--out', 'my reports/x'], SPEC).flags.out).toBe('my reports/x');
  });

  it('allows a negative-number-looking value in the space form', () => {
    expect(parseArgs(['--verbosity', '-1'], SPEC).flags.verbosity).toBe('-1');
  });

  it('last occurrence wins when a flag is repeated', () => {
    expect(parseArgs(['--out=a', '--out=b'], SPEC).flags.out).toBe('b');
  });

  it('a single dash is positional, not a flag', () => {
    expect(parseArgs(['-'], SPEC).positional).toEqual(['-']);
  });

  it('does not confuse a positional that merely contains --', () => {
    expect(parseArgs(['a--b.csv'], SPEC).positional).toEqual(['a--b.csv']);
  });

  it('handles an empty-string positional', () => {
    expect(parseArgs([''], SPEC).positional).toEqual(['']);
  });
});

describe('SCAN_ARG_SPEC', () => {
  // Guards against the spec drifting from the flags scan.ts actually reads.
  it.each(['out', 'verbosity', 'threshold', 'thresholds'])('declares --%s as a value flag', (f) => {
    expect(SCAN_ARG_SPEC.flags[f]).toBe('value');
  });

  it.each(['explain', 'explanatory', 'quiet', 'no-resume', 'check', 'help', 'version'])(
    'declares --%s as boolean',
    (f) => {
      expect(SCAN_ARG_SPEC.flags[f]).toBe('boolean');
    }
  );

  it('parses a realistic scan invocation', () => {
    const r = parseArgs(
      ['scan', 'wallets.csv', '--out', 'out/run1', '--explain', '--verbosity=quiet'],
      SCAN_ARG_SPEC
    );
    expect(r.positional).toEqual(['wallets.csv']);
    expect(r.flags).toEqual({ out: 'out/run1', explain: true, verbosity: 'quiet' });
  });
});
