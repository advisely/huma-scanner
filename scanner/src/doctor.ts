// `huma doctor` — health check for the operator's environment.
//
// Designed so the answer to most support tickets is "paste your `huma doctor`
// output." Each check returns ok/warn/fail and a one-line description.
//
// Exit codes:
//   0 = all checks pass (or only warnings)
//   1 = at least one check failed (probably can't scan)

import { constants, accessSync, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readArgs } from './args.js';
import { loadCorpus } from './corpus.js';
import { loadExchanges } from './exchanges.js';
import { loadFeedback } from './feedback.js';
import { checkEvmNetworks } from './providers.js';
import { c, done, fail, header, icon, kv, section, step } from './ui.js';

type CheckStatus = 'ok' | 'warn' | 'fail';

interface CheckResult {
  status: CheckStatus;
  message: string;
}

async function checkEnvKey(name: string): Promise<CheckResult> {
  const v = process.env[name];
  if (!v) return { status: 'fail', message: 'missing' };
  return { status: 'ok', message: `…${v.slice(-6)}` };
}

async function checkAlchemyReachable(apiKey: string): Promise<CheckResult> {
  try {
    const res = await fetch(`https://eth-mainnet.g.alchemy.com/v2/${apiKey}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
    });
    if (!res.ok) return { status: 'fail', message: `HTTP ${res.status}` };
    const body = (await res.json()) as { result?: string; error?: { message?: string } };
    if (body.error) return { status: 'fail', message: `RPC error: ${body.error.message}` };
    if (!body.result) return { status: 'fail', message: 'empty response' };
    const block = Number.parseInt(body.result, 16);
    return { status: 'ok', message: `eth block ${block.toLocaleString()}` };
  } catch (err) {
    return { status: 'fail', message: err instanceof Error ? err.message : 'unreachable' };
  }
}

async function checkHeliusReachable(apiKey: string): Promise<CheckResult> {
  try {
    const res = await fetch(`https://mainnet.helius-rpc.com/?api-key=${apiKey}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot', params: [] }),
    });
    if (!res.ok) return { status: 'fail', message: `HTTP ${res.status}` };
    const body = (await res.json()) as { result?: number; error?: { message?: string } };
    if (body.error) return { status: 'fail', message: `RPC error: ${body.error.message}` };
    if (typeof body.result !== 'number') return { status: 'fail', message: 'empty response' };
    return { status: 'ok', message: `solana slot ${body.result.toLocaleString()}` };
  } catch (err) {
    return { status: 'fail', message: err instanceof Error ? err.message : 'unreachable' };
  }
}

function checkSigningKey(): CheckResult {
  const sk = process.env.HUMA_SIGNING_PRIVATE_KEY_B64;
  if (!sk) return { status: 'fail', message: 'missing' };
  try {
    const decoded = Buffer.from(sk, 'base64');
    if (decoded.length !== 32) {
      return { status: 'fail', message: `wrong length (${decoded.length}b, expected 32)` };
    }
    return {
      status: 'ok',
      message: `32 bytes loaded (pubkey id: ${process.env.HUMA_PUBLIC_KEY_ID ?? 'huma_pk_poc_local'})`,
    };
  } catch {
    return { status: 'fail', message: 'invalid base64' };
  }
}

function checkOutDirWritable(): CheckResult {
  const out = join(process.cwd(), 'out');
  try {
    if (!existsSync(out)) {
      return { status: 'warn', message: './out does not exist (will be created on first scan)' };
    }
    accessSync(out, constants.W_OK);
    return { status: 'ok', message: './out is writable' };
  } catch {
    return { status: 'fail', message: './out exists but is not writable' };
  }
}

function attempt(check: () => CheckResult): CheckResult {
  try {
    return check();
  } catch (err) {
    return { status: 'fail', message: err instanceof Error ? err.message : String(err) };
  }
}

