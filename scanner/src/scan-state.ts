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
// report supersedes it. A state that belongs to another scan is moved aside,
// never deleted: it can hold hours of RPC work.

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import type { ProbedWallet, WalletInput } from './features.js';
import { type ActivityProbe, normalizeAddress, walletKey } from './providers.js';

export interface ScanStateHeader {
  kind: 'header';
  /** 1 = written before 0.8.0, when the fingerprint did not cover the network. */
  version: 1 | 2;
  input_fingerprint: string;
  started_at: string;
  total_wallets: number;
}

export interface ScanStateEntry {
  kind: 'wallet';
  data: ProbedWallet;
}

/** A wallet that could not be read. It is tried again, after those never tried. */
export interface ScanStateFailure {
  kind: 'failed';
  key: string;
}

export interface LoadedState {
  header: ScanStateHeader;
  probed: ProbedWallet[];
  /** How often each wallet (by `walletKey`) failed so far. */
  failures: Map<string, number>;
}

function digest(lines: string[]): string {
  return createHash('sha256').update(lines.sort().join('\n')).digest('hex').slice(0, 16);
}

/**
 * Stable fingerprint of the input wallet list. Order-independent so reshuffling
 * the input CSV doesn't invalidate the state, but adding/removing rows does.
 */
export function fingerprintInput(wallets: WalletInput[]): string {
  return digest(wallets.map(walletKey));
}

/** Whether a state file was written for exactly these wallets on these networks. */
export function matchesInput(state: LoadedState, wallets: WalletInput[]): boolean {
  const { version, input_fingerprint } = state.header;
  if (version === 2) return input_fingerprint === fingerprintInput(wallets);
  const keys = new Set(wallets.map(walletKey));
  const withoutNetwork = wallets.map((w) => `${w.chain}:${normalizeAddress(w)}`);
  return (
    input_fingerprint === digest(withoutNetwork) &&
    state.probed.every((p) => keys.has(walletKey(p)))
  );
}

const STATE_SUFFIX = '.scan-state.ndjson';

export function stateFilePath(outBase: string): string {
  return `${outBase}${STATE_SUFFIX}`;
}

/**
 * Begin a new state file. Overwrites any existing one.
 */
export function beginState(filePath: string, fingerprint: string, total: number): void {
  const header: ScanStateHeader = {
    kind: 'header',
    version: 2,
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

export function appendFailed(filePath: string, wallet: WalletInput): void {
  const entry: ScanStateFailure = { kind: 'failed', key: walletKey(wallet) };
  appendFileSync(filePath, `${JSON.stringify(entry)}\n`);
}

/** The entry on this line, or null when the line was cut off or is something else. */
function parseEntry(line: string): ScanStateEntry | ScanStateFailure | null {
  try {
    const entry = JSON.parse(line) as ScanStateEntry | ScanStateFailure | null;
    if (entry?.kind === 'failed') return entry;
    return entry?.kind === 'wallet' && isProbe(entry.data?.probe) ? entry : null;
  } catch {
    return null;
  }
}

/** A probe that would crash the features, or silently change them, is not used. */
function isProbe(p: Partial<ActivityProbe> | undefined): boolean {
  const textOrNull = (v: unknown) => v === null || typeof v === 'string';
  return (
    p !== undefined &&
    textOrNull(p.firstInboundFrom) &&
    (p.firstActivityTs === null || Number.isFinite(p.firstActivityTs)) &&
    Array.isArray(p.recentOutboundTo) &&
    p.recentOutboundTo.every((to) => typeof to === 'string') &&
    Number.isFinite(p.txCount) &&
    typeof p.resolvedAddress === 'string' &&
    ['eoa', 'contract', 'unknown'].includes(p.addressType ?? '')
  );
}

/**
 * Load existing state. Returns null if absent. Throws on a malformed header.
 * An unreadable wallet line is left out, so that wallet is simply probed again.
 */
export function loadState(filePath: string): LoadedState | null {
  if (!existsSync(filePath)) return null;
  const lines = readFileSync(filePath, 'utf8')
    .split('\n')
    .filter((l) => l.trim());
  if (lines.length === 0) return null;
  const header = JSON.parse(lines[0]!) as ScanStateHeader;
  if (header.kind !== 'header' || ![1, 2].includes(header.version)) {
    throw new Error(`Invalid scan-state header (kind=${header.kind}, version=${header.version})`);
  }
  const probed: ProbedWallet[] = [];
  const failures = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const entry = parseEntry(line);
    if (entry?.kind === 'wallet') probed.push(entry.data);
    if (entry?.kind === 'failed') failures.set(entry.key, (failures.get(entry.key) ?? 0) + 1);
  }
  return { header, probed, failures };
}

/** Call before appending to an existing file: ends a line that was cut off mid-write. */
export function resumeState(filePath: string): void {
  if (!readFileSync(filePath, 'utf8').endsWith('\n')) appendFileSync(filePath, '\n');
}

/** Rename the state file out of the way. Returns the new path, or null if there was none. */
export function setAside(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  // The name keeps its suffix: that is what .gitignore protects.
  const base = filePath.slice(0, -STATE_SUFFIX.length);
  let stamp = String(Date.now());
  while (existsSync(`${base}.old-${stamp}${STATE_SUFFIX}`)) stamp += '-1';
  const target = `${base}.old-${stamp}${STATE_SUFFIX}`;
  renameSync(filePath, target);
  return target;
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
 * The wallets that still have to be probed. Those that failed before come last,
 * fewest failures first: a few wallets that always fail must not keep a resumed
 * scan from ever reaching the rest.
 */
export function remainingWallets(
  input: WalletInput[],
  alreadyProbed: ProbedWallet[],
  failures: Map<string, number> = new Map()
): WalletInput[] {
  const seen = new Set(alreadyProbed.map(walletKey));
  const failed = (w: WalletInput) => failures.get(walletKey(w)) ?? 0;
  return input.filter((w) => !seen.has(walletKey(w))).sort((a, b) => failed(a) - failed(b));
}
