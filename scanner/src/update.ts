// `huma update` — checks GitHub for the latest version and reinstalls if newer.
//
// Detects install method so it doesn't clobber a dev checkout. Three modes:
//   - dev:        in-repo checkout with .git/ present → never auto-update, suggest `git pull`
//   - linked:     installed via `npm link` or `pnpm link` → suggest re-link, don't reinstall
//   - global:     installed via `npm i -g ...` → safe to run the install command
//
// Version source: GitHub raw URL for package.json on the default branch. Override with
// HUMA_UPDATE_SOURCE env var (must be a URL that returns a JSON object with `version`).

import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bullet, c, done, fail, header, icon, kv, note, section, step } from './ui.js';

const DEFAULT_UPDATE_SOURCE =
  'https://raw.githubusercontent.com/advisely/huma-scanner/main/package.json';
const DEFAULT_INSTALL_CMD = 'npm install -g github:advisely/huma-scanner';

export interface UpdateOptions {
  packageRoot: string;
  currentVersion: string;
  checkOnly?: boolean;
}

type InstallMethod = 'dev' | 'linked' | 'global' | 'unknown';

export function detectInstallMethod(packageRoot: string): InstallMethod {
  // 1. In a git checkout? → dev mode
  if (existsSync(join(packageRoot, '.git'))) return 'dev';

  // 2. Has src/ directory? Then we're running from source (dev or linked-from-source).
  //    Published npm installs only ship dist/, not src/ (per the `files` field in package.json).
  if (existsSync(join(packageRoot, 'src'))) {
    // Distinguish "running from source via npm link" vs "running from the source repo itself"
    // by checking if anything in this tree (or its parent) is a symlink to elsewhere.
    if (packageRoot.includes('node_modules')) return 'linked';
    return 'dev';
  }

  // 3. Installed under node_modules with no src/ → truly published global install
  if (packageRoot.includes('node_modules')) {
    try {
      const stat = lstatSync(packageRoot);
      if (stat.isSymbolicLink()) return 'linked';
    } catch {
      /* fallthrough */
    }
    return 'global';
  }

  return 'unknown';
}

interface RemoteVersion {
  version: string;
  source: string;
}

async function fetchLatestVersion(sourceUrl: string): Promise<RemoteVersion> {
  const res = await fetch(sourceUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(
      `Could not fetch latest version (HTTP ${res.status} from ${sourceUrl}). ` +
        `Check that the repo exists and the URL is accessible.`
    );
  }
  const body = (await res.json()) as { version?: unknown };
  if (typeof body.version !== 'string') {
    throw new Error(`Response did not contain a string "version" field`);
  }
  return { version: body.version, source: sourceUrl };
}

// Returns true if `latest` is strictly newer than `current`, by semver-ish compare.
// Doesn't handle pre-release tags rigorously — fine for POC.
export function isNewer(current: string, latest: string): boolean {
  const parse = (v: string) =>
    v
      .replace(/^v/, '')
      .split('-')[0] // drop pre-release suffix
      ?.split('.')
      .map((n) => Number.parseInt(n, 10) || 0) ?? [];
  const c1 = parse(current);
  const c2 = parse(latest);
  for (let i = 0; i < Math.max(c1.length, c2.length); i++) {
    const a = c1[i] ?? 0;
    const b = c2[i] ?? 0;
    if (b > a) return true;
    if (b < a) return false;
  }
  return false; // equal
}

async function runInstallCommand(cmd: string): Promise<number> {
  const [bin, ...args] = cmd.split(/\s+/);
  if (!bin) throw new Error('Empty install command');
  return await new Promise<number>((resolve) => {
    const child = spawn(bin, args, { stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 0));
    child.on('error', () => resolve(1));
  });
}

export async function runUpdate(opts: UpdateOptions): Promise<number> {
  header('HUMA Update', `v${opts.currentVersion} → check + install latest`);

  // ── Detect how we were installed ──
  section('Install method');
  const method = detectInstallMethod(opts.packageRoot);
  kv('path', opts.packageRoot);
  kv('detected', method);

  if (method === 'dev') {
    note('You are running huma from a source checkout (src/ is present).');
    note('Update locally:  git pull && pnpm install && pnpm build');
    note('(Or, if you only want to refresh the linked binary: pnpm build.)');
    done(`No reinstall — dev mode (v${opts.currentVersion})`);
    return 0;
  }
  if (method === 'linked') {
    note('You are running huma via npm link / pnpm link to a source repo.');
    note('Update the linked source: cd <scanner-repo> && git pull && pnpm build');
    done(`No reinstall — linked mode (v${opts.currentVersion})`);
    return 0;
  }

  // ── Check remote version ──
  section('Checking latest version');
  const sourceUrl = process.env.HUMA_UPDATE_SOURCE ?? DEFAULT_UPDATE_SOURCE;
  bullet(`source: ${sourceUrl}`);
  let remote: RemoteVersion;
  try {
    remote = await fetchLatestVersion(sourceUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    fail('Version check failed', msg);
    return 1;
  }
  step('ok', `Latest: v${remote.version}`, `current: v${opts.currentVersion}`);

  if (!isNewer(opts.currentVersion, remote.version)) {
    done(`You're already on the latest version (v${opts.currentVersion})`);
    return 0;
  }

  // ── Install ──
  if (opts.checkOnly) {
    step('warn', `Update available: v${opts.currentVersion} → v${remote.version}`);
    note('Run `huma update` (without --check) to install.');
    return 0;
  }

  section('Installing update');
  const installCmd = process.env.HUMA_UPDATE_INSTALL_CMD ?? DEFAULT_INSTALL_CMD;
  bullet(`running: ${c.text2(installCmd)}`);
  console.error('');

  const exitCode = await runInstallCommand(installCmd);

  console.error('');
  if (exitCode === 0) {
    done(`Updated to v${remote.version}`);
    return 0;
  }
  fail(`Install command exited with code ${exitCode}`, `Command was: ${installCmd}`);
  return exitCode;
}

// Read self-version from package.json (passed by the caller so we don't double-resolve).
export function readSelfVersion(packageRoot: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
