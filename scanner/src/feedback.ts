// `huma feedback` — capture post-scan ground-truth outcomes and append them to
// the local feedback log.
//
// Design intent:
//   - Append-only. We never mutate or delete past entries — same rule as integration_feedback
//     in the API schema.
//   - Sybil outcomes become corpus entries on the next scan (merged in corpus.ts).
//   - Legitimate outcomes are recorded for future calibration but don't currently
//     reduce a wallet's score — whitelist behavior is intentionally deferred.
//   - Per-source calibration MATH is not done locally. Calibration weights need
//     cross-tenant outcome aggregates to be meaningful, and those only exist
//     once the API service ships (Phase 3). The CLI's job is to make the data
//     cheap to capture so it's ready when the API arrives.
//
// File schema (data/feedback.csv):
//   timestamp,address,chain,outcome,source,confidence,notes
//
// Usage:
//   huma feedback 0xabc=sybil --source=pilot-1 --confidence=0.95
//   huma feedback 0xdef=legitimate --source=pilot-2 --chain=evm
//   huma feedback --file=outcomes.csv
//
// Outcome values:  sybil | legitimate
// Defaults:        source=local-feedback  confidence=0.85  chain=evm

import { appendFileSync, existsSync, readFileSync, truncateSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readArgs } from './args.js';
import { EVM_NETWORKS } from './providers.js';
import { CsvError, csvCell, parseCsvRecords, plain, refuseSeveralLines } from './text.js';
import { c, done, fail, header, icon, kv, note, section, step } from './ui.js';

export type FeedbackOutcome = 'sybil' | 'legitimate';
export type FeedbackChain = 'evm' | 'solana';

export interface FeedbackEntry {
  timestamp: string; // ISO 8601 UTC
  address: string; // normalized (lowercased for evm)
  chain: FeedbackChain;
  outcome: FeedbackOutcome;
  source: string;
  confidence: number; // 0..1
  notes: string;
}

const FEEDBACK_HEADER = 'timestamp,address,chain,outcome,source,confidence,notes';

function normalize(addr: string, chain: FeedbackChain): string {
  return chain === 'evm' ? addr.toLowerCase() : addr;
}

function serializeRow(e: FeedbackEntry): string {
  return [
    e.timestamp,
    csvCell(e.address),
    e.chain,
    e.outcome,
    csvCell(e.source),
    e.confidence.toFixed(2),
    csvCell(e.notes),
  ].join(',');
}

export type NewFeedback = Omit<FeedbackEntry, 'timestamp'>;

/**
 * Append entries to the log at `filePath`, all or none, and create it with a header when it
 * is not there. Returns them as written, with the time and the normalized address.
 *
 * @throws CsvError when the log cannot be read, or when a row added to it would be misread:
 *   a log saved by Excel can have other separators, and one made by hand other columns.
 */
export function appendFeedback(filePath: string, added: NewFeedback[]): FeedbackEntry[] {
  const timestamp = new Date().toISOString();
  const entries = added.map((e) => ({ ...e, timestamp, address: normalize(e.address, e.chain) }));
  const log = existsSync(filePath) ? readFileSync(filePath) : Buffer.alloc(0);
  const old = log.toString('utf8');
  const lead = old.trim() === '' ? `${FEEDBACK_HEADER}\n` : old.endsWith('\n') ? '' : '\n';
  const body = entries.map((e) => `${serializeRow(e)}\n`).join('');
  const rows = lead + body;

  // The new rows must read the same at the end of this log as in a log of their own.
  const count = parseLog(filePath, old).length;
  const inThisLog = parseLog(filePath, old + rows).slice(count);
  const inNewLog = parseLog(filePath, `${FEEDBACK_HEADER}\n${body}`);
  if (!isDeepStrictEqual(inThisLog, inNewLog)) {
    throw new CsvError(
      `${filePath} has other columns or separators than a new row. Save it with commas and this header: ${FEEDBACK_HEADER}`
    );
  }
  try {
    appendFileSync(filePath, rows);
  } catch (err) {
    if (existsSync(filePath)) truncateSync(filePath, log.length);
    throw err;
  }
  return entries;
}

/** What the template the scanner writes calls an outcome, and what the log calls it. */
const OUTCOMES: Record<string, FeedbackOutcome> = {
  sybil: 'sybil',
  bot_confirmed: 'sybil',
  spam_account: 'sybil',
  ban_evaded: 'sybil',
  legitimate: 'legitimate',
  human_confirmed: 'legitimate',
};

