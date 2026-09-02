# CLAUDE.md — Contributing to HUMA Scanner

> This file is loaded by Claude Code at the start of every session in this repo. It contains the **technical contributing guidelines** for the public scanner — coding style, build/test commands, security-by-default rules.
>
> Strategy, roadmap, sales playbook, and project-internal context live in a separate private repo. This is intentional: the scanner is open-source so anyone can audit how scoring works; the business strategy is not open-source.

---

## What this repo is

The HUMA scanner is a CLI + verifier SDK for scoring wallet addresses for sybil risk. Input: a CSV of EVM/Solana wallets. Output: a signed JSON report (Ed25519) + a Markdown report + a styled HTML report, scoring each wallet 0–100 with a per-wallet breakdown.

**Concretely:**
- `scanner/src/` — the CLI (Node 20+, TypeScript strict)
- `packages/sdk/` — `@huma/sdk`, the zero-dep verifier consumers can `npm install`
- `scanner/tools/` — ingest helpers (LayerZero corpus, GitHub Issues scraper, etc.)
- `pi/` — infrastructure scripts for running the optional corpus accumulator on a Raspberry Pi 5
- `demo/` — landing pages (static HTML)

The scanner ships with public-baseline corpus stubs (`data/sybil-corpus.example.csv`, `data/exchanges.example.csv`). Operators with access to the proprietary aggregated corpus can overlay it via `scanner/tools/fetch-private-corpus.sh`.

---

## Build + test

```bash
# Install deps (uses pnpm workspaces — root + packages/sdk)
pnpm install

# Typecheck
cd scanner && ./node_modules/.bin/tsc --noEmit

# Run the test suite
./node_modules/.bin/vitest run

# Lint + format
./node_modules/.bin/biome check src/ tools/
./node_modules/.bin/biome check --write src/ tools/   # auto-fix

# Run the CLI locally
pnpm scan examples/sample-wallets.csv

# Build SDK + scanner
pnpm --filter @huma/sdk build
cd scanner && pnpm build
```

All tests must pass + typecheck must be clean before opening a PR.

---

## Coding style

- **TypeScript everywhere.** Strict mode. No `any` without a comment explaining why.
- **Biome for lint + format.** No ESLint, no Prettier (one tool, fewer fights).
- **Imports:** ES module style, `.js` extensions in import paths (Node's ESM resolution requirement).
- **File naming:** kebab-case (`scan-state.ts`), tests colocated as `*.test.ts`.
- **Function naming:** camelCase. Types/components: PascalCase. Constants: SCREAMING_SNAKE.
- **Errors:** every CLI subcommand returns an exit code per the table in `README.md`. Never throw to the user without a clear message.
- **Logging:** structured strings. Use `console.error` for human-readable progress, `console.log` only for pipeable output (file paths, JSON).
- **Comments:** explain WHY, not WHAT. Skip if removing the comment wouldn't confuse a future reader. Don't reference current tasks or PR numbers — those belong in commit messages.

---

## Security-by-default

- **Never log secrets.** API keys, signing private keys, GitHub tokens — none of these should appear in any output (even error messages).
- **Never trust input.** CSV parsing handles RFC 4180 quoting; ENS resolution validates against the public registry; never `eval` user data.
- **Format-string injection:** use constant first-arg with `console.log`/`console.warn` when interpolating user-controlled values (`console.warn('failed for %s', userValue)` not `` console.warn(`failed for ${userValue}`) `` if `userValue` could contain `%s`).
- **Path traversal:** all file writes go through `path.join` with `process.cwd()` or the package root — never concatenate user input into paths.
- **Cryptography:** we use `@noble/ed25519` (signing) and `@noble/hashes` (keccak256). Don't add new crypto deps without discussion.
- **Canonical JSON:** the signature covers a deterministic serialization (sorted keys, no whitespace). Don't change `canonicalize.ts` without bumping a major version of `@huma/sdk` — it's a wire-format contract.

When in doubt, prefer the secure-by-default libraries listed at https://github.com/tldrsec/awesome-secure-defaults.

---

## Architectural rules

These are non-negotiable:

1. **No blockchain libraries.** No `@solana/web3.js`, no `ethers`, no `viem`, no wagmi. The signing path uses `@noble/ed25519`; the ENS path uses raw `eth_call`. If a feature seems to need a blockchain library, it probably doesn't fit the scanner's scope.
2. **Stateless CLI.** Every command is idempotent. The only persistent state is the corpus file + the optional `data/feedback.csv` log.
3. **Signals are append-only.** `data/feedback.csv` and the Pi's Postgres `ingest_runs` table never delete rows — only insert.
4. **No PII.** Wallet addresses are pseudonymous (fine). Never associate a wallet with an off-chain identifier from a private source.
5. **Every score response is signed.** A response without an Ed25519 signature is a bug, never a feature flag.
6. **No half-finished implementations.** Either it works end-to-end with tests or it doesn't merge.

---

## Pull request flow

1. Branch from `main`: `git checkout -b feat/<short-description>`
2. Make the change. Add tests in the same commit (not a separate "add tests" PR).
3. Run `./node_modules/.bin/biome check src/ tools/ && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`
4. Commit with a conventional message: `feat:`, `fix:`, `chore:`, `docs:`, `test:`
5. Open a PR. Describe what changed + what tests cover the change.
6. CI must be green to merge.

---

## What's NOT in this repo

These live in a separate private repo because they're not appropriate for open-source:

- The aggregated proprietary corpus (`data/sybil-corpus.csv` — gitignored here)
- The expanded CEX wallet list beyond the public baseline (`data/exchanges.csv` — gitignored here)
- Business strategy + sales playbook
- Operator outreach tracker
- Pilot customer records

The scanner is fully functional without these — it uses the public baselines that ship with the package.

---

## Reporting security issues

If you find a vulnerability in scoring, signing, or verification: please **do not open a public issue**. Email security@huma.dev (PGP key forthcoming). We'll respond within 72 hours.

For non-security bugs: regular GitHub issues are fine.

---

## License

See `LICENSE` (BUSL-1.1). The TL;DR: source-available, but if you build a competing service that uses the same scoring methodology, that requires a commercial license. Personal use, audit, security research, and contribution are explicitly welcome.
