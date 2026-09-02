#!/usr/bin/env node
// Ingest CEX/DEX/bridge wallet labels from the `dawsbot/eth-labels` GitHub repo.
//
// The repo (https://github.com/dawsbot/eth-labels) is a community-maintained
// JSON-per-exchange directory. Each file is a list of `{address, label}` objects.
//
// Usage (Pi cron):
//   pnpm tsx tools/ingest-eth-labels.ts
// Local dev override:
//   pnpm tsx tools/ingest-eth-labels.ts --source=https://raw.githubusercontent.com/...
//   pnpm tsx tools/ingest-eth-labels.ts --dry-run         # don't write to Postgres
//
// What it does:
//   1. Fetches the repo's `dist/index.json` (a flattened export of all labels)
//   2. Filters for exchange / DEX / bridge / router categories
//   3. Either:
//      - On a Pi with PG env vars set: upserts into Postgres `exchange_labels`
//      - Without PG env: appends to ./data/exchanges.csv (additive, dedup'd)
//
// Pi cron path expects PGPASSFILE set + Postgres reachable on localhost:5432.

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, '..');
const OUT_CSV_PATH = join(process.cwd(), 'data', 'exchanges.csv');

// dawsbot/eth-labels publishes pre-flattened JSON exports on every release.
// We default to the `dist/index.json` from `main` which is updated weekly.
const DEFAULT_SOURCE_URL =
  'https://raw.githubusercontent.com/dawsbot/eth-labels/main/dist/index.json';

interface EthLabelEntry {
  address: string;
  label?: string;
  type?: string; // 'exchange' | 'dex' | 'bridge' | 'mev' | etc. (varies by source format)
  category?: string;
  name?: string;
}

// Categories we treat as exchange-like for the allowlist purpose. DEX routers
// and bridges count — sending to / from them is normal user behavior, not
// coordinated sybil clustering.
const ALLOWED_CATEGORIES = new Set([
  'exchange',
  'cex',
  'centralized exchange',
  'dex',
  'dex router',
  'router',
  'bridge',
]);

// Map raw label/name → canonical short exchange identifier
const EXCHANGE_CANONICAL_MAP: Array<[RegExp, string]> = [
  [/binance/i, 'binance'],
  [/coinbase/i, 'coinbase'],
  [/kraken/i, 'kraken'],
  [/bybit/i, 'bybit'],
  [/okx|okex/i, 'okx'],
  [/kucoin/i, 'kucoin'],
  [/gate\.?io/i, 'gate'],
  [/bitfinex/i, 'bitfinex'],
  [/gemini/i, 'gemini'],
  [/crypto\.?com/i, 'crypto.com'],
  [/huobi|htx/i, 'huobi'],
  [/mexc/i, 'mexc'],
  [/bitstamp/i, 'bitstamp'],
  [/uniswap/i, 'uniswap'],
  [/sushiswap|sushi/i, 'sushiswap'],
  [/1inch/i, '1inch'],
  [/cow|cowswap/i, 'cow'],
  [/0x.?protocol|matcha/i, '0x'],
  [/across/i, 'across'],
  [/stargate/i, 'stargate'],
  [/hop.?protocol/i, 'hop'],
  [/synapse/i, 'synapse'],
  [/wormhole/i, 'wormhole'],
];

function canonicalize(rawLabel: string): string {
  for (const [pattern, name] of EXCHANGE_CANONICAL_MAP) {
    if (pattern.test(rawLabel)) return name;
  }
  return rawLabel.toLowerCase().replace(/\s+/g, '-');
}

function inferWalletType(
  entry: EthLabelEntry
): 'hot' | 'cold' | 'deposit' | 'router' | 'distributor' {
  const txt = `${entry.label ?? ''} ${entry.name ?? ''} ${entry.type ?? ''}`.toLowerCase();
  if (txt.includes('cold')) return 'cold';
  if (txt.includes('deposit')) return 'deposit';
  if (txt.includes('router')) return 'router';
  if (txt.includes('distributor') || txt.includes('airdrop')) return 'distributor';
  return 'hot';
}

function parseFlags(argv: string[]): { source: string; dryRun: boolean } {
  const flags = { source: DEFAULT_SOURCE_URL, dryRun: false };
  for (const a of argv) {
    if (a === '--dry-run') flags.dryRun = true;
    else if (a.startsWith('--source=')) flags.source = a.slice('--source='.length);
  }
  return flags;
}

