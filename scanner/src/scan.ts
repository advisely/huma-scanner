#!/usr/bin/env node
// HUMA scanner CLI entry.
//
// Usage (when installed globally as `huma`):
//   huma scan wallets.csv
//   huma scan wallets.csv --out=reports/my-report
//   huma --version
//   huma --help
//
// Usage (in-repo dev):
//   pnpm scan examples/sample-wallets.csv
//
// Reads a CSV with columns: address, chain (evm|solana), label (optional).
// Outputs <basename>.json (signed) and <basename>.md and <basename>.html alongside.
//
// Path resolution: .env, data/sybil-corpus.csv, and output paths all resolve from
// the current working directory first, falling back to the scanner install dir for
// example files only. This means you can run `huma scan` from any project root.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ArgError, SCAN_ARG_SPEC, classifyFirstArg, parseArgs as parseArgv } from './args.js';
import { bandOf, bandRanges, groupByBand, reportWarnings } from './bands.js';
import { exposureByBand, topClusters } from './clusters.js';
import { SUBCOMMANDS, runCompletions } from './completions.js';
import { type Corpus, findUnlabeledChains, loadCorpus } from './corpus.js';
import { type WalletList, mergeResolved, parseWalletCsv } from './csv.js';
import { runDiff } from './diff-cmd.js';
import { runDoctor } from './doctor.js';
import { loadEnvFile } from './env-file.js';
import { loadExchanges } from './exchanges.js';
import { explainWallet } from './explain.js';
import {
  type DroppedWallet,
  exportClustersCsv,
  exportDroppedCsv,
  exportFeedbackTemplate,
  splitByBand,
} from './exports.js';
import { type ProbedWallet, type WalletInput, computeFeatures, hasNoHistory } from './features.js';
import { runFeedback } from './feedback.js';
import { runInit } from './init.js';
import { isSystemicFailure, networkOf, probe, walletKey } from './providers.js';
import { renderHtml } from './render-html.js';
import { renderJson, renderMarkdown } from './report.js';
import {
  appendFailed,
  appendProbed,
  beginState,
  clearState,
  fingerprintInput,
  loadState,
  matchesInput,
  remainingWallets,
  resumeState,
  setAside,
  stateFilePath,
} from './scan-state.js';
import {
  DEFAULT_THRESHOLDS,
  type ScanReport,
  type ScoreThresholds,
  scoreWallet,
  signReport,
} from './score-and-sign.js';
import { CsvError, plain } from './text.js';
import {
  LiveRegion,
  RateEstimator,
  bar,
  bullet,
  c,
  compactNumber,
  done,
  ellipsize,
  estimateScanCost,
  fail,
  header,
  humanizeMs,
  icon,
  kv,
  note,
  section,
  step,
  summary,
  termWidth,
} from './ui.js';
import { runUpdateCommand } from './update.js';
import { runVerify } from './verify-cmd.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Walk up from this file to find the package.json — works for both src/ (dev,
// 1 level) and dist/src/ (built, 2 levels) layouts without hardcoding depth.
function findPackageRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start; // give up — use start dir as fallback
}
const PACKAGE_ROOT = findPackageRoot(__dirname);

// Read version from package.json so it never drifts from the npm-published version.
function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
const VERSION = readPackageVersion();
// Bumped from v0.3 on 2026-09-01. The CEX shared-exit branch was reweighted to
// the 25% it always claimed (it had been `count * 1` against a log curve, which
// exceeded 25% from n=4 and saturated the cap by n=10). That branch fired on 0 of
// 1,986 wallets in the hard-negative eval, so no published figure moves — but it
// CAN move a score on a cohort that does share CEX exits, and a signed report's
// version string has to track behavior, not just headline numbers. Two reports
// carrying the same version must have been produced by the same scorer.
const ALGORITHM_VERSION = 'wallet-graph-v0.3.1';

type Verbosity = 'off' | 'short' | 'explanatory';

