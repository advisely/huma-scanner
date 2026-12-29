// Terminal UI helpers — ANSI colors, box drawing, status icons.
// Auto-disables colors when not a TTY or when NO_COLOR is set.
// Truecolor (24-bit) for the brand pulse-green; falls back gracefully.

import { plain } from './text.js';

const useColor =
  !process.env.NO_COLOR &&
  process.env.TERM !== 'dumb' &&
  (process.env.FORCE_COLOR === '1' ||
    process.env.FORCE_COLOR === '2' ||
    process.env.FORCE_COLOR === '3' ||
    process.stdout.isTTY === true ||
    process.stderr.isTTY === true);

const wrap = (code: string, str: string): string => (useColor ? `\x1b[${code}m${str}\x1b[0m` : str);

// Foreground colors
export const c = {
  // Brand
  pulse: (s: string) => wrap('38;2;15;164;110', s), // #0FA46E
  pulseBright: (s: string) => wrap('38;2;20;196;133', s), // #14C485
  // Semantic
  red: (s: string) => wrap('38;2;220;38;38', s),
  redSoft: (s: string) => wrap('38;2;252;165;165', s),
  amber: (s: string) => wrap('38;2;245;158;11', s),
  amberSoft: (s: string) => wrap('38;2;252;211;77', s),
  // Neutrals
  text: (s: string) => wrap('38;2;250;250;250', s),
  text2: (s: string) => wrap('38;2;212;212;216', s),
  text3: (s: string) => wrap('38;2;161;161;170', s),
  text4: (s: string) => wrap('38;2;113;113;122', s),
  // Style modifiers
  bold: (s: string) => wrap('1', s),
  dim: (s: string) => wrap('2', s),
  italic: (s: string) => wrap('3', s),
  underline: (s: string) => wrap('4', s),
};

// Status icons (always-on Unicode — Claude Code uses these too)
export const icon = {
  pending: c.text3('●'),
  ok: c.pulseBright('✓'),
  fail: c.red('✗'),
  warn: c.amber('⚠'),
  arrow: c.text3('▸'),
  bullet: c.text4('·'),
  contract: '🤖',
  high: '🔴',
  mid: '🟡',
  clean: '🟢',
};

// Box-drawing characters for framed sections
const box = {
  tl: '╭',
  tr: '╮',
  bl: '╰',
  br: '╯',
  h: '─',
  v: '│',
};

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escape sequences requires the literal ESC (\x1b) control character — that is the whole point of the pattern.
const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');

// Visible width of a string (ignores ANSI; counts emoji as ~2 cells)
function vwidth(s: string): number {
  const plain = stripAnsi(s);
  let w = 0;
  for (const ch of plain) {
    const code = ch.codePointAt(0) ?? 0;
    // Emoji + symbols rendered as double-width in most terminals
    if ((code >= 0x1f300 && code <= 0x1faff) || (code >= 0x2600 && code <= 0x27bf)) {
      w += 2;
    } else if (code < 0x80) {
      w += 1;
    } else {
      w += 1; // best-effort for other unicode
    }
  }
  return w;
}

const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - vwidth(s)));

const DEFAULT_WIDTH = 64;

export function header(title: string, subtitle?: string, width = DEFAULT_WIDTH): void {
  const inner = width - 2;
  const top = box.tl + box.h.repeat(inner) + box.tr;
  const bottom = box.bl + box.h.repeat(inner) + box.br;
  const titleLine = `  ${c.bold(c.pulseBright(title))}${subtitle ? c.text3(`  ${subtitle}`) : ''}`;
  console.error(c.text3(top));
  console.error(c.text3(box.v) + pad(titleLine, inner) + c.text3(box.v));
  console.error(c.text3(bottom));
}

export function section(title: string): void {
  console.error('');
  console.error(`  ${icon.arrow} ${c.bold(c.text(title))}`);
}

export function step(
  status: 'ok' | 'fail' | 'warn' | 'pending',
  message: string,
  meta?: string
): void {
  const sym =
    status === 'ok'
      ? icon.ok
      : status === 'fail'
        ? icon.fail
        : status === 'warn'
          ? icon.warn
          : icon.pending;
  const metaStr = meta ? `  ${c.dim(c.text3(plain(meta)))}` : '';
  console.error(`    ${sym} ${c.text2(plain(message))}${metaStr}`);
}