function readOutcome(text: string): FeedbackOutcome | undefined {
  const name = text.toLowerCase();
  return Object.hasOwn(OUTCOMES, name) ? OUTCOMES[name] : undefined;
}

function readChain(text: string): FeedbackChain | undefined {
  const chain = text.toLowerCase();
  if (chain === 'solana') return 'solana';
  return chain === 'evm' || (EVM_NETWORKS as string[]).includes(chain) ? 'evm' : undefined;
}

/** Why this address cannot be recorded, or null. */
function unusable(address: string, chain: FeedbackChain): string | null {
  if (address === '') return 'There is no address';
  if (plain(address) !== address || /\s/.test(address)) {
    return `"${plain(address)}" holds characters that no address has`;
  }
  // A scan compares addresses with the labels, so neither of these would ever match.
  if (address.includes('.')) {
    return `"${address}" is a name. Give the address behind it: the report has it as resolved_address.`;
  }
  return /^0x/i.test(address) === (chain === 'evm')
    ? null
    : `"${address}" is not ${chain === 'evm' ? 'an EVM' : 'a Solana'} address`;
}

function readConfidence(text: string): number | undefined {
  const n = Number(text);
  return text.trim() !== '' && n >= 0.01 && n <= 1 ? n : undefined;
}

export interface FeedbackDefaults {
  chain?: FeedbackChain;
  source: string;
  confidence: number;
  notes: string;
}

/**
 * Read the feedback log, or a filled-in template. A cell that is empty gets the value from
 * `given`. A row without an outcome is not an entry yet and is counted in `open`.
 *
 * @throws CsvError with the row number when a row cannot be read: a sybil that is dropped
 *         here would score as an unknown wallet in the next scan.
 */
export function parseFeedbackCsv(
  text: string,
  given?: FeedbackDefaults
): { entries: FeedbackEntry[]; open: number } {
  const defaults = given ?? { source: 'unknown', confidence: 0.85, notes: '' };
  const [first, ...rows] = parseCsvRecords(text).records;
  if (!first) return { entries: [], open: 0 };
  const names = first.cells.map((h) => h.toLowerCase());
  for (const name of ['address', 'chain', 'outcome']) {
    if (!names.includes(name)) throw new CsvError(`The file has no \`${name}\` column`);
  }

  // A file can come from someone else. The log is ours, and a note in it may have line breaks.
  const text1 = given ? plain : (s: string) => s;
  const entries: FeedbackEntry[] = [];
  let open = 0;
  for (const { line, cells } of rows) {
    const cell = (name: string) => cells[names.indexOf(name)] ?? '';
    const problem = (what: string) => new CsvError(`Row ${line}: ${plain(what)}`);
    const comment = cells[0]?.startsWith('#');
    // The log can hold a note over several lines. In a file someone filled in, it is most
    // often an open quote that swallows the rows below it.
    if (given || comment) refuseSeveralLines({ line, cells });
    if (comment || cells.every((c) => c === '')) continue;
    if (given && cells.slice(names.length).some((c) => c !== '')) {
      throw problem('it has more cells than the header. Put quotes around a value with a comma.');
    }

    const outcomeText = cell('outcome').toLowerCase();
    if (outcomeText === '' || outcomeText === 'unknown') {
      open++;
      continue;
    }
    const outcome = readOutcome(outcomeText);
    if (!outcome) {
      throw problem(
        `the outcome "${outcomeText}" is not one of ${Object.keys(OUTCOMES).join(', ')}, unknown`
      );
    }
    const chainText = cell('chain');
    const chain = chainText ? readChain(chainText) : defaults.chain;
    if (!chain) throw problem(`the chain "${chainText}" is not evm, an EVM network or solana`);
    const confidenceText = cell('confidence') || cell('outcome_confidence');
    let confidence = confidenceText ? readConfidence(confidenceText) : defaults.confidence;
    // 0.7.0 wrote any number to the log, and scored with 0.85 what was not a number.
    if (!given) confidence ??= Math.min(1, Math.max(0, Number(confidenceText) || 0.85));
    if (confidence === undefined) {
      throw problem(`the confidence "${confidenceText}" is not a number from 0.01 to 1`);
    }
    const address = cell('address');
    if (!address) throw problem('it has an outcome but no address');
    const reason = given && unusable(address, chain);
    if (reason) throw problem(reason);

    entries.push({
      timestamp: cell('timestamp'),
      address: normalize(address, chain),
      chain,
      outcome,
      source: text1(cell('source')) || defaults.source,
      confidence,
      notes:
        [cell('context'), cell('notes')].map(text1).filter(Boolean).join(': ') || defaults.notes,
    });
  }
  return { entries, open };
}