function printHelp(): void {
  const H = (s: string) => c.bold(c.pulseBright(s));
  const K = (s: string) => c.bold(c.text(s));
  const V = (s: string) => c.text2(s);
  const D = (s: string) => c.dim(c.text3(s));
  process.stdout.write(`
  ${H('huma')} ${c.text3(`v${VERSION}`)}  ${D('signed sybil-risk scoring for wallets')}

  ${H('USAGE')}
    ${K('huma init')}                              ${D('one-time interactive setup (creates .env)')}
    ${K('huma scan')} ${V('<wallets.csv>')} ${D('[options]')}
    ${K('cat list.csv | huma scan -')}             ${D('(read CSV from stdin)')}
    ${K('huma verify')} ${V('<report.json>')} ${D('[--public-key=<b64>]')}
    ${K('huma update')} ${D('[--check]')}
    ${K('huma')} ${V('--version')}
    ${K('huma')} ${V('--help')}

  ${H('COMMANDS')}
    ${V('init')}              ${D('Interactive first-run: API keys + signing keypair → ./.env')}
    ${V('scan')}              ${D('Score a CSV of wallet addresses, write signed report + CSVs')}
    ${V('verify')}            ${D('Verify the Ed25519 signature on a signed report')}
    ${V('diff')}              ${D('Compare two signed reports — show band changes + new/removed wallets')}
    ${V('feedback')}          ${D('Append post-scan ground-truth outcomes — feeds the flywheel')}
    ${V('doctor')}            ${D('Env health check (API keys, RPC reach, corpus, signing key)')}
    ${V('completions')}       ${D('Emit shell completion script (bash|zsh|fish)')}
    ${V('update')}            ${D('Check npm for a newer version, install it')}

  ${H('ARGUMENTS')}
    ${V('<wallets.csv>')}     ${D('CSV with columns: address, chain (evm|solana), label, allocation_usd, allocation_tokens (label + allocations optional)')}
                      ${D('Address may be a 0x hex address OR an ENS name (vitalik.eth) — resolved on mainnet at scan time')}
    ${V('-')}                 ${D('Read CSV from stdin (lets you pipe / paste)')}

  ${H('OPTIONS')}
    ${V('--out=<path>')}      ${D('Output basename. Default: ./out/<csv-basename>')}
                      ${D('Files: .json (signed), .md, .html, .high-risk.csv, .review.csv,')}
                      ${D('       .clean.csv, .contracts.csv, .clusters.csv, .feedback-template.csv')}
    ${V('--threshold=<N>')}   ${D(`Override the "high risk" cutoff (default ${DEFAULT_THRESHOLDS.high}). Wallets below N → exclude.`)}
    ${V('--thresholds=H:C')}  ${D(`Override both bands (default ${DEFAULT_THRESHOLDS.high}:${DEFAULT_THRESHOLDS.clean})`)}
    ${V('--verbosity=<m>')}   ${D('off | short (default) | explanatory')}
    ${V('--explain')}         ${D('Alias for --verbosity=explanatory — per-wallet plain-English notes')}
    ${V('--quiet')}           ${D('Alias for --verbosity=off — only prints the JSON path on stdout')}
    ${V('--no-resume')}       ${D('Move any prior scan-state file aside; start fresh (default: auto-resume)')}
    ${V('--allow-partial')}   ${D('Sign a report even when some wallets could not be read (default: exit 3)')}
    ${V('--keep-state')}      ${D('Keep the probe cache after a successful scan, so re-scoring the same')}
                      ${D('cohort needs no further RPC calls (default: deleted on success)')}
    ${V('--public-key=<b64>')} ${D('(verify) Override the public key used to check the signature')}
    ${V('--check')}           ${D('(update) Only check — do not actually install')}

  ${H('ENVIRONMENT')}
    ${D('Reads .env from cwd first, then from the install dir. Required:')}
    ${V('ALCHEMY_API_KEY')}               ${D('https://dashboard.alchemy.com (free tier)')}
    ${V('HELIUS_API_KEY')}                ${D('https://dashboard.helius.dev (free tier)')}
    ${V('HUMA_SIGNING_PRIVATE_KEY_B64')}  ${D('local POC keypair — see .env.example')}
    ${V('HUMA_PUBLIC_KEY_ID')}            ${D("short label (e.g. 'huma_pk_poc_local')")}

  ${H('CORPUS')}
    ${D('Looks for ./data/sybil-corpus.csv in cwd, then in the install dir.')}
    ${D('When absent, cluster_overlap is disabled. Seed with:')}
    ${K('  huma-fetch-corpus')}

  ${H('EXIT CODES')}
    ${V('0')}  ${D('success (huma verify: signature valid; huma diff: regardless of changes)')}
    ${V('1')}  ${D('fatal error (missing env, file not found)')}
    ${V('2')}  ${D('validation error (bad args, bad CSV) or signature INVALID (verify/diff)')}
    ${V('3')}  ${D('scan incomplete: some wallets could not be read. Run it again to resume')}
    ${D('huma doctor: 0 = healthy or warnings only, 1 = at least one failure')}

  ${H('DOCS')}    ${c.text3(c.underline('https://github.com/advisely/huma-scanner'))}

`);
}

export interface ParsedScanArgs {
  csvPath: string;
  outBase: string;
  verbosity: Verbosity;
  thresholds: ScoreThresholds;
  resume: 'auto' | 'never';
  /** Keep the probe cache (`.scan-state.ndjson`) after a successful scan. */
  keepState: boolean;
  /** Sign a report although some wallets could not be read. */
  allowPartial: boolean;
}

/**
 * True when a boolean flag was supplied.
 *
 * `args.ts` sets boolean flags to the boolean `true`. The inline parser this
 * replaced returned the STRING 'true' (`v ?? 'true'`), and the comparison sites
 * here were not updated with it — so `--quiet`, `--explain`, `--explanatory`
 * and `--no-resume` all silently did nothing, with no error and a green suite,
 * because nothing tested this function. A check that did
 * not run looks identical to a check that passed.
 */
function isSet(v: string | true | undefined): boolean {
  return v === true || v === 'true';
}

/**
 * `--threshold=N` moves the exclude cut, `--thresholds=H:C` sets both. A value that
 * cannot be used stops the scan: running with the defaults instead would hand the
 * operator bands they did not ask for.
 */
function parseThresholds(flags: Record<string, string | true>): ScoreThresholds {
  const refuse = (message: string, hint: string): never => {
    fail(message, hint);
    process.exit(2);
  };
  const { threshold, thresholds } = flags;
  if (threshold !== undefined && thresholds !== undefined) {
    return refuse('Use --threshold or --thresholds, not both', '--thresholds=H:C sets both cuts.');
  }
  if (typeof threshold === 'string') {
    const high = /^\d+(\.\d+)?$/.test(threshold) ? Number(threshold) : Number.NaN;
    if (!(high <= 100)) {
      return refuse(`Invalid --threshold: ${threshold}`, 'Must be a number from 0 to 100.');
    }
    if (high > DEFAULT_THRESHOLDS.clean) {
      return refuse(
        `--threshold=${threshold} is above the clean cut (${DEFAULT_THRESHOLDS.clean})`,
        `Set both cuts instead, for example --thresholds=${threshold}:${threshold}`
      );
    }
    return { ...DEFAULT_THRESHOLDS, high };
  }
  if (typeof thresholds === 'string') {
    const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(thresholds);
    const high = Number(m?.[1]);
    const clean = Number(m?.[2]);
    if (!(high <= clean && clean <= 100)) {
      return refuse(
        `Invalid --thresholds: ${thresholds}`,
        'Must be H:C with 0 ≤ H ≤ C ≤ 100, for example --thresholds=35:65'
      );
    }
    return { high, clean };
  }
  return { ...DEFAULT_THRESHOLDS };
}