export function bullet(message: string): void {
  console.error(`    ${icon.bullet} ${c.text3(plain(message))}`);
}

export function note(message: string): void {
  console.error(`      ${c.dim(c.text3(plain(message)))}`);
}

export function summary(
  rows: Array<{
    icon: string;
    label: string;
    count: number;
    color?: 'red' | 'amber' | 'pulse' | 'text3';
  }>
): void {
  for (const r of rows) {
    const colorFn =
      r.color === 'red'
        ? c.redSoft
        : r.color === 'amber'
          ? c.amberSoft
          : r.color === 'pulse'
            ? c.pulseBright
            : c.text3;
    const num = colorFn(c.bold(String(r.count).padStart(4)));
    console.error(`    ${r.icon}  ${pad(c.text2(r.label), 16)}${num}`);
  }
}

export function kv(key: string, value: string, status: 'ok' | 'warn' | 'fail' = 'ok'): void {
  const sym = status === 'ok' ? icon.ok : status === 'warn' ? icon.warn : icon.fail;
  console.error(`    ${sym} ${c.text2(pad(key, 24))} ${c.text3(plain(value))}`);
}

export function fail(message: string, hint?: string): void {
  console.error('');
  console.error(`  ${icon.fail} ${c.bold(c.red('Error'))}  ${c.text(plain(message))}`);
  // Line breaks in a hint are ours; anything else that moves the cursor is not.
  for (const line of hint?.split('\n') ?? []) {
    console.error(`      ${c.dim(c.text3(plain(line.trimStart())))}`);
  }
  console.error('');
}

export function done(message: string): void {
  console.error('');
  console.error(`  ${icon.ok} ${c.bold(c.pulseBright(plain(message)))}`);
  console.error('');
}

// ─────────────────────── Motion primitives ───────────────────────
//
// Hand-rolled: zero runtime dependencies is a project constraint, so no ora /
// cli-progress / ink. Everything below is ANSI escapes on stderr.
//
// Why this exists: a 2,000-wallet scan takes ~90 minutes at ~2.7s/wallet, and a
// single Solana wallet can spend 6-15s inside one sequential RPC loop. Without
// motion the terminal is indistinguishable from a hang — which is exactly when
// an operator kills a job that was working fine.

/** 10 frames @ 100ms = one revolution/sec. Calm, reads as machinery. */
export const SPINNER_BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
/** Fallback when the locale is not UTF-8. */
export const SPINNER_ASCII = ['|', '/', '-', '\\'];

const BAR_FULL = '█';
const BAR_EMPTY = '░';
const BAR_FULL_ASCII = '#';
const BAR_EMPTY_ASCII = '-';

/** DEC 2026 synchronized output — terminals that know it paint a frame
 *  atomically, which is the single biggest anti-flicker win available with no
 *  dependency. Terminals that don't know it ignore the private mode. */
const SYNC_ON = '\x1b[?2026h';
const SYNC_OFF = '\x1b[?2026l';
const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';

export const isUtf8 = (): boolean =>
  /UTF-?8/i.test(process.env.LC_ALL ?? process.env.LC_CTYPE ?? process.env.LANG ?? '');

export const termWidth = (): number => process.stderr.columns ?? 80;

/** Truncate to `n` VISIBLE cells, ANSI-aware. A line that wraps desynchronizes
 *  every subsequent cursor-up and smears the region for the rest of the run, so
 *  this is load-bearing, not cosmetic. */
