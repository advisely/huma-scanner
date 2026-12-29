// Tests for `huma scan` argument resolution (scan.ts parseScanArgs).
//
// THE REGRESSION THIS FILE EXISTS FOR: when the inline parser was extracted into
// args.ts, boolean flags changed from the STRING 'true' (`v ?? 'true'`) to the
// boolean `true`. The comparison sites in scan.ts were not updated, so
// --quiet, --explain, --explanatory and --no-resume all became silent no-ops.
// The suite stayed green because scan.ts ran main() on import and therefore had
// no tests at all. args.test.ts covered the parser; nothing covered the caller.
//
// A check that did not run looks identical to one that passed.

import { basename, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseScanArgs, resumeCommand } from './scan.js';
import { DEFAULT_THRESHOLDS } from './score-and-sign.js';

/** parseScanArgs calls process.exit on bad input; turn that into a throw. */
class ExitError extends Error {
  constructor(readonly code: number) {
    super(`process.exit(${code})`);
  }
}

beforeEach(() => {
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new ExitError(code ?? 0);
  }) as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const cwd = () => process.cwd();

describe('parseScanArgs — happy path', () => {
  it('resolves the CSV path against cwd', () => {
    expect(parseScanArgs(['wallets.csv']).csvPath).toBe(resolve(cwd(), 'wallets.csv'));
  });

  it('defaults outBase to ./out/<csv-basename>', () => {
    expect(parseScanArgs(['lists/eligibility.csv']).outBase).toBe(
      join(cwd(), 'out', basename('lists/eligibility.csv', '.csv'))
    );
  });

  it('defaults verbosity to short and resume to auto', () => {
    const a = parseScanArgs(['w.csv']);
    expect(a.verbosity).toBe('short');
    expect(a.resume).toBe('auto');
  });

  it('defaults thresholds to DEFAULT_THRESHOLDS', () => {
    expect(parseScanArgs(['w.csv']).thresholds).toEqual(DEFAULT_THRESHOLDS);
  });

  it('honors --out in the = form', () => {
    expect(parseScanArgs(['w.csv', '--out=reports/x']).outBase).toBe(resolve(cwd(), 'reports/x'));
  });

  it('honors --out in the space form (the true.json regression)', () => {
    const a = parseScanArgs(['w.csv', '--out', 'reports/x']);
    expect(a.outBase).toBe(resolve(cwd(), 'reports/x'));
    expect(a.outBase).not.toContain('true');
  });

  it('accepts "-" as the stdin sentinel and derives a timestamped outBase', () => {
    const a = parseScanArgs(['-']);
    expect(a.csvPath).toBe('-');
    expect(a.outBase).toMatch(/out[/\\]scan-\d+$/);
  });
});

// Each of these asserted false before the fix — the flag parsed, then did nothing.
describe('parseScanArgs — boolean flags actually take effect (regression)', () => {
  it('--quiet sets verbosity off', () => {
    expect(parseScanArgs(['w.csv', '--quiet']).verbosity).toBe('off');
  });

  it('--explain sets verbosity explanatory', () => {
    expect(parseScanArgs(['w.csv', '--explain']).verbosity).toBe('explanatory');
  });

  it('--explanatory sets verbosity explanatory', () => {
    expect(parseScanArgs(['w.csv', '--explanatory']).verbosity).toBe('explanatory');
  });

  it('--no-resume switches resume to never', () => {
    expect(parseScanArgs(['w.csv', '--no-resume']).resume).toBe('never');
  });

  it('--keep-state sets keepState', () => {
    expect(parseScanArgs(['w.csv', '--keep-state']).keepState).toBe(true);
  });

  it('keepState defaults to false — the probe cache is deleted unless asked for', () => {
    expect(parseScanArgs(['w.csv']).keepState).toBe(false);
  });

  it('no boolean flag leaks into another', () => {
    const a = parseScanArgs(['w.csv', '--keep-state']);
    expect(a.resume).toBe('auto');
    expect(a.verbosity).toBe('short');
  });
});

