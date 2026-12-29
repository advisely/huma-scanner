#!/usr/bin/env node
// Ingest a LayerZero sybil corpus into scanner/data/sybil-corpus.csv.
//
// History: LayerZero's original repo (github.com/LayerZero-Labs/sybil-report) was
// removed sometime after the initial 803K-address disclosure. We default to a working
// community mirror that ships a curated subset (~21K addresses) as plain CSV. Override
// with --source=<url> to pull from a different mirror or your own list.
//
// Sources (verified May 2026):
//   - https://github.com/cryptoamy/layerzero_sybil_scan_report  (default; ~21K curated)
//   - https://github.com/Octan-Labs/Octan-Layer0-sybil-report   (alt mirror)
//   - https://github.com/ZeroTrackr/layerzero-sybil-report      (alt mirror)
//   - https://github.com/ibuyshite/LayerZero-Sybil              (alt mirror)
//
// Usage:
//   pnpm fetch-corpus                              # default mirror, full ingest
//   pnpm fetch-corpus -- --limit=500               # smoke-test with first 500 rows
//   pnpm fetch-corpus -- --append                  # merge with existing instead of replacing
//   pnpm fetch-corpus -- --source=https://...csv   # custom CSV source URL

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArgs } from '../src/args.js';
import { fail } from '../src/ui.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, '..');
// Write to cwd/data/sybil-corpus.csv when invoked as a CLI from any directory.
// In-repo dev still works because pnpm scripts run from the package dir.
const OUT_PATH = join(process.cwd(), 'data', 'sybil-corpus.csv');

const DEFAULT_SOURCE_URL =
  'https://raw.githubusercontent.com/cryptoamy/layerzero_sybil_scan_report/main/layer_zero_sybil_address.csv';

const USAGE = `
  Usage: huma-fetch-corpus [--append] [--limit=<rows>] [--source=<url>]

  Downloads the public list of known sybil wallets to ./data/sybil-corpus.csv and
  replaces the list that is there. With --append it adds to that list instead.
`;

interface Flags {
  limit?: number;
  append: boolean;
  source: string;
}

/** Null after telling the user what is wrong. A typo must not replace the list. */
function readFlags(argv: string[]): Flags | 'help' | null {
  // `pnpm fetch-corpus -- --append` passes the `--` on.
  const parsed = readArgs(argv[0] === '--' ? argv.slice(1) : argv, {
    append: 'boolean',
    limit: 'value',
    source: 'value',
    help: 'boolean',
  });
  if (!parsed) return null;
  const { positional, flags } = parsed;
  if (flags.help) return 'help';
  if (positional.length > 0) {
    fail('huma-fetch-corpus takes no arguments, only options', 'Try huma-fetch-corpus --help');
    return null;
  }
  const limit = flags.limit === undefined ? undefined : Number(flags.limit);
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    fail('--limit needs a whole number above 0');
    return null;
  }
  const source = typeof flags.source === 'string' ? flags.source : DEFAULT_SOURCE_URL;
  return { append: flags.append === true, limit, source };
}

async function fetchCsv(url: string): Promise<string> {
  console.error(`▶ Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const text = await res.text();
  console.error(`  ✓ Downloaded ${text.length.toLocaleString()} chars`);
  return text;
}

interface IngestRow {
  address: string;
  source: string;
  confidence: number;
  notes: string;
}

function parseLzCsv(csvText: string, sourceUrl: string, limit?: number): IngestRow[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return [];

  // Find address column. cryptoamy ships header "layer_zero_sybil_address,num_rank".
  // Other mirrors might use "address" or "wallet". Default to column 0 if nothing matches.
  const header = lines[0]!.toLowerCase();
  const headers = header.split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  let addrIdx = headers.findIndex(
    (h) => h === 'address' || h.includes('wallet') || h.includes('sybil_address')
  );
  if (addrIdx < 0) addrIdx = 0;

  const sourceTag =
    sourceUrl === DEFAULT_SOURCE_URL
      ? 'layerzero'
      : new URL(sourceUrl).hostname.replace(/\./g, '_');

  const out: IngestRow[] = [];
  const cap = limit && limit > 0 ? limit : Number.POSITIVE_INFINITY;
  for (let i = 1; i < lines.length && out.length < cap; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const cells = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const addr = cells[addrIdx];
    if (!addr || !addr.startsWith('0x') || addr.length !== 42) continue;
    out.push({
      address: addr.toLowerCase(),
      source: sourceTag,
      confidence: 0.85,
      notes: `${sourceTag} community mirror — LayerZero sybil scan`,
    });
  }
  return out;
}

function rowsToCsv(rows: IngestRow[]): string {
  const header = 'address,chain,source,confidence,notes\n';
  const body = rows
    .map(
      (r) =>
        `${r.address},evm,${r.source},${r.confidence.toFixed(2)},"${r.notes.replace(/"/g, '""')}"`
    )
    .join('\n');
  return `${header + body}\n`;
}

async function readExistingCorpus(): Promise<Map<string, IngestRow>> {
  const map = new Map<string, IngestRow>();
  if (!existsSync(OUT_PATH)) return map;
  const text = await readFile(OUT_PATH, 'utf8');
  const lines = text
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('address,'));
  for (const line of lines) {
    const [addr, _chain, source, conf, ...rest] = line.split(',');
    if (!addr) continue;
    map.set(addr, {
      address: addr,
      source: source ?? 'unknown',
      confidence: Number(conf ?? '0.5'),
      notes: rest.join(',').replace(/^"|"$/g, ''),
    });
  }
  return map;
}

async function main() {
  const flags = readFlags(process.argv.slice(2));
  if (flags === 'help') {
    console.log(USAGE);
    return;
  }
  if (!flags) {
    process.exitCode = 2;
    return;
  }

  const csvText = await fetchCsv(flags.source);
  const rows = parseLzCsv(csvText, flags.source, flags.limit);
  console.error(`  ✓ Parsed ${rows.length.toLocaleString()} valid EVM addresses`);

  if (rows.length === 0) {
    console.error('No addresses parsed — check the source URL or CSV format.');
    process.exit(1);
  }

  await mkdir(dirname(OUT_PATH), { recursive: true });

  let finalRows = rows;
  if (flags.append) {
    const existing = await readExistingCorpus();
    for (const r of rows) {
      if (!existing.has(r.address)) existing.set(r.address, r);
    }
    finalRows = [...existing.values()];
    console.error(`  ✓ Merged with existing → ${finalRows.length.toLocaleString()} total`);
  }

  await writeFile(OUT_PATH, rowsToCsv(finalRows));
  console.error(`\n✓ Wrote ${finalRows.length.toLocaleString()} entries to ${OUT_PATH}`);
  console.error('  Do not commit this file to a public repository.');
}

main().catch((err) => {
  console.error('Fatal:', err instanceof Error ? err.stack : err);
  process.exit(1);
});