export function truncate(s: string, n: number): string {
  if (vwidth(s) <= n) return s;
  let out = '';
  let w = 0;
  // Walk the raw string so escape sequences are preserved intact.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escape sequences requires the literal ESC (\x1b) control character — that is the whole point of the pattern.
  const re = /(\x1b\[[0-9;]*m)|([\s\S])/g;
  let m: RegExpExecArray | null;
  while (true) {
    m = re.exec(s);
    if (!m) break;
    if (m[1]) {
      out += m[1];
      continue;
    }
    const ch = m[2]!;
    const cw = vwidth(ch);
    if (w + cw > n - 1) break;
    out += ch;
    w += cw;
  }
  return `${out}…\x1b[0m`;
}

/** Middle-ellipsis for addresses: 0x8f2ac1…41d */
export function ellipsize(s: string, n: number): string {
  if (s.length <= n) return s;
  if (n <= 3) return s.slice(0, n);
  const head = Math.ceil((n - 1) * 0.65);
  const tail = n - 1 - head;
  return `${s.slice(0, head)}…${s.slice(s.length - tail)}`;
}

export function bar(frac: number, cells: number): string {
  const ascii = !isUtf8();
  const full = ascii ? BAR_FULL_ASCII : BAR_FULL;
  const empty = ascii ? BAR_EMPTY_ASCII : BAR_EMPTY;
  // Number.isFinite guard first: Math.min(1, NaN) is NaN, and repeat(NaN)
  // silently yields '' — an empty bar instead of a clamped one.
  const clamped = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0;
  const filled = Math.round(clamped * cells);
  return full.repeat(filled) + empty.repeat(Math.max(0, cells - filled));
}

/** `~28m`, `~1h 12m`, `<1m` — coarse on purpose so it stops twitching. */
export function humanizeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
  if (s >= 600) return `${Math.round(s / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

/**
 * A fixed block of lines at the bottom of the terminal, repainted in place.
 *
 * Contract:
 *  - stderr only; stdout stays clean for data (reports, --json, completions).
 *  - One write() per frame, wrapped in synchronized-output, to avoid tearing.
 *  - Never clears the screen and never uses the alternate buffer: scrollback is
 *    the audit trail people paste into tickets.
 *  - `log()` prints ABOVE the block so warnings keep their normal place.
 *  - The screen is only a view; scan progress remains recoverable from
 *    .scan-state.ndjson on disk.
 */
export class LiveRegion {
  private drawn = 0;
  private timer: NodeJS.Timeout | null = null;
  private frame = 0;
  private lines: string[] = [];
  private stopped = false;
  private readonly spinner: string[];
  private onResize = () => this.paint(this.lines);

  constructor(
    private readonly render: (spinnerFrame: string) => string[],
    private readonly intervalMs = 100
  ) {
    this.spinner = isUtf8() ? SPINNER_BRAILLE : SPINNER_ASCII;
  }

  /** Animation is opt-out in every environment where it would be wrong. */
  static enabled(verbosity: string): boolean {
    return (
      process.stderr.isTTY === true &&
      verbosity !== 'off' &&
      !process.env.HUMA_NO_ANIM &&
      !process.env.CI &&
      process.env.TERM !== 'dumb'
    );
  }

  start(): void {
    if (this.timer || this.stopped) return;
    process.stderr.write(HIDE_CURSOR);
    process.stderr.on('resize', this.onResize);
    this.tick();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    // Never let the animation hold the process open — scan.ts calls
    // process.exit() on several paths.
    this.timer.unref();
  }

  private tick(): void {
    if (this.stopped) return;
    this.frame = (this.frame + 1) % this.spinner.length;
    this.paint(this.render(this.spinner[this.frame]!));
  }

  private paint(lines: string[]): void {
    if (this.stopped) return;
    const cols = termWidth();
    let out = SYNC_ON;
    if (this.drawn > 0) out += `\x1b[${this.drawn}A`;
    for (const l of lines) out += `\r\x1b[2K${truncate(l, cols - 1)}\n`;
    if (this.drawn > lines.length) {
      for (let i = lines.length; i < this.drawn; i++) out += '\r\x1b[2K\n';
      out += `\x1b[${this.drawn - lines.length}A`;
    }
    this.lines = lines;
    this.drawn = lines.length;
    process.stderr.write(out + SYNC_OFF);
  }

  /** Emit a permanent line above the live block. */
  log(text: string): void {
    if (this.stopped) {
      process.stderr.write(`${text}\n`);
      return;
    }
    let out = SYNC_ON;
    if (this.drawn > 0) out += `\x1b[${this.drawn}A\r\x1b[J`;
    out += `${text}\n`;
    this.drawn = 0;
    process.stderr.write(out + SYNC_OFF);
    this.paint(this.lines);
  }

  /** Erase the block and restore the cursor. Safe to call repeatedly. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    process.stderr.off('resize', this.onResize);
    let out = '';
    if (this.drawn > 0) out += `\x1b[${this.drawn}A\r\x1b[J`;
    this.drawn = 0;
    process.stderr.write(out + SHOW_CURSOR);
  }
}

/**
 * Blended throughput + ETA.
 *
 * Recent-weighted (0.7) so a rate-limit slowdown shows up quickly, with an
 * overall-rate floor (0.3) so it doesn't whipsaw. Reports `null` until there is
 * enough signal — an ETA that opens at "4h" and settles at "28m" destroys trust
 * in every other number on screen.
 */
export class RateEstimator {
  private readonly stamps: number[] = [];
  private readonly start = Date.now();
  constructor(
    private readonly window = 50,
    private readonly minSamples = 10,
    private readonly minMs = 30_000
  ) {}

  mark(): void {
    this.stamps.push(Date.now());
    if (this.stamps.length > this.window) this.stamps.shift();
  }

  /** Completions per millisecond, or null when not yet trustworthy. */
  rate(done: number): number | null {
    const elapsed = Date.now() - this.start;
    if (done < this.minSamples && elapsed < this.minMs) return null;
    if (this.stamps.length < 2) return null;
    const span = this.stamps[this.stamps.length - 1]! - this.stamps[0]!;
    const recent = span > 0 ? (this.stamps.length - 1) / span : 0;
    const overall = elapsed > 0 ? done / elapsed : 0;
    const blended = 0.7 * recent + 0.3 * overall;
    return blended > 0 ? blended : null;
  }

  perMinute(done: number): string {
    const r = this.rate(done);
    if (r === null) return '—';
    const pm = r * 60_000;
    return pm < 10 ? pm.toFixed(1) : String(Math.round(pm));
  }

  etaMs(done: number, total: number): number | null {
    const r = this.rate(done);
    if (r === null || r <= 0) return null;
    return (total - done) / r;
  }

  elapsedMs(): number {
    return Date.now() - this.start;
  }
}

// ─────────────────────── RPC cost estimation ───────────────────────
//
// Free-tier quotas are the real ceiling on this tool.
// Telling an operator the price BEFORE a 90-minute scan is far kinder than
// letting them discover it 40 minutes in when the quota runs dry.

/** Measured: ~900K Alchemy CU for a 2,000-wallet pass. */
export const CU_PER_EVM_WALLET = 450;
/** Alchemy free tier, compute units per month. */
export const ALCHEMY_FREE_CU = 30_000_000;
/** probeSolana issues up to 32 sequential calls per wallet (providers.ts). */
export const HELIUS_CALLS_PER_SOLANA_WALLET = 32;
/** Helius free tier, credits per month. */
export const HELIUS_FREE_CREDITS = 1_000_000;

export interface CostEstimate {
  evmWallets: number;
  solanaWallets: number;
  evmCu: number;
  solanaCredits: number;
  evmPctOfFree: number;
  solanaPctOfFree: number;
  overFreeTier: boolean;
}

export function estimateScanCost(evmWallets: number, solanaWallets: number): CostEstimate {
  const evmCu = evmWallets * CU_PER_EVM_WALLET;
  const solanaCredits = solanaWallets * HELIUS_CALLS_PER_SOLANA_WALLET;
  const evmPctOfFree = (evmCu / ALCHEMY_FREE_CU) * 100;
  const solanaPctOfFree = (solanaCredits / HELIUS_FREE_CREDITS) * 100;
  return {
    evmWallets,
    solanaWallets,
    evmCu,
    solanaCredits,
    evmPctOfFree,
    solanaPctOfFree,
    overFreeTier: evmPctOfFree > 100 || solanaPctOfFree > 100,
  };
}

/** Compact human form: 1.2M, 900K, 450. */
export function compactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(Math.round(n));
}