export function parseScanArgs(argv: string[]): ParsedScanArgs {
  // Handle top-level flags first
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    process.exit(0);
  }
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`huma v${VERSION}\n`);
    process.exit(0);
  }

  // Drop a leading `scan` subcommand if present, so both `huma scan foo.csv`
  // and `huma foo.csv` work.
  const normalized = argv[0] === 'scan' ? argv.slice(1) : argv;

  // Parsed against a declared flag spec (src/args.ts). The previous inline
  // parser understood only `--flag=value`, so `--out reports/x` silently set
  // out='true' and dropped the path into the positionals — the scan then wrote
  // true.json / true.md / true.html into the CURRENT directory. Unknown flags
  // were silently ignored too.
  let positional: string[];
  let flags: Record<string, string | true>;
  try {
    ({ positional, flags } = parseArgv(normalized, { ...SCAN_ARG_SPEC, subcommand: undefined }));
  } catch (err) {
    if (err instanceof ArgError) {
      process.stderr.write(`\n  ${icon.fail} ${c.bold(c.red(err.message))}\n`);
      if (err.hint) process.stderr.write(`      ${c.dim(c.text3(err.hint))}\n`);
      process.stderr.write(`      ${c.dim(c.text3('Try:'))} ${c.text2('huma scan --help')}\n\n`);
      process.exit(2);
    }
    throw err;
  }

  if (positional.length === 0) {
    process.stderr.write(
      `\n  ${icon.fail} ${c.bold(c.red('Missing argument'))}: ${c.text('wallets.csv')}\n`
    );
    process.stderr.write(
      `      ${c.dim(c.text3('Usage:'))} ${c.text2('huma scan <wallets.csv>')} ${c.dim(c.text3('[--out=<path>] [--explain]'))}\n`
    );
    process.stderr.write(
      `      ${c.dim(c.text3('Or pipe a CSV:'))} ${c.text2('cat list.csv | huma scan -')}\n`
    );
    process.stderr.write(
      `      ${c.dim(c.text3('Run'))} ${c.text2('huma --help')} ${c.dim(c.text3('for full usage.'))}\n\n`
    );
    process.exit(2);
  }

  if (positional.length > 1) {
    fail('One list at a time', 'Put all wallets in one file: scores depend on the whole list.');
    process.exit(2);
  }

  // Special "-" sentinel means "read from stdin" (CSV piped in)
  const arg0 = positional[0]!;
  const csvPath = arg0 === '-' ? '-' : resolve(process.cwd(), arg0);
  // Default output: <cwd>/out/<basename>  (or <cwd>/out/scan-<timestamp> for stdin)
  const defaultBase =
    arg0 === '-'
      ? join(process.cwd(), 'out', `scan-${Date.now()}`)
      : join(process.cwd(), 'out', basename(arg0, '.csv'));
  const outBase = flags.out ? resolve(process.cwd(), String(flags.out)) : defaultBase;

  // Verbosity resolution. Priority: explicit --verbosity > --quiet > --explain > default 'short'.
  let verbosity: Verbosity = 'short';
  if (typeof flags.verbosity === 'string') {
    const v = flags.verbosity.toLowerCase();
    if (v === 'off' || v === 'short' || v === 'explanatory') verbosity = v as Verbosity;
    else {
      process.stderr.write(
        `\n  ${icon.fail} ${c.bold(c.red('Invalid verbosity'))}: ${c.text(v)}\n` +
          `      ${c.dim(c.text3('Must be one of: off | short | explanatory'))}\n\n`
      );
      process.exit(2);
    }
  } else if (isSet(flags.quiet)) verbosity = 'off';
  else if (isSet(flags.explain) || isSet(flags.explanatory)) verbosity = 'explanatory';

  const thresholds = parseThresholds(flags);

  // Resume behavior. Default 'auto': pick up an existing state file if it matches.
  // --no-resume forces a fresh start (deletes any existing state).
  const resume: 'auto' | 'never' = isSet(flags['no-resume']) ? 'never' : 'auto';

  // --keep-state preserves the probe cache after a successful scan. Default is
  // to delete it (the signed report supersedes it), but re-scoring the same
  // cohort then costs a full RPC pass. See KEEP_STATE note at clearState below.
  const keepState = isSet(flags['keep-state']);

  const allowPartial = isSet(flags['allow-partial']);

  return { csvPath, outBase, verbosity, thresholds, resume, keepState, allowPartial };
}

