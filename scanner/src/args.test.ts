// CLI argument parsing — happy path, non-happy path, and edge cases.
//
// The regression that motivated this file: `huma scan w.csv --out reports/x`
// silently wrote true.json / true.md / true.html into the CURRENT directory,
// because the old inline parser only understood `--flag=value`. There was no
// test for scan.ts at all, which is why it survived.

import { describe, expect, it } from 'vitest';
import {
  ArgError,
  type ArgSpec,
  SCAN_ARG_SPEC,
  classifyFirstArg,
  parseArgs,
  readArgs,
  suggest,
} from './args.js';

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

  it.each(['explain', 'explanatory', 'quiet', 'no-resume', 'keep-state', 'help', 'version'])(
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

// ── classifyFirstArg ─────────────────────────────────────────────────────────
//
// The defect this covers was found by running the packed tarball as a customer
// would: `huma flurb` did not say "unknown subcommand". It fell through to
// scan, tried to read a file named "flurb", and printed a raw Node ENOENT stack
// trace through the top-level catch — while README "Exit codes" documents exit
// 2 for an unknown subcommand argument.
describe('classifyFirstArg', () => {
  const SUBS = ['init', 'scan', 'verify', 'diff', 'feedback', 'doctor', 'update', 'completions'];
  const noFiles = () => false;
  const allFiles = () => true;

  it('recognises every known subcommand (happy path)', () => {
    for (const name of SUBS) {
      expect(classifyFirstArg(name, SUBS, noFiles)).toEqual({ kind: 'subcommand', name });
    }
  });

  it('treats an existing file as a scan target — the `huma ./wallets.csv` shorthand', () => {
    expect(classifyFirstArg('wallets.csv', SUBS, allFiles)).toEqual({ kind: 'path' });
  });

  it('rejects an unknown token and suggests the near match (non-happy path)', () => {
    expect(classifyFirstArg('verfiy', SUBS, noFiles)).toEqual({
      kind: 'unknown',
      suggestion: 'verify',
    });
    expect(classifyFirstArg('doctr', SUBS, noFiles)).toEqual({
      kind: 'unknown',
      suggestion: 'doctor',
    });
  });

  it('rejects an unrelated token without inventing a suggestion (non-happy path)', () => {
    // An unrelated word must not be "corrected" to a random subcommand — a wrong
    // suggestion is worse than none.
    expect(classifyFirstArg('flurb', SUBS, noFiles)).toEqual({ kind: 'unknown' });
  });

  it('a real file wins over a near-miss subcommand name', () => {
    // If a file literally named "verfiy" exists, scanning it is what the user
    // asked for; the typo branch must not hijack it.
    expect(classifyFirstArg('verfiy', SUBS, allFiles)).toEqual({ kind: 'path' });
  });

  it.each([
    ['undefined (no args)', undefined],
    ['a long flag', '--help'],
    ['a short flag', '-v'],
    ['the stdin sentinel', '-'],
  ])('defers to existing scan handling for %s (edge)', (_label, arg) => {
    expect(classifyFirstArg(arg, SUBS, noFiles)).toEqual({ kind: 'flag' });
  });

  it('treats an empty string as unknown rather than a path (edge)', () => {
    expect(classifyFirstArg('', SUBS, noFiles)).toEqual({ kind: 'unknown' });
  });

  it('is case-sensitive — SCAN is not scan (edge)', () => {
    const v = classifyFirstArg('SCAN', SUBS, noFiles);
    expect(v.kind).toBe('unknown');
  });
});

describe('suggest', () => {
  it('returns the closest known name within the distance bound', () => {
    expect(suggest('verfiy', ['verify', 'diff'])).toBe('verify');
  });

  it('returns undefined when nothing is close (non-happy path)', () => {
    expect(suggest('zzzzzzzz', ['verify', 'diff'])).toBeUndefined();
  });

  it('returns undefined against an empty candidate list (edge)', () => {
    expect(suggest('verify', [])).toBeUndefined();
  });
});

describe('readArgs', () => {
  it('gives the arguments, or null when they are not understood', () => {
    expect(readArgs(['a.json', '--key', 'x='], { key: 'value' })).toEqual({
      positional: ['a.json'],
      flags: { key: 'x=' },
    });
    expect(readArgs(['--kye=x'], { key: 'value' })).toBeNull();
  });

  it.each([['--key', ''], ['--key='], ['--constructor=x'], ['--toString']])(
    'refuses %s %s',
    (...argv) => {
      // An unset shell variable must not turn into "no flag given".
      expect(
        readArgs(
          argv.filter((a) => a !== undefined),
          { key: 'value' }
        )
      ).toBeNull();
    }
  );
});
