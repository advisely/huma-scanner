// Known centralized-exchange wallet allowlist.
//
// WHY THIS EXISTS:
// "Shared funder" as a sybil signal false-positives badly on retail users — most
// real humans receive their first ETH/SOL via a CEX withdrawal from a small set
// of public hot wallets. If 10 retail users in a scan were all funded by Binance,
// the naïve cohort detector flags them as a cluster. This loader makes them visible
// to the feature engine so the penalty can be skipped for those exact wallets.
//
// File priority (matches corpus.ts pattern):
//   1. cwd/data/exchanges.csv          ← operator's proprietary expanded list
//                                        (gitignored — Pi-produced or eth-labels ingest)
//   2. cwd/exchanges.csv               ← looser layout
//   3. PACKAGE/data/exchanges.csv      ← scanner-local expanded list
//   4. PACKAGE/data/exchanges.example.csv  ← public ~72-wallet baseline (always shipped)
//
// Schema:
//   address,chain,exchange,wallet_type,notes
//
// The shipped file is the BASELINE — operators can append rows in their own copy
// without forking. Sources are public exchange-labelled wallets from etherscan,
// dune, and the eth-labels GitHub repo.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function findPackageRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}
const PACKAGE_ROOT = findPackageRoot(__dirname);

export interface ExchangeEntry {
  address: string;
  chain: 'evm' | 'solana';
  exchange: string; // canonical lowercase name
  walletType: string; // hot | cold | deposit | distributor
  notes: string;
}

export interface ExchangeIndex {
  size: number;
  exchanges: Map<string, number>; // exchange name → count
  has(address: string): boolean;
  get(address: string): ExchangeEntry | undefined;
}

const EMPTY_INDEX: ExchangeIndex = {
  size: 0,
  exchanges: new Map(),
  has: () => false,
  get: () => undefined,
};

function normalize(addr: string, chain: 'evm' | 'solana'): string {
  return chain === 'evm' ? addr.toLowerCase() : addr;
}

function parseExchangesCsv(text: string): ExchangeEntry[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (lines.length === 0) return [];
  const header = lines[0]!.split(',').map((h) => h.trim().toLowerCase());
  const idx = {
    address: header.indexOf('address'),
    chain: header.indexOf('chain'),
    exchange: header.indexOf('exchange'),
    wallet_type: header.indexOf('wallet_type'),
    notes: header.indexOf('notes'),
  };
  if (idx.address < 0 || idx.chain < 0 || idx.exchange < 0) {
    throw new Error('Exchanges CSV must include `address`, `chain`, and `exchange` columns');
  }
  const out: ExchangeEntry[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map((cell) => cell.trim());
    const chainRaw = (cells[idx.chain] ?? '').toLowerCase();
    if (chainRaw !== 'evm' && chainRaw !== 'solana') continue;
    const chain = chainRaw as 'evm' | 'solana';
    const address = cells[idx.address] ?? '';
    if (!address) continue;
    out.push({
      address: normalize(address, chain),
      chain,
      exchange: (cells[idx.exchange] ?? 'unknown').toLowerCase(),
      walletType: cells[idx.wallet_type] ?? 'hot',
      notes: cells[idx.notes] ?? '',
    });
  }
  return out;
}

export function loadExchanges(customPath?: string): ExchangeIndex {
  const candidates = customPath
    ? [customPath]
    : [
        join(process.cwd(), 'data', 'exchanges.csv'),
        join(process.cwd(), 'exchanges.csv'),
        join(PACKAGE_ROOT, 'data', 'exchanges.csv'),
        join(PACKAGE_ROOT, 'data', 'exchanges.example.csv'),
      ];

  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const text = readFileSync(path, 'utf8');
      const entries = parseExchangesCsv(text);
      const map = new Map<string, ExchangeEntry>();
      const exchanges = new Map<string, number>();
      for (const e of entries) {
        map.set(e.address, e);
        exchanges.set(e.exchange, (exchanges.get(e.exchange) ?? 0) + 1);
      }
      return {
        size: map.size,
        exchanges,
        has: (addr: string) => map.has(addr.toLowerCase()) || map.has(addr),
        get: (addr: string) => map.get(addr.toLowerCase()) ?? map.get(addr),
      };
    } catch {
      return EMPTY_INDEX;
    }
  }
  return EMPTY_INDEX;
}