/** The command that continues this scan, ready to paste into a shell. */
export function resumeCommand(rawArgs: string[], outBase: string): string {
  const args = (rawArgs[0] === 'scan' ? rawArgs.slice(1) : rawArgs).filter(
    (a) => a !== '--no-resume'
  );
  if (!args.some((a) => a === '--out' || a.startsWith('--out='))) args.unshift(`--out=${outBase}`);
  const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`);
  return ['huma', 'scan', ...args.map(quote)].join(' ');
}

/** After this many wallets in a row fail for the same outside reason, more calls are waste. */
const MAX_SYSTEMIC_IN_A_ROW = 5;

async function readCsvSource(csvPath: string): Promise<string> {
  if (csvPath === '-') {
    // Read from stdin (piped CSV)
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  return await readFile(csvPath, 'utf8');
}

const BAND_ICON = {
  contract: icon.contract,
  high: icon.high,
  review: icon.mid,
  clean: icon.clean,
} as const;

async function main() {
  // The folder of the user first, then the install folder (for work in the repo).
  const envFile = loadEnvFile([join(process.cwd(), '.env'), join(PACKAGE_ROOT, '.env')]);

  // Route subcommands before falling through to `scan`
  const rawArgs = process.argv.slice(2);

  // A first token that is neither a known subcommand nor an existing file is a
  // typo, not a CSV path. Without this, `huma verfiy out.json` fell through to
  // scan, tried to read a file called "verfiy", and printed a raw Node ENOENT
  // stack trace via the top-level catch. README "Exit codes" documents exit 2
  // for an unknown subcommand argument. SUBCOMMANDS is imported from
  // completions.ts so shell completion and this check cannot disagree.
  const firstArg = classifyFirstArg(rawArgs[0], SUBCOMMANDS, existsSync);
  if (firstArg.kind === 'unknown') {
    fail(
      `Unknown subcommand: ${rawArgs[0]}`,
      firstArg.suggestion
        ? `Did you mean \`huma ${firstArg.suggestion}\`?  (no file of that name exists either)`
        : 'Run `huma --help` for the command list. To scan a file, pass a path that exists.'
    );
    process.exit(2);
  }
  if (rawArgs[0] === 'update') {
    process.exit(await runUpdateCommand(rawArgs.slice(1), PACKAGE_ROOT, VERSION));
  }
  if (rawArgs[0] === 'init') {
    process.exit(await runInit(rawArgs.slice(1)));
  }
  if (rawArgs[0] === 'verify') {
    process.exit(await runVerify(rawArgs.slice(1)));
  }
  if (rawArgs[0] === 'feedback') {
    process.exit(await runFeedback(rawArgs.slice(1)));
  }
  if (rawArgs[0] === 'doctor') {
    process.exit(await runDoctor(rawArgs.slice(1)));
  }
  if (rawArgs[0] === 'diff') {
    process.exit(await runDiff(rawArgs.slice(1)));
  }
  if (rawArgs[0] === 'completions') {
    process.exit(await runCompletions(rawArgs.slice(1)));
  }

  const { csvPath, outBase, verbosity, thresholds, resume, keepState, allowPartial } =
    parseScanArgs(rawArgs);

  // Fail on a missing input the same way every other error surfaces: a styled
  // message, not the top-level catch's `Fatal: <stack>` dump. Exit 1 is what
  // README "Exit codes" documents for file-not-found.
  if (csvPath !== '-' && !existsSync(csvPath)) {
    fail(
      'CSV not found',
      `${csvPath}\n      Pass a path that exists, or pipe CSV in with \`huma scan -\`.`
    );
    process.exit(1);
  }

  // ── Banner (skip in off mode) ──
  if (verbosity !== 'off') {
    header('HUMA Scanner', `v${VERSION} · signed sybil-risk scoring`);
  }

  // ── Load labeled-sybil corpus FIRST so users see its status even on env errors ──
  let corpus: Corpus;
  try {
    corpus = loadCorpus();
  } catch (err) {
    if (!(err instanceof CsvError)) throw err;
    fail(err.message);
    process.exit(2);
  }
  if (verbosity !== 'off') {
    section('Corpus');
    if (corpus.size === 0) {
      step('warn', 'No corpus found — cluster_overlap feature disabled');
      note('Run `huma-fetch-corpus` to seed from the LayerZero public corpus');
    } else if (corpus.isExample) {
      step('warn', `Placeholder example only (${corpus.size} stub entries)`);
      note('Run `huma-fetch-corpus` to ingest the real LayerZero corpus');
    } else {
      const sourceSummary = [...corpus.sources.entries()]
        .map(([s, n]) => `${s}=${n.toLocaleString()}`)
        .join(', ');
      step('ok', `${corpus.size.toLocaleString()} labeled entries`, sourceSummary);
      if (corpus.feedbackCount > 0) {
        note(
          `${corpus.feedbackCount.toLocaleString()} entr${corpus.feedbackCount === 1 ? 'y' : 'ies'} merged from local feedback log`
        );
      }
    }
  }

  // ── Environment ──
  if (verbosity !== 'off') {
    section('Environment');
    // It holds the signing key and chooses whose RPC account sees the list.
    if (envFile) kv('settings from', envFile);
  }
  const heliusKey = process.env.HELIUS_API_KEY;
  const alchemyKey = process.env.ALCHEMY_API_KEY;
  const signingKey = process.env.HUMA_SIGNING_PRIVATE_KEY_B64;
  const publicKeyId = process.env.HUMA_PUBLIC_KEY_ID ?? 'huma_pk_poc_local';

  if (!alchemyKey) {
    if (verbosity !== 'off') step('fail', 'ALCHEMY_API_KEY missing');
    fail('Missing ALCHEMY_API_KEY in .env', 'Free tier at https://dashboard.alchemy.com');
    process.exit(1);
  }
  if (verbosity !== 'off') step('ok', 'ALCHEMY_API_KEY', `…${alchemyKey.slice(-6)}`);
  if (!heliusKey) {
    if (verbosity !== 'off') step('fail', 'HELIUS_API_KEY missing');
    fail('Missing HELIUS_API_KEY in .env', 'Free tier at https://dashboard.helius.dev');
    process.exit(1);
  }
  if (verbosity !== 'off') step('ok', 'HELIUS_API_KEY', `…${heliusKey.slice(-6)}`);
  if (!signingKey) {
    if (verbosity !== 'off') step('fail', 'HUMA_SIGNING_PRIVATE_KEY_B64 missing');
    fail(
      'Missing HUMA_SIGNING_PRIVATE_KEY_B64 in .env',
      'Generate locally — see .env.example for the keygen one-liner'
    );
    process.exit(1);
  }
  if (verbosity !== 'off') step('ok', 'Signing key loaded', `pubkey: ${publicKeyId}`);

  // ── Probe wallets ──
  const csv = await readCsvSource(csvPath);
  let list: WalletList;
  try {
    list = parseWalletCsv(csv);
  } catch (err) {
    if (!(err instanceof CsvError)) throw err;
    fail(err.message);
    process.exit(2);
  }
  const { wallets, duplicatesRemoved, commentedOut } = list;

  // A chain with no labeled entries has a structurally dead cluster_overlap
  // feature: those wallets are scored on 3 of 4 signals and therefore skew
  // CLEAN. Same principle as the partial-cohort flag — a result the operator
  // cannot trust must never be silent. Warned here, before the scan spends an
  // hour of RPC, and recorded in-band on the signed report below.
  const unlabeledChains = findUnlabeledChains(
    wallets.map((w) => w.chain),
    corpus
  );
  if (unlabeledChains.length > 0) {
    process.stderr.write(
      `\n  \u26a0 No labeled corpus entries for: ${unlabeledChains.join(', ')}.\n    cluster_overlap cannot fire for those wallets — they score on 3 of 4\n    features and will look CLEANER than they are. Treat their scores as an\n    optimistic upper bound. Recorded as unlabeled_chains in the report.\n\n`
    );
  }

  // ── Resume detection ──
  // State file lives next to the eventual report. Fingerprint is computed from
  // the parsed wallet list so reshuffling rows in the CSV doesn't invalidate
  // the state, but adding, removing or changing the network of a wallet does.
  const statePath = stateFilePath(outBase);
  const fingerprint = fingerprintInput(wallets);
  const probed: ProbedWallet[] = [];
  let resumeNote = '';
  let failures = new Map<string, number>();
  let resumed = false;
  const startFresh = (why: string) => {
    const old = setAside(statePath);
    if (old) resumeNote = `${why} — starting fresh (kept as ${old})`;
  };
  if (resume === 'never') {
    startFresh('--no-resume');
  } else {
    try {
      const existing = loadState(statePath);
      if (existing && matchesInput(existing, wallets)) {
        // Only the probe comes from the state. The list is the one given now, with the
        // labels and allocations it has now.
        const saved = new Map(existing.probed.map((s) => [walletKey(s), s.probe]));
        for (const w of wallets) {
          const known = saved.get(walletKey(w));
          if (known) probed.push({ ...w, probe: known });
        }
        failures = existing.failures;
        resumed = true;
        resumeNote = `resumed from ${probed.length}/${wallets.length} already probed (state: ${statePath})`;
      } else if (existing) {
        startFresh('existing state is for another wallet list');
      }
    } catch (err) {
      startFresh(`existing state unreadable (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  const toProbe = remainingWallets(wallets, probed, failures);

  if (verbosity !== 'off') {
    section(
      probed.length > 0
        ? `Probing ${toProbe.length} remaining wallet${toProbe.length === 1 ? '' : 's'} (resumed)`
        : `Probing ${wallets.length} wallet${wallets.length === 1 ? '' : 's'}`
    );
    note(csvPath === '-' ? '(from stdin)' : csvPath);
    if (commentedOut > 0) note(`${commentedOut} row(s) starting with # skipped`);
    if (duplicatesRemoved > 0) note(`${duplicatesRemoved} duplicate row(s) removed`);
    if (resumeNote) note(resumeNote);

    // Quote the RPC price BEFORE the scan, not after the quota runs dry 40
    // minutes in. Free-tier quotas are the real ceiling here.
    const est = estimateScanCost(
      toProbe.filter((w) => networkOf(w) !== 'solana').length,
      toProbe.filter((w) => networkOf(w) === 'solana').length
    );
    const parts: string[] = [];
    if (est.evmWallets > 0) {
      parts.push(
        `~${compactNumber(est.evmCu)} Alchemy CU (${est.evmPctOfFree.toFixed(1)}% of a free month)`
      );
    }
    if (est.solanaWallets > 0) {
      parts.push(
        `~${compactNumber(est.solanaCredits)} Helius credits (${est.solanaPctOfFree.toFixed(1)}% of a free month)`
      );
    }
    if (parts.length > 0) note(`estimated cost: ${parts.join(' · ')}`);
    if (est.overFreeTier) {
      step(
        'warn',
        'This scan exceeds a free monthly RPC tier',
        'It will stop when the quota runs out. Progress is saved — resume after an upgrade or next month.'
      );
    }

    // The state path used to be shown ONLY when resuming, so a fresh scan never
    // told the operator where progress lives. That is the one thing the
    // cron-on-a-Pi user needs.
    if (toProbe.length > 0) {
      note(`progress: ${statePath}  ·  check anytime: grep -c '"kind":"wallet"' ${statePath}`);
    }
  }

  // Initialize state file on a fresh scan (only when there are wallets to probe
  // and we're not resuming from an empty state).
  if (!resumed && toProbe.length > 0) {
    await mkdir(dirname(statePath), { recursive: true });
    beginState(statePath, fingerprint, wallets.length);
  }

  const showPerWallet = verbosity !== 'off';
  const failedProbes: DroppedWallet[] = [];
  // Per network: one that is switched off on the API key must not stop the others.
  const failing = new Map<string, { inARow: number; reason: string }>();
  const gaveUp = (net: string) => (failing.get(net)?.inARow ?? 0) >= MAX_SYSTEMIC_IN_A_ROW;
  const untried: WalletInput[] = [];
  // Progress on disk is a convenience: when it cannot be written (disk full), the scan
  // goes on in memory and says so once.
  let lineMayBeTorn = resumed;
  let saveWarned = false;
  const save = (append: () => void) => {
    try {
      if (lineMayBeTorn) resumeState(statePath);
      append();
      lineMayBeTorn = false;
    } catch (err) {
      lineMayBeTorn = true;
      if (saveWarned) return;
      saveWarned = true;
      const line = `  ${icon.warn} progress cannot be saved (${(err as Error).message}): a resume will repeat wallets`;
      live ? live.log(line) : process.stderr.write(`${line}\n`);
    }
  };

  // ── Live progress ────────────────────────────────────────────────────────
  // A 2,000-wallet scan is ~90 minutes at ~2.7s/wallet, and a single Solana
  // wallet can sit inside a 32-call sequential loop for 6-15s. Without motion
  // the terminal is indistinguishable from a hang — which is when an operator
  // kills a job that was working fine. The screen is only a view; the truth
  // stays in .scan-state.ndjson (constraint: progress must survive on disk).
  const animate = LiveRegion.enabled(verbosity);
  const perWalletLines = showPerWallet && (wallets.length <= 200 || verbosity === 'explanatory');
  const rate = new RateEstimator();
  let corpusHits = 0;
  let rateLimited = 0;
  let current = { net: '', addr: '', label: '' };
  const doneCount = () => probed.length + failedProbes.length;

  const renderProgress = (spin: string): string[] => {
    const total = wallets.length;
    const done = doneCount();
    const frac = total > 0 ? done / total : 0;
    const pct = `${Math.floor(frac * 100)}%`.padStart(4);
    const counter = `${done}/${total}`;
    const eta = rate.etaMs(done, total);
    const timing = `${humanizeMs(rate.elapsedMs())} elapsed · ${eta === null ? '~—' : `~${humanizeMs(eta)} left`}`;
    // The bar is the only elastic element; everything else has a fixed budget.
    const cells = Math.max(10, Math.min(40, termWidth() - 51));
    const l1 = `  ${c.pulseBright(spin)}  [${c.pulse(bar(frac, cells))}] ${pct}  ${c.text2(counter)}  ${c.dim(c.text3(`· ${timing}`))}`;
    const l2 = `     ${c.text3(current.net.padEnd(9))}${c.text2(ellipsize(current.addr, 16).padEnd(17))}${c.dim(c.text3(ellipsize(current.label, 14).padEnd(15)))}${c.dim(c.text3(`${rate.perMinute(done)} wallets/min`))}`;
    const bits = [`corpus hits ${corpusHits}`];
    if (failedProbes.length > 0) bits.push(`failed ${failedProbes.length}`);
    if (rateLimited > 0) bits.push(`rate-limited ${rateLimited}`);
    const l3 = `     ${c.dim(c.text3(`${bits.join('  ·  ')}  ·  state ✓`))}`;
    return termWidth() < 60 ? [l1] : termWidth() < 76 ? [l1, l2] : [l1, l2, l3];
  };

  const live = animate ? new LiveRegion(renderProgress) : null;

  // Non-TTY (cron on the Pi, CI, piped): a grep-friendly heartbeat instead of
  // escape codes, so .log files stay readable. Suppressed under verbosity=off.
  let lastBeat = Date.now();
  const heartbeat = (force = false) => {
    if (animate || !showPerWallet) return;
    const done = doneCount();
    if (!force && Date.now() - lastBeat < 60_000 && done % 100 !== 0) return;
    lastBeat = Date.now();
    const eta = rate.etaMs(done, wallets.length);
    process.stderr.write(
      `[huma] progress ${done}/${wallets.length} ` +
        `${((done / Math.max(1, wallets.length)) * 100).toFixed(1)}% ` +
        `rate=${rate.perMinute(done)}/min elapsed=${humanizeMs(rate.elapsedMs())} ` +
        `eta=${eta === null ? 'unknown' : humanizeMs(eta)} ` +
        `corpus_hits=${corpusHits} failed=${failedProbes.length} ratelimited=${rateLimited}\n`
    );
  };

  // Ctrl-C must restore the cursor (hidden while the region is live) and tell
  // the operator the work is resumable — the resume machinery already exists
  // but was previously invisible.
  const onSigint = () => {
    live?.stop();
    const done = doneCount();
    process.stderr.write(
      `\n  interrupted at ${done}/${wallets.length} wallets\n` +
        `  progress saved: ${statePath}\n` +
        `  resume with:    ${resumeCommand(rawArgs, outBase)}\n\n`
    );
    process.exit(130);
  };
  process.on('SIGINT', onSigint);
  live?.start();

  for (const w of toProbe) {
    const net = networkOf(w);
    if (gaveUp(net)) {
      untried.push(w);
      continue;
    }
    // Counts BOTH outcomes. Using probed.length alone froze the counter during
    // a rate-limit storm — the exact moment movement matters most.
    const overallIdx = doneCount() + 1;
    const idx = c.text4(
      `[${String(overallIdx).padStart(String(wallets.length).length)}/${wallets.length}]`
    );
    const looksLikeName = w.address.includes('.');
    const fallback = looksLikeName ? w.address : ellipsize(w.address, 14);
    const labelOrAddr = w.label ?? fallback;
    // Truncate, don't just pad: an over-long label from a customer CSV wraps and
    // permanently desynchronizes every subsequent in-place redraw.
    const cell = ellipsize(plain(labelOrAddr), 28).padEnd(28);
    const prefix = `    ${idx} ${c.text3(net.toUpperCase().padEnd(9))} ${c.text2(cell)}`;
    current = { net, addr: w.address, label: plain(w.label) };

    try {
      const p = await probe(w.address, net, { helius: heliusKey, alchemy: alchemyKey });
      const probedEntry = { ...w, probe: p };
      probed.push(probedEntry);
      failing.delete(net);
      rate.mark();
      // A real, monotone signal available at probe time — unlike risk bands,
      // which are cohort-relative and cannot exist until the scan completes.
      if (corpus.has(p.resolvedAddress) || (p.firstInboundFrom && corpus.has(p.firstInboundFrom))) {
        corpusHits++;
      }
      save(() => appendProbed(statePath, probedEntry));
      if (perWalletLines) {
        const meta = `${p.txCount.toLocaleString()} tx · funder=${p.firstInboundFrom ? 'yes' : 'none'}`;
        const line = `  ${icon.ok} ${prefix} ${c.dim(c.text3(meta))}`;
        live ? live.log(line) : process.stderr.write(`${line}\n`);
      }
    } catch (err) {
      const msg = plain(err instanceof Error ? err.message : err);
      const short = msg.length > 60 ? `${msg.slice(0, 60)}…` : msg;
      if (/429|rate limit/i.test(msg)) rateLimited++;
      failedProbes.push({ wallet: w, reason: msg });
      save(() => appendFailed(statePath, w));
      if (isSystemicFailure(err)) {
        failing.set(net, { inARow: (failing.get(net)?.inARow ?? 0) + 1, reason: msg });
      } else {
        failing.delete(net);
      }
      // Failures ALWAYS print, at every verbosity above off — a dropped wallet
      // is never allowed to be invisible.
      if (showPerWallet) {
        const line = `  ${icon.fail} ${prefix} ${c.red(short)}`;
        live ? live.log(line) : process.stderr.write(`${line}\n`);
      }
    }

    // Milestones keep a usable audit trail without 2,000 lines of scrollback.
    const done = doneCount();
    if (perWalletLines === false && showPerWallet && done % 100 === 0) {
      const eta = rate.etaMs(done, wallets.length);
      const line = `  ${icon.ok} ${done}/${wallets.length}   ${rate.perMinute(done)}/min   ${eta === null ? '' : `~${humanizeMs(eta)} left   `}corpus hits ${corpusHits}   failed ${failedProbes.length}`;
      live ? live.log(line) : undefined;
    }
    heartbeat();
  }

  live?.stop();
  process.off('SIGINT', onSigint);
  heartbeat(true);

  // ── Wallets that could not be read ──
  // Every feature compares wallets with each other, so a missing wallet can make
  // the ones that stay look clean. Without --allow-partial there is no report.
  const dropped: DroppedWallet[] = [
    ...failedProbes,
    ...untried.map((wallet) => ({
      wallet,
      reason: 'not tried: too many failures on this network',
    })),
  ];
  const jsonPath = `${outBase}.json`;
  const droppedPath = `${outBase}.dropped.csv`;
  await mkdir(dirname(outBase), { recursive: true });
  if (dropped.length > 0) {
    await writeFile(droppedPath, exportDroppedCsv(dropped));
    const lines = [
      `${dropped.length} of ${wallets.length} wallets are missing: ${failedProbes.length} could not be read` +
        `${untried.length > 0 ? `, ${untried.length} were not tried` : ''}.`,
      ...[...failing]
        .filter(([net]) => gaveUp(net))
        .map(([net, f]) => `Gave up on ${net} after ${f.inARow} failures in a row: ${f.reason}`),
      `list and reasons: ${droppedPath}`,
      `progress kept:    ${statePath}`,
      `resume with:      ${resumeCommand(rawArgs, outBase)}`,
    ];
    if (!allowPartial || probed.length === 0) {
      if (existsSync(jsonPath))
        lines.push(`${jsonPath} is from an earlier run, not from this one.`);
      lines.push(
        probed.length === 0
          ? `No wallet could be read. First failure: ${failedProbes[0]?.reason}. Check the API keys and the network.`
          : 'To sign a report without these wallets, add --allow-partial.'
      );
      fail('Scan incomplete: no report was written', lines.join('\n      '));
      process.exit(3);
    }
    process.stderr.write(`\n  ⚠ Partial report. ${lines.join('\n    ')}\n\n`);
  } else {
    await rm(droppedPath, { force: true });
  }

  // ── A name and the address behind it are one wallet ──
  let cohort: ProbedWallet[];
  try {
    // In the order of the list, whatever the order they were probed in.
    const order = new Map(wallets.map((w, i) => [walletKey(w), i]));
    probed.sort((a, b) => order.get(walletKey(a))! - order.get(walletKey(b))!);
    cohort = mergeResolved(probed);
  } catch (err) {
    if (!(err instanceof CsvError)) throw err;
    fail(err.message, `Progress kept: ${statePath}`);
    process.exit(2);
  }
  const duplicates = duplicatesRemoved + probed.length - cohort.length;

  // ── Cohort features + corpus overlap ──
  const exchanges = loadExchanges();
  if (verbosity !== 'off') {
    section('Computing features');
    bullet('shared funder');
    bullet('sync timing (4h buckets)');
    bullet('common exit recipients');
    bullet(`cluster overlap (corpus: ${corpus.size.toLocaleString()})`);
    bullet(
      exchanges.size > 0
        ? `CEX allowlist (${exchanges.size} wallets, ${exchanges.exchanges.size} exchanges) — suppresses shared_funder FPs`
        : 'CEX allowlist (none loaded — shared_funder FPs not suppressed)'
    );
  }
  const featureMap = computeFeatures(cohort, corpus, exchanges);

  // ── Score (threshold-aware) ──
  const scored = cohort.map((w) => scoreWallet(w, featureMap.get(walletKey(w))!, thresholds));

  const noHistory = cohort.filter(hasNoHistory).length;

  // ── Build + sign the report ──
  const report: ScanReport = {
    algorithm_version: ALGORITHM_VERSION,
    scanned_at: new Date().toISOString(),
    cohort_size: cohort.length,
    thresholds,
    wallets: scored,
    // Honesty: a report that dropped wallets says so in-band, so any verifier
    // (or eval tool) reading the signed payload knows the cohort is partial.
    ...(dropped.length > 0
      ? {
          partial: true,
          dropped_wallets: dropped.length,
          input_size: cohort.length + dropped.length,
        }
      : {}),
    corpus: {
      sha256: corpus.sha256,
      entries: corpus.size,
      placeholder: corpus.isExample,
      ...(corpus.feedbackOnly ? { feedback_only: true } : {}),
    },
    ...(noHistory > 0 ? { no_history_wallets: noHistory } : {}),
    ...(duplicates > 0 ? { duplicates_removed: duplicates } : {}),
    ...(unlabeledChains.length > 0 ? { unlabeled_chains: unlabeledChains } : {}),
  };
  const signed = await signReport(report, signingKey, publicKeyId);

  // ── Top clusters + exposure ──
  const clusters = topClusters(scored);
  const exposure = exposureByBand(scored);

  // ── Write outputs (signed report + per-band CSVs + cluster CSV + feedback template) ──
  const mdPath = `${outBase}.md`;
  const htmlPath = `${outBase}.html`;
  await writeFile(jsonPath, `${renderJson(signed)}\n`);
  await writeFile(mdPath, renderMarkdown(signed));
  await writeFile(htmlPath, renderHtml(signed));

  // Every band file is written, empty or not: a file left over from an earlier run
  // with the same --out would otherwise be read as part of this one.
  const bands = splitByBand(scored);
  const csvWrites: Array<[string, string]> = [
    [`${outBase}.high-risk.csv`, bands.high_risk],
    [`${outBase}.review.csv`, bands.review],
    [`${outBase}.clean.csv`, bands.clean],
    [`${outBase}.contracts.csv`, bands.contracts],
    [`${outBase}.clusters.csv`, exportClustersCsv(clusters)],
    [`${outBase}.feedback-template.csv`, exportFeedbackTemplate(scored)],
  ];
  for (const [path, content] of csvWrites) {
    await writeFile(path, content);
  }

  // Only now is the probe cache no longer needed. It holds the raw RPC result of
  // every wallet, so keeping it makes re-scoring the same list free (--keep-state),
  // and after a partial report it is what a resume continues from.
  if (keepState || dropped.length > 0) {
    if (verbosity !== 'off') note(`probe cache kept: ${statePath}  ·  re-score without RPC`);
  } else {
    clearState(statePath);
  }

  if (verbosity !== 'off') {
    section('Reports written');
    kv('signed JSON', jsonPath);
    kv('markdown', mdPath);
    kv('HTML', htmlPath);
    for (const [path] of csvWrites) {
      kv('CSV', path);
    }
  }

  // ── Summary ──
  const counts = groupByBand(scored);

  if (verbosity !== 'off') {
    section('Summary');
    summary([
      { icon: icon.contract, label: 'contracts', count: counts.contract.length, color: 'text3' },
      { icon: icon.high, label: 'high risk', count: counts.high.length, color: 'red' },
      { icon: icon.mid, label: 'review', count: counts.review.length, color: 'amber' },
      { icon: icon.clean, label: 'clean', count: counts.clean.length, color: 'pulse' },
    ]);
    const ranges = bandRanges(thresholds);
    note(`high risk: ${ranges.high} · review: ${ranges.review} · clean: ${ranges.clean}`);
    for (const warning of reportWarnings(signed)) step('warn', warning);
    if (exposure.has_allocation_data) {
      console.error('');
      console.error(`    ${c.dim(c.text3('exposure (from allocation_usd column):'))}`);
      const fmt = (n: number) => `$${Math.round(n).toLocaleString()}`;
      console.error(
        `      ${c.text2('high risk band')}    ${c.redSoft(c.bold(fmt(exposure.high_risk_usd)))}`
      );
      console.error(
        `      ${c.text2('review band')}       ${c.amberSoft(c.bold(fmt(exposure.review_usd)))}`
      );
      console.error(
        `      ${c.text2('clean band')}        ${c.pulseBright(c.bold(fmt(exposure.clean_usd)))}`
      );
      if (exposure.contract_usd > 0)
        console.error(
          `      ${c.text2('contracts (excl)')}  ${c.text3(c.bold(fmt(exposure.contract_usd)))}`
        );
    }
    if (clusters.length > 0) {
      console.error('');
      console.error(`    ${c.dim(c.text3('top clusters (full list in *.clusters.csv):'))}`);
      for (const cl of clusters.slice(0, 5)) {
        const exp = cl.exposure_usd > 0 ? `  $${Math.round(cl.exposure_usd).toLocaleString()}` : '';
        console.error(
          `      ${c.text3(cl.kind.padEnd(16))} ${c.text2(`size=${cl.size}`)}  ${c.text3(`median score=${cl.median_score}`)}${exp}`
        );
      }
    }
  }

  // ── Explanatory mode: per-wallet plain-English commentary ──
  if (verbosity === 'explanatory') {
    section('What the scores mean (per wallet)');
    for (const w of scored) {
      const tag = BAND_ICON[bandOf(w)];
      const handle = plain(`${w.address.slice(0, 10)}…${w.label ? ` ${w.label}` : ''}`);
      console.error('');
      console.error(`    ${tag} ${c.bold(c.text(handle))} ${c.dim(c.text3(`(score ${w.score})`))}`);
      for (const line of explainWallet(w)) {
        console.error(`      ${c.text3('·')} ${c.text2(line)}`);
      }
    }
  }

  if (verbosity !== 'off') {
    done(
      `Scan complete — ${scored.length} wallet${scored.length === 1 ? '' : 's'} scored & signed`
    );
  } else {
    // off mode: just print the json path so it's pipeable
    process.stdout.write(`${jsonPath}\n`);
  }
}

// Only run the CLI when this module IS the entry point. Without this guard the
// whole file executes on import, which is why scan.ts had no tests at all — and
// is how four dead boolean flags (--quiet/--explain/--explanatory/--no-resume)
// survived the args.ts extraction with a green suite.
const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((err) => {
    console.error('Fatal:', err instanceof Error ? err.stack : err);
    process.exit(1);
  });
}
