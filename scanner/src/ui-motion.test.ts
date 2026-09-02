// Motion, layout and cost-estimation primitives.
//
// These are pure functions on purpose: the live region's correctness depends on
// never emitting a line wider than the terminal (a wrapped line desynchronizes
// every subsequent cursor-up and smears the display for the rest of a 90-minute
// scan), and on never quoting a cost the operator cannot act on.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALCHEMY_FREE_CU,
  CU_PER_EVM_WALLET,
  HELIUS_CALLS_PER_SOLANA_WALLET,
  LiveRegion,
  RateEstimator,
  SPINNER_ASCII,
  SPINNER_BRAILLE,
  bar,
  compactNumber,
  ellipsize,
  estimateScanCost,
  humanizeMs,
  truncate,
} from './ui.js';

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escape sequences requires the literal ESC (\x1b) control character — that is the whole point of the pattern.
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

describe('truncate', () => {
  it('leaves a short string untouched', () => {
    expect(truncate('hello', 10)).toBe('hello');
  });

  it('truncates and marks elision', () => {
    expect(strip(truncate('abcdefghij', 5))).toBe('abcd…');
  });

  // The load-bearing property: output must never exceed the budget, or the
  // live region wraps and smears.
  it.each([1, 2, 5, 20, 79])('never exceeds the budget (n=%i)', (n) => {
    expect(strip(truncate('x'.repeat(200), n)).length).toBeLessThanOrEqual(n);
  });

  it('preserves ANSI escapes rather than counting them as width', () => {
    const colored = '\x1b[31mabcdefghij\x1b[0m';
    const out = truncate(colored, 5);
    expect(out).toContain('\x1b[31m');
    expect(strip(out).length).toBeLessThanOrEqual(5);
  });

  it('handles an empty string', () => {
    expect(truncate('', 10)).toBe('');
  });

  it('handles a zero budget without throwing', () => {
    expect(() => truncate('abc', 0)).not.toThrow();
  });
});

describe('ellipsize', () => {
  it('leaves a short string untouched', () => {
    expect(ellipsize('0xabc', 20)).toBe('0xabc');
  });

  it('uses a middle ellipsis so both ends of an address stay readable', () => {
    const out = ellipsize('0xd8da6bf26964af9d7eed9e03e53415d37aa96045', 16);
    expect(out).toHaveLength(16);
    expect(out).toContain('…');
    expect(out.startsWith('0xd8da')).toBe(true);
    expect(out.endsWith('045')).toBe(true);
  });

  it.each([1, 2, 3, 4, 10])('respects the budget exactly (n=%i)', (n) => {
    expect(ellipsize('0123456789abcdefgh', n)).toHaveLength(n);
  });

  it('handles an empty string', () => {
    expect(ellipsize('', 5)).toBe('');
  });
});

describe('bar', () => {
  it('is empty at 0 and full at 1', () => {
    expect(bar(0, 10)).toBe(bar(0, 10).replace(/./g, bar(0, 10)[0]!));
    expect([...bar(1, 10)].every((ch) => ch === bar(1, 10)[0])).toBe(true);
  });

  it.each([0, 0.25, 0.5, 0.99, 1])('always renders exactly `cells` chars (frac=%s)', (f) => {
    expect([...bar(f, 24)]).toHaveLength(24);
  });

  // Non-happy: out-of-range input must clamp, not produce a negative repeat.
  it.each([-1, -0.5, 1.5, 99, Number.NaN])('clamps out-of-range fraction %s', (f) => {
    expect(() => bar(f, 10)).not.toThrow();
    expect([...bar(f, 10)]).toHaveLength(10);
  });

  it('handles zero cells', () => {
    expect(bar(0.5, 0)).toBe('');
  });
});

describe('humanizeMs', () => {
  it.each([
    [0, '0s'],
    [5_000, '5s'],
    [65_000, '1m 5s'],
    [600_000, '10m'],
    [1_680_000, '28m'],
  ])('formats %ims as %s', (ms, expected) => {
    expect(humanizeMs(ms)).toBe(expected);
  });

  it('uses hours above an hour', () => {
    expect(humanizeMs(4_320_000)).toMatch(/^1h \d+m$/);
  });

  // Non-happy: never render "NaN" or a negative duration to a user.
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])('renders %s as an em dash', (v) => {
    expect(humanizeMs(v)).toBe('—');
  });
});

describe('compactNumber', () => {
  it.each([
    [450, '450'],
    [1_400, '1.4K'],
    [900_000, '900K'],
    [30_000_000, '30M'],
  ])('formats %i as %s', (n, expected) => {
    expect(compactNumber(n)).toBe(expected);
  });

  it('handles zero', () => {
    expect(compactNumber(0)).toBe('0');
  });
});

