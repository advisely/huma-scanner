// Scan-state persistence for `huma scan` resume.
//
// Problem: a 5,000-wallet scan that dies at wallet #2,000 (flaky network,
// rate limit, ctrl-c) wastes ~$X of API budget on restart. With per-wallet
// checkpointing we resume from #2,001.
//
// Format: append-only NDJSON. First line is a header object with the input
// fingerprint and scan metadata. Each subsequent line is a single probed
// wallet entry. Append is ~1ms per wallet — negligible vs the ~120ms RPC
// pacing sleep, but recovery is exact.
//
// File location: `<outBase>.scan-state.ndjson` (next to the eventual report).
//
// On successful scan completion, the state file is deleted — the signed
// report supersedes it.

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import type { ProbedWallet, WalletInput } from './features.js';

export interface ScanStateHeader {
  kind: 'header';
  version: 1;
  input_fingerprint: string;
  started_at: string;
  total_wallets: number;
}

export interface ScanStateEntry {
  kind: 'wallet';
  data: ProbedWallet;
}

export interface LoadedState {
  header: ScanStateHeader;
  probed: ProbedWallet[];
}

/**
 * Stable fingerprint of the input wallet list: SHA-256 of sorted
 * `<chain>:<address-lowercased>` lines. Order-independent so reshuffling
 * the input CSV doesn't invalidate the state, but adding/removing rows does.
 */
export function fingerprintInput(wallets: WalletInput[]): string {
  const sorted = wallets
    .map((w) => `${w.chain}:${w.chain === 'evm' ? w.address.toLowerCase() : w.address}`)
    .sort();
  return createHash('sha256').update(sorted.join('\n')).digest('hex').slice(0, 16);
}

export function stateFilePath(outBase: string): string {
  return `${outBase}.scan-state.ndjson`;
}

/**
 * Begin a new state file. Overwrites any existing one.
 */
export function beginState(filePath: string, fingerprint: string, total: number): void {
  const header: ScanStateHeader = {
    kind: 'header',
    version: 1,
    input_fingerprint: fingerprint,
    started_at: new Date().toISOString(),
    total_wallets: total,
  };
  writeFileSync(filePath, `${JSON.stringify(header)}\n`);
}

/**
 * Append one probed wallet to the state file. Caller is responsible for
 * having called beginState first.
 */
export function appendProbed(filePath: string, probed: ProbedWallet): void {
  const entry: ScanStateEntry = { kind: 'wallet', data: probed };
  appendFileSync(filePath, `${JSON.stringify(entry)}\n`);
}

/**
 * Load existing state. Returns null if absent. Throws on malformed.
 */
export function loadState(filePath: string): LoadedState | null {
  if (!existsSync(filePath)) return null;
  const lines = readFileSync(filePath, 'utf8').split('\n').filter((l) => l.trim());
  if (lines.length === 0) return null;
  const header = JSON.parse(lines[0]!) as ScanStateHeader;
  if (header.kind !== 'header' || header.version !== 1) {
    throw new Error(`Invalid scan-state header (kind=${header.kind}, version=${header.version})`);
  }
  const probed: ProbedWallet[] = [];
  for (const line of lines.slice(1)) {
    const entry = JSON.parse(line) as ScanStateEntry;
    if (entry.kind !== 'wallet') continue;
    probed.push(entry.data);
  }
  return { header, probed };
}

/**
 * Delete the state file. Idempotent.
 */
export function clearState(filePath: string): void {
  if (existsSync(filePath)) {
    unlinkSync(filePath);
  }
}

/**
 * Filter a wallet list to those NOT yet probed (by address). Used after
 * loading existing state to determine what's left to scan.
 */
export function remainingWallets(
  input: WalletInput[],
  alreadyProbed: ProbedWallet[]
): WalletInput[] {
  const seen = new Set<string>();
  for (const p of alreadyProbed) {
    seen.add(`${p.chain}:${p.chain === 'evm' ? p.address.toLowerCase() : p.address}`);
  }
  return input.filter((w) => {
    const key = `${w.chain}:${w.chain === 'evm' ? w.address.toLowerCase() : w.address}`;
    return !seen.has(key);
  });
}