function checkCorpus(): CheckResult {
  const corpus = loadCorpus();
  if (corpus.size === 0) {
    return {
      status: 'warn',
      message: 'no corpus loaded — cluster_overlap feature disabled. Run `huma-fetch-corpus`',
    };
  }
  if (corpus.isExample) {
    return {
      status: 'warn',
      message: `placeholder example only (${corpus.size} stub entries). Run \`huma-fetch-corpus\``,
    };
  }
  const fb =
    corpus.feedbackCount > 0
      ? `, ${corpus.feedbackCount.toLocaleString()} from local feedback`
      : '';
  return {
    status: 'ok',
    message: `${corpus.size.toLocaleString()} labeled entries from ${corpus.sources.size} source(s)${fb}`,
  };
}

function checkExchanges(): CheckResult {
  const x = loadExchanges();
  if (x.size === 0) {
    return {
      status: 'warn',
      message:
        'no exchange allowlist — shared_funder false positives WILL fire on retail wallets funded by CEXs',
    };
  }
  return {
    status: 'ok',
    message: `${x.size.toLocaleString()} CEX wallets across ${x.exchanges.size} exchanges`,
  };
}

function checkFeedbackLog(): CheckResult {
  const entries = loadFeedback();
  if (entries.length === 0) {
    return { status: 'ok', message: 'no feedback yet (expected for a fresh operator)' };
  }
  const sybils = entries.filter((e) => e.outcome === 'sybil').length;
  const legit = entries.filter((e) => e.outcome === 'legitimate').length;
  return {
    status: 'ok',
    message: `${entries.length.toLocaleString()} entries (${sybils} sybil, ${legit} legitimate)`,
  };
}

/**
 * The required Node version is READ FROM `engines.node`, never hardcoded here.
 *
 * It used to be a literal `major < 20`. When the floor moved to >=22.23.2 (Node
 * 20 reached EOL on 2026-04-30 and stopped receiving security fixes) that
 * literal silently kept telling operators on Node 20 that their runtime was
 * fine. A support tool that disagrees with the manifest is worse than no
 * check. The same reasoning as scan.ts reading its
 * version from package.json rather than restating it.
 */
function requiredNodeRange(): string | null {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // dist/src/doctor.js -> package root is two levels up; src/doctor.ts in a
    // source checkout is likewise two levels below the manifest.
    for (const candidate of [join(here, '..', '..'), join(here, '..')]) {
      const manifest = join(candidate, 'package.json');
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
        engines?: { node?: string };
      };
      if (pkg.engines?.node) return pkg.engines.node;
    }
  } catch {
    // fall through — an unreadable manifest must not fail the whole doctor run
  }
  return null;
}

/**
 * Does `current` satisfy a `>=x.y.z` style floor?
 *
 * Deliberately a tiny hand-rolled comparison rather than a semver dependency:
 * `engines.node` in this repo is always a simple `>=` floor, and the SDK's
 * near-zero dependency surface is a feature worth protecting for the sake of
 * one comparison. Exported so it can be tested without spawning a CLI.
 */
export function satisfiesNodeFloor(current: string, range: string): boolean {
  const parse = (s: string): number[] => {
    const nums = s
      .replace(/^[^0-9]*/, '')
      .split('.')
      .map((p) => Number.parseInt(p, 10));
    return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0].map((n) => (Number.isNaN(n) ? 0 : n));
  };
  const [curMajor, curMinor, curPatch] = parse(current) as [number, number, number];
  const [reqMajor, reqMinor, reqPatch] = parse(range) as [number, number, number];

  if (curMajor !== reqMajor) return curMajor > reqMajor;
  if (curMinor !== reqMinor) return curMinor > reqMinor;
  return curPatch >= reqPatch;
}

function checkNodeVersion(): CheckResult {
  const v = process.versions.node;
  const range = requiredNodeRange();
  if (!range) {
    // Report the uncertainty rather than inventing a floor to compare against.
    return { status: 'warn', message: `${v} — could not read engines.node to verify` };
  }
  if (!satisfiesNodeFloor(v, range)) {
    return { status: 'fail', message: `${v} — requires ${range}` };
  }
  return { status: 'ok', message: `${v}` };
}

function checkDiskSpace(): CheckResult {
  // POC: just verify cwd is reachable; statvfs would need a node addon.
  try {
    const cwd = process.cwd();
    statSync(cwd);
    return { status: 'ok', message: cwd };
  } catch {
    return { status: 'fail', message: 'cwd not accessible' };
  }
}