async function loadExistingCsv(): Promise<Set<string>> {
  if (!existsSync(OUT_CSV_PATH)) return new Set();
  const text = await readFile(OUT_CSV_PATH, 'utf8');
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('address,')) continue;
    const addr = line.split(',')[0]?.trim();
    if (addr) out.add(addr.toLowerCase());
  }
  return out;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  console.log(`[eth-labels] fetching ${flags.source}`);

  const res = await fetch(flags.source);
  if (!res.ok) {
    console.error(`[eth-labels] HTTP ${res.status}: ${await res.text()}`);
    process.exit(1);
  }

  // The repo format has shifted over time. We support both:
  //   - Array of {address, label, type/category, name}
  //   - {address: {label, type, ...}, ...} object map
  const raw = await res.json();
  const entries: EthLabelEntry[] = Array.isArray(raw)
    ? (raw as EthLabelEntry[])
    : Object.entries(raw as Record<string, Omit<EthLabelEntry, 'address'>>).map(
        ([address, meta]) => ({ address, ...meta })
      );

  console.log(`[eth-labels] received ${entries.length.toLocaleString()} raw entries`);

  // Filter to exchange-like categories
  const keep: Array<{ address: string; exchange: string; wallet_type: string; notes: string }> = [];
  for (const e of entries) {
    if (!e.address || !e.address.startsWith('0x')) continue;
    const category = (e.category ?? e.type ?? '').toLowerCase();
    const label = e.label ?? e.name ?? '';
    if (!ALLOWED_CATEGORIES.has(category) && !label) continue;

    // If no explicit category, try to infer from label
    const isExchangeLike =
      ALLOWED_CATEGORIES.has(category) ||
      EXCHANGE_CANONICAL_MAP.some(([pattern]) => pattern.test(label));
    if (!isExchangeLike) continue;

    keep.push({
      address: e.address.toLowerCase(),
      exchange: canonicalize(label || category),
      wallet_type: inferWalletType(e),
      notes: label.slice(0, 100),
    });
  }

  // Dedup by address
  const dedup = new Map<string, (typeof keep)[0]>();
  for (const k of keep) {
    if (!dedup.has(k.address)) dedup.set(k.address, k);
  }
  console.log(`[eth-labels] filtered to ${dedup.size.toLocaleString()} exchange-like entries`);

  if (flags.dryRun) {
    console.log('[eth-labels] --dry-run: not writing');
    for (const e of [...dedup.values()].slice(0, 10)) {
      console.log(`  ${e.address}  ${e.exchange}  ${e.wallet_type}  ${e.notes}`);
    }
    return;
  }

  // Postgres path (Pi cron). Skip if PGPASSFILE not set.
  if (process.env.PGPASSFILE && process.env.HUMA_PG_HOST !== 'skip') {
    console.log('[eth-labels] PGPASSFILE detected — upserting to Postgres');
    await upsertToPostgres([...dedup.values()]);
    return;
  }

  // CSV append path (local dev / non-Pi)
  console.log(`[eth-labels] writing CSV → ${OUT_CSV_PATH}`);
  await mkdir(dirname(OUT_CSV_PATH), { recursive: true });

  const existing = await loadExistingCsv();
  const newRows: string[] = [];
  let added = 0;
  for (const e of dedup.values()) {
    if (existing.has(e.address)) continue;
    newRows.push(
      `${e.address},evm,${e.exchange},${e.wallet_type},${escapeCsv(`${e.notes} (from eth-labels)`)}`
    );
    added++;
  }

  if (added === 0) {
    console.log('[eth-labels] no new entries to add (all already present)');
    return;
  }

  // Append (preserve existing baseline file)
  const existingText = existsSync(OUT_CSV_PATH)
    ? await readFile(OUT_CSV_PATH, 'utf8')
    : 'address,chain,exchange,wallet_type,notes\n';
  const ensureNewline = existingText.endsWith('\n') ? '' : '\n';
  await writeFile(OUT_CSV_PATH, `${existingText}${ensureNewline}${newRows.join('\n')}\n`);
  console.log(`[eth-labels] appended ${added.toLocaleString()} new entries`);
}

function escapeCsv(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function upsertToPostgres(
  rows: Array<{ address: string; exchange: string; wallet_type: string; notes: string }>
): Promise<void> {
  // Use psql + COPY for the bulk upsert. Avoids pulling in pg or postgres-js
  // just for this one job — keeps the scanner dep tree small.
  const { spawnSync } = await import('node:child_process');
  const tsv = rows
    .map(
      (r) =>
        `${r.address}\tevm\t${r.exchange}\t${r.wallet_type}\teth-labels\t${(r.notes ?? '').replace(/\t/g, ' ')}`
    )
    .join('\n');
  const sql = `
    CREATE TEMP TABLE _tmp_exch (address TEXT, chain TEXT, exchange TEXT, wallet_type TEXT, source TEXT, notes TEXT);
    COPY _tmp_exch FROM STDIN WITH (FORMAT text, DELIMITER E'\\t');
${tsv}
\\.
    INSERT INTO exchange_labels (address, chain, exchange, wallet_type, source, notes, last_seen)
      SELECT address, chain, exchange, wallet_type, source, notes, now() FROM _tmp_exch
    ON CONFLICT (address, chain, source) DO UPDATE
      SET exchange=EXCLUDED.exchange, wallet_type=EXCLUDED.wallet_type, last_seen=now();
  `;
  const result = spawnSync('psql', ['-h', 'localhost', '-U', 'huma', '-d', 'huma_corpus'], {
    input: sql,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    console.error(`[eth-labels] psql exit ${result.status}: ${result.stderr}`);
    process.exit(1);
  }
  console.log(`[eth-labels] upserted ${rows.length.toLocaleString()} rows`);
}

main().catch((err) => {
  console.error('[eth-labels] fatal:', err instanceof Error ? err.stack : err);
  process.exit(1);
});