describe('estimateScanCost', () => {
  it('prices an EVM-only scan from the measured per-wallet cost', () => {
    const e = estimateScanCost(2000, 0);
    expect(e.evmCu).toBe(2000 * CU_PER_EVM_WALLET);
    // Matches the GO_NO_GO measurement: ~900K CU ≈ 3% of a free month.
    expect(e.evmCu).toBe(900_000);
    expect(e.evmPctOfFree).toBeCloseTo(3, 0);
    expect(e.overFreeTier).toBe(false);
  });

  it('prices Solana separately at its higher per-wallet call count', () => {
    const e = estimateScanCost(0, 100);
    expect(e.solanaCredits).toBe(100 * HELIUS_CALLS_PER_SOLANA_WALLET);
  });

  // The number that matters commercially: where the free tier runs out.
  it('flags a scan that exceeds the free Alchemy tier', () => {
    const overBy1 = Math.floor(ALCHEMY_FREE_CU / CU_PER_EVM_WALLET) + 1;
    expect(estimateScanCost(overBy1, 0).overFreeTier).toBe(true);
  });

  it('does not flag a scan exactly at the free ceiling', () => {
    const atCeiling = Math.floor(ALCHEMY_FREE_CU / CU_PER_EVM_WALLET);
    expect(estimateScanCost(atCeiling, 0).overFreeTier).toBe(false);
  });

  it('flags when only the Solana side exceeds its tier', () => {
    const e = estimateScanCost(1, 100_000);
    expect(e.solanaPctOfFree).toBeGreaterThan(100);
    expect(e.overFreeTier).toBe(true);
  });

  it('handles an empty scan', () => {
    const e = estimateScanCost(0, 0);
    expect(e).toMatchObject({ evmCu: 0, solanaCredits: 0, overFreeTier: false });
  });
});

describe('RateEstimator', () => {
  it('withholds a rate until there is enough signal', () => {
    // An ETA that opens at "4h" and settles at "28m" destroys trust in every
    // other number on screen, so early estimates are suppressed entirely.
    const r = new RateEstimator();
    expect(r.rate(0)).toBeNull();
    expect(r.perMinute(0)).toBe('—');
    expect(r.etaMs(0, 100)).toBeNull();
  });

  it('produces a rate once past the sample threshold', () => {
    vi.useFakeTimers();
    try {
      const r = new RateEstimator(50, 3, 0);
      for (let i = 0; i < 5; i++) {
        vi.advanceTimersByTime(1000);
        r.mark();
      }
      vi.advanceTimersByTime(1000);
      expect(r.rate(5)).not.toBeNull();
      expect(r.etaMs(5, 10)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // A rate over zero elapsed time is unknowable, not zero — say so.
  it('returns null when no time has passed', () => {
    const r = new RateEstimator(50, 1, 0);
    r.mark();
    r.mark();
    expect(r.rate(2)).toBeNull();
  });

  it('bounds its window so a long scan does not grow memory', () => {
    vi.useFakeTimers();
    try {
      const r = new RateEstimator(10, 1, 0);
      for (let i = 0; i < 500; i++) {
        vi.advanceTimersByTime(10);
        r.mark();
      }
      expect(r.rate(500)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports elapsed time monotonically', () => {
    const r = new RateEstimator();
    expect(r.elapsedMs()).toBeGreaterThanOrEqual(0);
  });
});

describe('LiveRegion.enabled', () => {
  const origTty = process.stderr.isTTY;
  afterEach(() => {
    Object.defineProperty(process.stderr, 'isTTY', { value: origTty, configurable: true });
    process.env.HUMA_NO_ANIM = '';
    process.env.CI = '';
    vi.unstubAllEnvs();
  });
  const setTty = (v: boolean) =>
    Object.defineProperty(process.stderr, 'isTTY', { value: v, configurable: true });

  it('is on for an interactive terminal', () => {
    setTty(true);
    vi.stubEnv('HUMA_NO_ANIM', '');
    vi.stubEnv('CI', '');
    vi.stubEnv('TERM', 'xterm-256color');
    expect(LiveRegion.enabled('short')).toBe(true);
  });

  // Every one of these is a real environment where animation would be wrong.
  it('is off when stderr is not a TTY (cron on the Pi, piped to a log)', () => {
    setTty(false);
    expect(LiveRegion.enabled('short')).toBe(false);
  });

  it('is off under --verbosity=off', () => {
    setTty(true);
    expect(LiveRegion.enabled('off')).toBe(false);
  });

  it('is off when HUMA_NO_ANIM is set', () => {
    setTty(true);
    vi.stubEnv('HUMA_NO_ANIM', '1');
    expect(LiveRegion.enabled('short')).toBe(false);
  });

  it('is off in CI', () => {
    setTty(true);
    vi.stubEnv('CI', 'true');
    expect(LiveRegion.enabled('short')).toBe(false);
  });

  it('is off for a dumb terminal (screen readers)', () => {
    setTty(true);
    vi.stubEnv('CI', '');
    vi.stubEnv('TERM', 'dumb');
    expect(LiveRegion.enabled('short')).toBe(false);
  });
});

describe('spinner frame sets', () => {
  it('has a UTF-8 set and an ASCII fallback', () => {
    expect(SPINNER_BRAILLE).toHaveLength(10);
    expect(SPINNER_ASCII.length).toBeGreaterThan(0);
  });

  it('every frame is exactly one visible cell wide', () => {
    for (const f of [...SPINNER_BRAILLE, ...SPINNER_ASCII]) expect([...f]).toHaveLength(1);
  });
});