export async function runDoctor(args: string[]): Promise<number> {
  const parsed = readArgs(args, { help: 'boolean' });
  if (!parsed) return 2;
  if (parsed.flags.help) {
    process.stdout.write(
      '\n  Usage: huma doctor\n\n  Checks Node, your keys, the networks, the sybil list and ./out.\n\n'
    );
    return 0;
  }
  if (parsed.positional.length > 0) {
    fail('huma doctor takes no arguments');
    return 2;
  }

  header('HUMA Doctor', 'env health check — paste this into support issues');

  // Aggregate status as we go
  let failures = 0;
  let warnings = 0;
  const trackResult = (r: CheckResult): void => {
    if (r.status === 'fail') failures++;
    else if (r.status === 'warn') warnings++;
  };

  // ── Node / runtime ──
  section('Runtime');
  const node = checkNodeVersion();
  kv('node', node.message, node.status);
  trackResult(node);
  const disk = checkDiskSpace();
  kv('cwd', disk.message, disk.status);
  trackResult(disk);
  const outdir = checkOutDirWritable();
  kv('out/', outdir.message, outdir.status);
  trackResult(outdir);

  // ── Environment variables ──
  section('Environment variables');
  const alchemy = await checkEnvKey('ALCHEMY_API_KEY');
  kv('ALCHEMY_API_KEY', alchemy.message, alchemy.status);
  trackResult(alchemy);
  const helius = await checkEnvKey('HELIUS_API_KEY');
  kv('HELIUS_API_KEY', helius.message, helius.status);
  trackResult(helius);
  const signing = checkSigningKey();
  kv('HUMA_SIGNING_PRIVATE_KEY_B64', signing.message, signing.status);
  trackResult(signing);

  // ── RPC reachability (skip if keys missing) ──
  section('RPC reachability');
  if (alchemy.status === 'ok') {
    const r = await checkAlchemyReachable(process.env.ALCHEMY_API_KEY!);
    kv('alchemy (eth mainnet)', r.message, r.status);
    trackResult(r);

    // Alchemy gates networks PER APP. A key with only Ethereum enabled answers
    // 403 "<NET>_MAINNET is not enabled for this app" for every other network —
    // which, mid-scan, is indistinguishable from a transient RPC error. Surface
    // it here so the operator fixes it before spending an hour of RPC budget.
    const nets = await checkEvmNetworks(process.env.ALCHEMY_API_KEY!);
    for (const n of nets) {
      kv(`  ${n.network}`, n.detail, n.enabled ? 'ok' : 'warn');
      if (!n.enabled) warnings++;
    }
    if (nets.some((n) => !n.enabled)) {
      step(
        'warn',
        'Some EVM networks are disabled on this Alchemy app',
        'Enable them at dashboard.alchemy.com → your app → Networks. Wallets on a disabled network cannot be scanned.'
      );
    }
  } else {
    step('warn', 'alchemy reachability skipped (no key)');
    warnings++;
  }
  if (helius.status === 'ok') {
    const r = await checkHeliusReachable(process.env.HELIUS_API_KEY!);
    kv('helius (solana mainnet)', r.message, r.status);
    trackResult(r);
  } else {
    step('warn', 'helius reachability skipped (no key)');
    warnings++;
  }

  // ── Data files ──
  section('Data files');
  const corpus = attempt(checkCorpus);
  kv('labeled-sybil corpus', corpus.message, corpus.status);
  trackResult(corpus);
  const exchanges = checkExchanges();
  kv('exchange allowlist', exchanges.message, exchanges.status);
  trackResult(exchanges);
  const feedback = attempt(checkFeedbackLog);
  kv('feedback log', feedback.message, feedback.status);
  trackResult(feedback);

  // ── Summary + exit ──
  console.error('');
  if (failures > 0) {
    console.error(
      `  ${icon.fail} ${c.bold(c.red(`${failures} failure(s)`))} ${c.text3(`+ ${warnings} warning(s)`)} — fix failures before scanning`
    );
    console.error('');
    return 1;
  }
  if (warnings > 0) {
    console.error(
      `  ${icon.warn} ${c.bold(c.amber(`${warnings} warning(s)`))} — scans will work but some features are limited`
    );
    console.error('');
    return 0;
  }
  done('All checks passed — ready to scan');
  return 0;
}
