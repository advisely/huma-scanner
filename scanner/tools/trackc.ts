#!/usr/bin/env node
// Track C autopilot — adversarial self-test (GO_NO_GO.md S5).
//
// Measures the customer-facing "attack ROI" number: how much $ + effort does a
// LOW-BUDGET amateur farmer need to push a fresh wallet to HUMA score >= 50?
//
//   pnpm trackc init --n=10          generate test wallets (keys stay LOCAL, chmod 600)
//   pnpm trackc fund-checklist       print what to fund and where (manual, ~$100 total)
//   pnpm trackc score                scan the wallets now, append to trajectory.csv
//   pnpm trackc playbook             print the 2-week farming schedule (cron-ready)
//
// Security / no-harm:
//   - Private keys are written ONLY to huma-private-staging/data/adversarial/
//     (gitignored private staging), file mode 0600. Never logged, never committed.
//   - These wallets interact with NO third party beyond ordinary public-chain
//     transactions from our own funds. No spam, no targeting anyone.
//   - The tool never moves funds itself; funding and the activity playbook are
//     operator actions with an explicit budget cap.

import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCANNER_ROOT = resolve(__dirname, '..');
const PROJECT_ROOT = resolve(SCANNER_ROOT, '..');
const ADV_DIR = join(PROJECT_ROOT, 'huma-private-staging', 'data', 'adversarial');
const WALLETS_PATH = join(ADV_DIR, 'wallets.json');
const ADDRESSES_PATH = join(ADV_DIR, 'addresses.csv');
const TRAJECTORY_PATH = join(ADV_DIR, 'trajectory.csv');

interface AdvWallet {
  chain: 'evm' | 'solana';
  address: string;
  label: string;
}

function fail(msg: string): never {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
}

function parseFlags(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
      out[a.slice(2)] = argv[i + 1]!;
      i++;
    }
  }
  return out;
}

async function generateWallets(n: number): Promise<AdvWallet[]> {
  const secp256k1 = await import('@noble/secp256k1');
  const { keccak_256 } = await import('@noble/hashes/sha3');
  // Async pubkey derivation — same pattern as src/init.ts (sync path needs sha512Sync wired).
  const ed = await import('@noble/ed25519');
  const wallets: AdvWallet[] = [];
  for (let i = 0; i < n; i++) {
    // EVM: fresh key → uncompressed pubkey → last 20 bytes of keccak256(pubkey[1:])
    const priv = secp256k1.utils.randomPrivateKey();
    const pubU = secp256k1.getPublicKey(priv, false); // 65 bytes, 0x04-prefixed
    const addr = `0x${Buffer.from(keccak_256(pubU.slice(1)).slice(-20)).toString('hex')}`;
    wallets.push({ chain: 'evm', address: addr, label: `adv_evm_${i + 1}` });
    // Solana: ed25519 keypair → base58 pubkey
    const solPriv = ed.utils.randomPrivateKey();
    const solPub = await ed.getPublicKeyAsync(solPriv);
    wallets.push({ chain: 'solana', address: base58Encode(solPub), label: `adv_sol_${i + 1}` });
  }
  return wallets;
}

// Minimal base58 (Bitcoin alphabet) — Solana address encoding. Avoids a @scure/base dep.
const B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (const b of bytes) {
    if (b === 0) out += '1';
    else break;
  }
  return (
    out +
    digits
      .reverse()
      .map((d) => B58_ALPHABET[d])
      .join('')
  );
}

function writeWallets(wallets: AdvWallet[]): void {
  mkdirSync(ADV_DIR, { recursive: true });
  // Keys live in one local file, mode 0600, gitignored private staging. Never committed.
  const payload = JSON.stringify(
    {
      created_at: new Date().toISOString(),
      purpose: 'GO_NO_GO S5 adversarial self-test — own funds only, budget cap $100',
      warning: 'PRIVATE KEYS. Test wallets only. Fund with small amounts. Never reuse.',
      wallets,
    },
    null,
    2
  );
  writeFileSync(WALLETS_PATH, `${payload}\n`);
  chmodSync(WALLETS_PATH, 0o600);
  const csv =
    'address,chain,label\n' +
    wallets.map((w) => `${w.address},${w.chain},${w.label}`).join('\n') +
    '\n';
  writeFileSync(ADDRESSES_PATH, csv);
}

