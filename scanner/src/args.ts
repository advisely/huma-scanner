// CLI argument parsing.
//
// Extracted from scan.ts, where it lived inline and untested. The old parser was
// one line:
//
//     const [k, v] = a.replace(/^--/, '').split('=');  return [k, v ?? 'true'];
//
// which produced two silent-wrong-behavior bugs:
//
//   1. `--out reports/x` set out='true' and dropped "reports/x" into the
//      positional list, so the scan wrote true.json / true.md / true.html into
//      the CURRENT DIRECTORY instead of the requested path. No error.
//   2. `--expalin` (typo) was accepted and ignored, so the run silently lacked
//      the feature the operator asked for.
//
// Both are the same defect class as a scan that drops wallets quietly: the tool
// did something other than what was asked and said nothing. This parser knows
// its flag spec, accepts both `--flag=value` and `--flag value`, and refuses
// anything it does not recognize.

import { fail } from './ui.js';

export type FlagKind = 'boolean' | 'value';

export interface ArgSpec {
  /** flag name (without `--`) → whether it takes a value */
  flags: Record<string, FlagKind>;
  /** Optional leading subcommand to strip, e.g. `scan`. */
  subcommand?: string;
}

export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | true>;
}

export class ArgError extends Error {
  constructor(
    message: string,
    /** Actionable next step, rendered under the error by the CLI. */
    readonly hint?: string
  ) {
    super(message);
    this.name = 'ArgError';
  }
}

/** Levenshtein distance, bounded — used only to suggest a near-miss flag name. */
function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  return prev[b.length]!;
}

export function suggest(unknown: string, known: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const k of known) {
    const d = editDistance(unknown, k);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  // Only suggest a genuinely close match; an unrelated flag is noise.
  return bestD <= Math.max(2, Math.floor(unknown.length / 3)) ? best : undefined;
}

/**
 * Parse argv against a flag spec.
 *
 * Accepts `--flag=value`, `--flag value`, and bare `--flag` for booleans.
 * Everything after a bare `--` is treated as positional, so a filename that
 * starts with dashes stays reachable.
 *
 * @throws ArgError on an unknown flag, a value flag with no value, or a value
 *         supplied to a boolean flag.
 */
/**
 * What the first CLI token is. Extracted as a pure function so it can be tested
 * without executing the CLI: `main()` is guarded by an `invokedDirectly` check
 * and is not reachable from a unit test.
 *
 * Before this existed, anything that was not a recognised subcommand fell
 * through to `scan` and was treated as a CSV path — so `huma verfiy out.json`
 * tried to READ a file named "verfiy" and printed a Node ENOENT stack trace.
 * The documented contract (README "Exit codes") is exit 2 for an unknown
 * subcommand argument.
 */
export type FirstArgVerdict =
  | { kind: 'flag' }
  | { kind: 'subcommand'; name: string }
  | { kind: 'path' }
  | { kind: 'unknown'; suggestion?: string };

export function classifyFirstArg(
  first: string | undefined,
  subcommands: readonly string[],
  fileExists: (path: string) => boolean
): FirstArgVerdict {
  // No argument at all, or a flag/stdin sentinel: existing scan handling owns it.
  if (first === undefined || first.startsWith('-')) return { kind: 'flag' };
  if (subcommands.includes(first)) return { kind: 'subcommand', name: first };
  // An existing file is a scan target — `huma ./wallets.csv` shorthand.
  if (fileExists(first)) return { kind: 'path' };
  const near = suggest(first, subcommands);
  return near ? { kind: 'unknown', suggestion: near } : { kind: 'unknown' };
}

export function parseArgs(argv: string[], spec: ArgSpec): ParsedArgs {
  const known = Object.keys(spec.flags);
  const rest = spec.subcommand && argv[0] === spec.subcommand ? argv.slice(1) : argv;

  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  let literalOnly = false;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;

    if (literalOnly || !arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      literalOnly = true;
      continue;
    }

    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    const inlineValue = eq === -1 ? undefined : arg.slice(eq + 1);

    const kind = Object.hasOwn(spec.flags, name) ? spec.flags[name] : undefined;
    if (!kind) {
      const near = suggest(name, known);
      throw new ArgError(
        `Unknown flag: --${name}`,
        near ? `Did you mean --${near}?` : `Known flags: ${known.map((k) => `--${k}`).join(', ')}`
      );
    }

    if (kind === 'boolean') {
      if (inlineValue !== undefined) {
        throw new ArgError(
          `--${name} does not take a value (got "${inlineValue}")`,
          `Use --${name} on its own.`
        );
      }
      flags[name] = true;
      continue;
    }

    // kind === 'value'
    if (inlineValue !== undefined) {
      if (inlineValue === '') {
        throw new ArgError(`--${name} needs a value`, `Example: --${name}=<value>`);
      }
      flags[name] = inlineValue;
      continue;
    }
    // Space form: consume the next token, but never swallow another flag —
    // `--out --explain` must fail loudly rather than set out="--explain".
    const next = rest[i + 1];
    if (!next || next.startsWith('--')) {
      throw new ArgError(
        `--${name} needs a value`,
        `Example: --${name}=<value>  (or: --${name} <value>)`
      );
    }
    flags[name] = next;
    i++;
  }

  return { positional, flags };
}

/** For the other subcommands: the arguments, or null after telling the user what is wrong. */
export function readArgs(argv: string[], flags: ArgSpec['flags']): ParsedArgs | null {
  try {
    return parseArgs(
      argv.map((a) => (a === '-h' ? '--help' : a)),
      { flags }
    );
  } catch (err) {
    if (!(err instanceof ArgError)) throw err;
    fail(err.message, err.hint);
    return null;
  }
}

/** Flag spec for `huma scan`. Mirrors the --help output in scan.ts. */
export const SCAN_ARG_SPEC: ArgSpec = {
  subcommand: 'scan',
  flags: {
    out: 'value',
    verbosity: 'value',
    threshold: 'value',
    thresholds: 'value',
    explain: 'boolean',
    explanatory: 'boolean',
    quiet: 'boolean',
    'no-resume': 'boolean',
    'keep-state': 'boolean',
    'allow-partial': 'boolean',
    help: 'boolean',
    version: 'boolean',
  },
};