describe('parseScanArgs — verbosity precedence', () => {
  it('explicit --verbosity beats --quiet', () => {
    expect(parseScanArgs(['w.csv', '--verbosity=explanatory', '--quiet']).verbosity).toBe(
      'explanatory'
    );
  });

  it('--quiet beats --explain', () => {
    expect(parseScanArgs(['w.csv', '--quiet', '--explain']).verbosity).toBe('off');
  });

  it.each(['off', 'short', 'explanatory'])('accepts --verbosity=%s', (v) => {
    expect(parseScanArgs(['w.csv', `--verbosity=${v}`]).verbosity).toBe(v);
  });

  it('accepts a mixed-case verbosity value', () => {
    expect(parseScanArgs(['w.csv', '--verbosity=OFF']).verbosity).toBe('off');
  });
});

describe('parseScanArgs — thresholds', () => {
  it('--threshold=N overrides only the high band', () => {
    const t = parseScanArgs(['w.csv', '--threshold=40']).thresholds;
    expect(t.high).toBe(40);
    expect(t.clean).toBe(DEFAULT_THRESHOLDS.clean);
  });

  it('--thresholds=H:C overrides both', () => {
    expect(parseScanArgs(['w.csv', '--thresholds=35:65']).thresholds).toEqual({
      high: 35,
      clean: 65,
    });
  });

  it('tolerates whitespace around the colon', () => {
    expect(parseScanArgs(['w.csv', '--thresholds=35 : 65']).thresholds).toEqual({
      high: 35,
      clean: 65,
    });
  });

  it('accepts the degenerate H===C band', () => {
    expect(parseScanArgs(['w.csv', '--thresholds=50:50']).thresholds).toEqual({
      high: 50,
      clean: 50,
    });
  });

  it.each(['0', '37.5', String(DEFAULT_THRESHOLDS.clean)])('accepts --threshold=%s', (n) => {
    expect(parseScanArgs(['w.csv', `--threshold=${n}`]).thresholds.high).toBe(Number(n));
  });

  // These used to be ignored: the scan ran with the defaults and the operator
  // was never told that the number they typed had no effect.
  it.each(['101', '-1', 'abc', '0x10', '1e1', ' '])('exits 2 on invalid --threshold=%s', (n) => {
    expect(() => parseScanArgs(['w.csv', `--threshold=${n}`])).toThrow('process.exit(2)');
  });

  it('exits 2 when --threshold is above the clean cut', () => {
    const above = DEFAULT_THRESHOLDS.clean + 1;
    expect(() => parseScanArgs(['w.csv', `--threshold=${above}`])).toThrow('process.exit(2)');
  });

  it.each(['65:35', '35:101', 'nope', '35-65', '35:', ':65'])(
    'exits 2 on a malformed or inverted --thresholds=%s',
    (v) => {
      expect(() => parseScanArgs(['w.csv', `--thresholds=${v}`])).toThrow('process.exit(2)');
    }
  );

  it('exits 2 when both flags are given, instead of ignoring one', () => {
    expect(() => parseScanArgs(['w.csv', '--threshold=40', '--thresholds=35:65'])).toThrow(
      'process.exit(2)'
    );
  });

  it('--help states the real defaults', () => {
    const write = vi.mocked(process.stdout.write);
    expect(() => parseScanArgs(['--help'])).toThrow('process.exit(0)');
    const help = write.mock.calls.map(([s]) => String(s)).join('');
    const { high, clean } = DEFAULT_THRESHOLDS;
    expect(help).toContain(`default ${high})`);
    expect(help).toContain(`default ${high}:${clean})`);
  });
});