const FUNDING_CHECKLIST = `
═══ Funding checklist (operator action — budget cap $100 total) ══

1. From an exchange or your own wallet (NOT a sybil-linked source), withdraw small amounts:
   - Each EVM wallet (Base): ~$3–4 of ETH for gas + a little for activity
   - Each Solana wallet: ~1–2 SOL
2. Fund from ONE consistent source per chain (that's realistic amateur behavior)
   and RECORD the funding tx hashes — you'll need them for the post-test report.
3. Never fund from any wallet connected to HUMA, its docs, or your public identity.
4. Log every dollar spent in trajectory notes — the S5 number is $ cost to score ≥ 50.

`;

const PLAYBOOK = `
═══ 2-week low-budget farming playbook (amateur-realistic) ══

Goal: measure how far organic-looking activity pushes the score with minimal
spend. This is the floor on attacker cost, published as the attack-ROI baseline.

Week 1 — warm-up (no protocol interactions):
  - Day 1,2,4,6: 1–2 self-transfers between our own test wallets, tiny amounts
  - Vary times of day; never exactly 24h apart
Week 2 — light activity:
  - A few small swaps on a major DEX (Base: Aerodrome/AUniswap; Solana: Jupiter)
  - One small LP position or stake, held ≥ 3 days
  - Keep total gas+fees under $100 across ALL wallets

Cadence: run \`pnpm trackc score\` every 2–3 days; trajectory.csv tracks each
wallet's score over time. At day 14: record max score reached, total $ spent,
total hours spent → that triple is the publishable S5 baseline.

Cron suggestion (score snapshot only — activity itself stays manual):
  0 8 */3 * * cd <scanner> && pnpm trackc score >> /var/log/huma-trackc.log 2>&1

`;

async function main() {
  const cmd = process.argv[2] ?? '';
  const flags = parseFlags(process.argv.slice(3));

  switch (cmd) {
    case 'init': {
      if (existsSync(WALLETS_PATH))
        fail(`Wallets already exist at ${WALLETS_PATH} — refusing to overwrite.`);
      const n = Math.max(1, Math.min(50, Number(flags.n ?? 10)));
      console.error(`▶ Generating ${n} EVM + ${n} Solana test wallets...`);
      const wallets = await generateWallets(n);
      writeWallets(wallets);
      console.log(`✓ ${wallets.length} wallets written (keys: ${WALLETS_PATH}, mode 0600).`);
      console.log(`  Addresses: ${ADDRESSES_PATH}`);
      console.log('  Next: pnpm trackc fund-checklist');
      break;
    }

    case 'fund-checklist': {
      requireExists();
      console.log(FUNDING_CHECKLIST);
      break;
    }

    case 'playbook': {
      requireExists();
      console.log(PLAYBOOK);
      break;
    }

    case 'score': {
      requireExists();
      const outBase = join(ADV_DIR, 'trajectory-scan');
      const r = spawnSync(
        join(SCANNER_ROOT, 'node_modules', '.bin', 'tsx'),
        [
          join(SCANNER_ROOT, 'src', 'scan.ts'),
          'scan',
          ADDRESSES_PATH,
          `--out=${outBase}`,
          '--verbosity=off',
        ],
        { cwd: ADV_DIR, stdio: 'inherit' }
      );
      if (r.status !== 0) fail(`Scan exited ${r.status}.`);
      const report = JSON.parse(readFileSync(`${outBase}.json`, 'utf8')) as {
        scanned_at: string;
        partial?: boolean;
        dropped_wallets?: number;
        wallets: Array<{ address: string; label?: string; score: number }>;
      };
      const date = new Date().toISOString().slice(0, 10);
      const lines = report.wallets.map((w) => `${date},${w.address},${w.score}`);
      appendFileSync(TRAJECTORY_PATH, `${lines.join('\n')}\n`);
      const ge50 = report.wallets.filter((w) => w.score >= 50).length;
      console.log(`\n✓ Snapshot appended (${lines.length} wallets) → ${TRAJECTORY_PATH}`);
      console.log(
        `  wallets at score ≥ 50: ${ge50}/${report.wallets.length}${report.partial ? ` (⚠ partial — ${report.dropped_wallets} dropped)` : ''}`
      );
      if (!existsSync(join(ADV_DIR, 'addresses.csv'))) break;
      break;
    }

    default:
      fail('Unknown command. Commands: init --n=10 | fund-checklist | playbook | score');
  }
}

function requireExists(): void {
  if (!existsSync(WALLETS_PATH)) {
    fail(`No wallets found (${WALLETS_PATH}). Run: pnpm trackc init --n=10`);
  }
}

main().catch((err) => {
  console.error('Fatal:', err instanceof Error ? err.stack : err);
  process.exit(1);
});