/**
 * Resolve the feedback file location. Mirrors corpus.ts conventions:
 *   1. cwd/data/feedback.csv  (preferred — operator's project)
 *   2. cwd/feedback.csv       (looser layout)
 * Returns the first existing path, or the preferred path if none exist.
 */
export function resolveFeedbackPath(): string {
  const preferred = join(process.cwd(), 'data', 'feedback.csv');
  const fallback = join(process.cwd(), 'feedback.csv');
  if (existsSync(preferred)) return preferred;
  if (existsSync(fallback)) return fallback;
  return preferred;
}

/**
 * Load all feedback entries from disk. Returns [] if no file is present.
 */
export function loadFeedback(filePath?: string): FeedbackEntry[] {
  const path = filePath ?? resolveFeedbackPath();
  if (!existsSync(path)) return [];
  return parseLog(path, readFileSync(path, 'utf8'));
}

function parseLog(path: string, text: string): FeedbackEntry[] {
  try {
    return parseFeedbackCsv(text).entries;
  } catch (err) {
    // Without these rows a known sybil would score as unknown, so nothing may go on.
    throw new CsvError(
      `${path} cannot be read. ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

// ──────────────────── CLI runner ────────────────────

function printHelp(): void {
  const H = (s: string) => c.bold(c.pulseBright(s));
  const K = (s: string) => c.bold(c.text(s));
  const V = (s: string) => c.text2(s);
  const D = (s: string) => c.dim(c.text3(s));
  process.stdout.write(`
  ${H('huma feedback')}  ${D('record post-scan ground-truth outcomes')}

  ${H('USAGE')}
    ${K('huma feedback')} ${V('<address>=<outcome>')} ${D('[options]')}
    ${K('huma feedback')} ${V('--file=outcomes.csv')}

  ${H('ARGUMENTS')}
    ${V('<address>=<outcome>')}  ${D('e.g. 0xabc=sybil  or  0xdef=legitimate')}
    ${V('outcome')}              ${D('sybil (also: bot_confirmed, spam_account, ban_evaded) | legitimate (also: human_confirmed)')}

  ${H('OPTIONS')}
    ${V('--source=<name>')}      ${D('e.g. pilot-1, manual-review. Default: local-feedback')}
    ${V('--confidence=<0..1>')}  ${D('how sure you are. Default: 0.85')}
    ${V('--chain=evm|solana')}   ${D('default: evm')}
    ${V('--notes="..."')}        ${D('free-text context (incident #, post-mortem link, etc.)')}
    ${D('With --file, these four fill the rows that leave them out.')}
    ${V('--file=<path>')}        ${D('import a filled-in *.feedback-template.csv, or a CSV with the schema below')}
    ${V('--out=<path>')}         ${D('append to another file. Default: ./data/feedback.csv, or ./feedback.csv if only that exists')}

  ${H('SCHEMA')}
    ${D('Rows are append-only — older entries are never modified.')}
    ${V('timestamp,address,chain,outcome,source,confidence,notes')}

  ${H('EFFECT')}
    ${D('On the next `huma scan`, sybil-outcome addresses are merged into the labeled corpus')}
    ${D('alongside LayerZero/etc. They contribute to cluster_overlap scoring exactly like any')}
    ${D('other corpus source. Legitimate outcomes are recorded but do not currently affect scoring.')}

`);
}

export async function runFeedback(args: string[]): Promise<number> {
  const parsed = readArgs(args, {
    source: 'value',
    confidence: 'value',
    chain: 'value',
    notes: 'value',
    file: 'value',
    out: 'value',
    help: 'boolean',
  });
  if (!parsed) return 2;
  const { positional } = parsed;
  if (parsed.flags.help) {
    printHelp();
    return 0;
  }
  // Only `help` is a flag without a value.
  const flags = parsed.flags as Partial<Record<string, string>>;
  header('HUMA Feedback', 'append post-scan outcomes to the local flywheel');

  const outPath = flags.out ? resolve(process.cwd(), flags.out) : resolveFeedbackPath();
  const confidence = readConfidence(flags.confidence ?? '0.85');
  if (confidence === undefined) {
    fail('Invalid --confidence', 'Must be a number from 0.01 to 1');
    return 2;
  }
  const chain = flags.chain === undefined ? undefined : readChain(flags.chain);
  if (flags.chain !== undefined && !chain) {
    fail('Invalid --chain', 'Must be evm or solana');
    return 2;
  }
  const defaults: FeedbackDefaults = {
    chain,
    source: flags.source ?? 'local-feedback',
    confidence,
    notes: flags.notes ?? '',
  };

  if (flags.file !== undefined) {
    if (positional.length > 0) {
      fail('Give either --file or one <address>=<outcome>, not both');
      return 2;
    }
    return await importFile(resolve(process.cwd(), flags.file), outPath, defaults);
  }

  // Single-entry mode: parse "<address>=<outcome>"
  const [arg, ...more] = positional;
  if (!arg || more.length > 0) {
    fail(
      arg ? 'One outcome at a time' : 'Missing argument',
      'Usage: huma feedback <address>=<outcome> [options]   (or --file=outcomes.csv)'
    );
    return 2;
  }
  const eq = arg.indexOf('=');
  if (eq < 0) {
    fail('Bad argument format', `Expected "<address>=<outcome>", got: ${arg}`);
    return 2;
  }
  const address = arg.slice(0, eq).trim();
  const outcomeText = arg.slice(eq + 1).trim();
  const outcome = readOutcome(outcomeText);
  if (!outcome) {
    fail('Bad outcome', `Expected sybil or legitimate, got: "${outcomeText}"`);
    return 2;
  }
  const reason = unusable(address, chain ?? 'evm');
  if (reason) {
    fail('Cannot record this address', reason);
    return 2;
  }

  let entry: FeedbackEntry;
  try {
    await mkdir(dirname(outPath), { recursive: true });
    [entry] = appendFeedback(outPath, [
      { ...defaults, address, chain: chain ?? 'evm', outcome },
    ]) as [FeedbackEntry];
  } catch (err) {
    return nothingRecorded(err);
  }

  section('Recorded');
  kv('file', outPath);
  kv('address', entry.address);
  kv('chain', entry.chain);
  kv('outcome', entry.outcome);
  kv('source', entry.source);
  kv('confidence', entry.confidence.toFixed(2));
  if (entry.notes) kv('notes', entry.notes);

  step(
    'ok',
    entry.outcome === 'sybil'
      ? 'On next scan, this address will count as a corpus hit.'
      : 'Recorded for future calibration (legitimate outcomes do not currently affect scoring).'
  );
  process.stderr.write(
    `      ${c.dim(c.text3('Per-source calibration math ships with the API service (Phase 3).'))}\n`
  );
  done(`Feedback logged (${icon.ok}).`);
  return 0;
}

/** 2 for a file with something wrong in it, 1 for a file or disk that cannot be used. */
function nothingRecorded(err: unknown): number {
  fail('Nothing was recorded', err instanceof Error ? err.message : String(err));
  return err instanceof CsvError ? 2 : 1;
}

/** All rows or none: the log is append-only, so half an import could not be taken back. */
async function importFile(
  inPath: string,
  outPath: string,
  defaults: FeedbackDefaults
): Promise<number> {
  if (!existsSync(inPath)) {
    fail('File not found', inPath);
    return 1;
  }
  if (inPath === outPath) {
    fail('Nothing was recorded', `${inPath} is the log itself: a scan already reads it`);
    return 2;
  }
  section('Bulk import');
  kv('source file', inPath);
  kv('destination', outPath);
  let read: ReturnType<typeof parseFeedbackCsv>;
  try {
    read = parseFeedbackCsv(readFileSync(inPath, 'utf8'), defaults);
  } catch (err) {
    return nothingRecorded(err);
  }
  const { entries, open } = read;
  if (entries.length === 0) {
    fail(
      'Nothing was recorded',
      open > 0
        ? `None of the ${open} rows has an outcome yet. Fill in the \`outcome\` column.`
        : 'The file has no rows'
    );
    return 2;
  }
  try {
    await mkdir(dirname(outPath), { recursive: true });
    appendFeedback(outPath, entries);
  } catch (err) {
    return nothingRecorded(err);
  }
  if (open > 0) note(`${open} row(s) without an outcome skipped`);
  done(`Appended ${entries.length} feedback entr${entries.length === 1 ? 'y' : 'ies'}`);
  return 0;
}