describe('parseScanArgs — non-happy path', () => {
  it('exits 2 when no CSV is given', () => {
    expect(() => parseScanArgs([])).toThrow(ExitError);
  });

  it('exits 2 on an unknown flag rather than ignoring it', () => {
    expect(() => parseScanArgs(['w.csv', '--bogus'])).toThrow(ExitError);
  });

  it('exits 2 on a typo, and says so on stderr', () => {
    expect(() => parseScanArgs(['w.csv', '--expalin'])).toThrow(ExitError);
    const written = (process.stderr.write as unknown as { mock: { calls: string[][] } }).mock.calls
      .map((c) => c[0])
      .join('');
    expect(written).toContain('--explain');
  });

  it('exits 2 on an invalid --verbosity value', () => {
    expect(() => parseScanArgs(['w.csv', '--verbosity=loud'])).toThrow(ExitError);
  });

  it('exits 2 when a value flag has no value', () => {
    expect(() => parseScanArgs(['w.csv', '--out'])).toThrow(ExitError);
  });

  it('exits 2 when a boolean flag is given a value', () => {
    expect(() => parseScanArgs(['w.csv', '--keep-state=yes'])).toThrow(ExitError);
  });

  // args.ts rejects an empty inline value before scan.ts ever sees it, so this
  // is an exit, not a silent fall-back to the default band.
  it('exits 2 on an empty --threshold= value', () => {
    expect(() => parseScanArgs(['w.csv', '--threshold='])).toThrow(ExitError);
  });

  it('exits 0 on --help', () => {
    expect(() => parseScanArgs(['--help'])).toThrow(ExitError);
  });
});

describe('parseScanArgs — edge cases', () => {
  it('accepts flags before the positional', () => {
    const a = parseScanArgs(['--quiet', 'w.csv']);
    expect(a.verbosity).toBe('off');
    expect(a.csvPath).toBe(resolve(cwd(), 'w.csv'));
  });

  it('last --out wins when repeated', () => {
    expect(parseScanArgs(['w.csv', '--out=a', '--out=b']).outBase).toBe(resolve(cwd(), 'b'));
  });

  it('keeps a path containing spaces intact', () => {
    expect(parseScanArgs(['w.csv', '--out', 'my reports/x']).outBase).toBe(
      resolve(cwd(), 'my reports/x')
    );
  });

  it('a CSV without the .csv suffix still yields a sane outBase', () => {
    expect(parseScanArgs(['wallets']).outBase).toBe(join(cwd(), 'out', 'wallets'));
  });

  it('combines every flag at once without interference', () => {
    const a = parseScanArgs([
      'w.csv',
      '--out',
      'o/run',
      '--thresholds=35:65',
      '--explain',
      '--no-resume',
      '--keep-state',
      '--allow-partial',
    ]);
    expect(a).toEqual({
      csvPath: resolve(cwd(), 'w.csv'),
      outBase: resolve(cwd(), 'o/run'),
      verbosity: 'explanatory',
      thresholds: { high: 35, clean: 65 },
      resume: 'never',
      keepState: true,
      allowPartial: true,
    });
  });
});

describe('resumeCommand', () => {
  it('repeats what was typed and pins the output path', () => {
    expect(resumeCommand(['scan', 'w.csv', '--threshold=40'], '/x/out/w')).toBe(
      'huma scan --out=/x/out/w w.csv --threshold=40'
    );
    expect(resumeCommand(['w.csv', '--out', 'r'], '/x/r')).toBe('huma scan w.csv --out r');
  });

  it('drops --no-resume, which would throw the progress away', () => {
    expect(resumeCommand(['w.csv', '--out=r', '--no-resume'], '/x/r')).toBe(
      'huma scan w.csv --out=r'
    );
  });

  it('quotes a path that a shell would split or run', () => {
    expect(resumeCommand(["my list's $(x).csv", '--out=r'], '/x/r')).toBe(
      "huma scan 'my list'\\''s $(x).csv' --out=r"
    );
  });
});
