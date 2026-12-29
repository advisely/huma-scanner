<p align="center">
  <img src="https://raw.githubusercontent.com/advisely/huma-scanner/main/scanner/assets/readme-hero.png" alt="HUMA Scanner. Which of these wallets move together? A graph of wallets in which one group shares a funder and an exit address." width="100%">
</p>

<h1 align="center">HUMA Scanner</h1>

<p align="center">
  Find the wallets on your airdrop list that move together, see the evidence for each one,<br>
  and hand over a signed report that anyone can check.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@huma-protocol/scanner"><img src="https://img.shields.io/npm/v/@huma-protocol/scanner?color=0FA46E&label=npm" alt="npm version"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.23.2-0FA46E" alt="Node 22.23.2 or later">
  <a href="#how-well-it-works"><img src="https://img.shields.io/badge/ROC--AUC-0.7663-0FA46E" alt="ROC-AUC 0.7663"></a>
  <a href="https://github.com/advisely/huma-scanner/blob/main/scanner/LICENSE"><img src="https://img.shields.io/badge/license-BUSL--1.1-555555" alt="License BUSL-1.1"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#how-well-it-works">How well it works</a> ·
  <a href="#your-list">Your list</a> ·
  <a href="#check-a-report">Check a report</a> ·
  <a href="#reference">Reference</a>
</p>

---

An airdrop list holds addresses, not people. One operator can hold hundreds of them. HUMA Scanner reads the public
on-chain history of every wallet on your list, compares the wallets with each other, and ranks them from 0 (high risk)
to 100 (low risk).

- **Evidence for every wallet.** Each score comes with its reasons, such as *"Shared funder (0x8f2a…4b3a) with 14 other
  wallet(s) in cohort"*. You decide what to do with it.
- **Signed reports.** Every report carries an Ed25519 signature. The recipient can check it offline, without an account
  and without asking us.
- **Runs on your machine.** There is no HUMA server and no account. Your own Alchemy and Helius keys do the reading, and
  the free tiers are enough for most lists.
- **Published accuracy, misses included.** We measured the scanner on 2,000 wallets and publish what it gets wrong.

## Quick start

You need Node 22.23.2 or later, and free API keys from [Alchemy](https://dashboard.alchemy.com) (EVM networks) and
[Helius](https://dashboard.helius.dev) (Solana). Use a new folder for each project.

```bash
npm install -g @huma-protocol/scanner

huma init                    # asks for your API keys, creates your signing key
huma-fetch-corpus            # downloads the public list of known sybil wallets
huma doctor                  # checks keys and networks before you spend anything
huma scan ./eligibility.csv  # writes the report to ./out
```

A list can be as simple as this:

```csv
address,chain,label
0xd8da6bf26964af9d7eed9e03e53415d37aa96045,ethereum,alice
name.eth,base,bob
```

## What you get

A scan of `eligibility.csv` writes these files to `./out`:

| File | What it is for |
|---|---|
| `eligibility.json` | The signed report. Take decisions from this one |
| `eligibility.html`, `.md` | The same results to read and share |
| `eligibility.high-risk.csv`, `.review.csv`, `.clean.csv`, `.contracts.csv` | One list per outcome, with score and reasons |
| `eligibility.clusters.csv` | Which wallets belong together |
| `eligibility.feedback-template.csv` | Fill in what you found out, then import it with `huma feedback` |

Every wallet ends up in one of these groups:

| Score | Recommendation | Meaning |
|---|---|---|
| 0–59 | `exclude` | Strong signs that the wallet acts together with others |
| 60–79 | `review` | Some signs. A person should look |
| 80–100 | `accept` | No strong signs found. That is not proof of a real user |

You can move both limits with `--thresholds=60:80`. Contracts are listed separately.

## How it works

Four checks compare the wallets on your list with each other:

| Check | What it looks for |
|---|---|
| Shared funder | Wallets that got their first funds from the same address. Known exchange wallets do not count |
| Sync timing | Wallets whose first activity falls in the same 4-hour window |
| Common exit | Wallets that send to the same address. Addresses that 20% or more of the list uses do not count |
| Cluster overlap | The wallet, its funder or its exit is on the list of known sybil wallets |

Wallet age and number of transactions are shown but do not change the score. We measured them, and they made the result
worse.

## How well it works

Measured on 2,000 Ethereum wallets: 1,000 known sybils, and 1,000 wallets that had used bridges and layer-2
deposits, as airdrop users do, and that nobody had flagged.

| Measure | Result |
|---|---|
| ROC-AUC | **0.7663** |
| Unflagged wallets that score below 60 | **9.50%** |
| Known sybils that score 60 or higher | **62.10%** |

**It misses about 3 in 5 sybils at the default limit.** Use it to rank wallets and to collect evidence, not to ban
wallets automatically.

Four more things to know before you rely on it:

- **Your list of known sybils is smaller than ours.** The measurement used 24,836 labels from LayerZero and Hop.
  `huma-fetch-corpus` downloads the LayerZero part, about 21,000. We have not measured the scanner with that part alone.
  Without any list, the fourth check is off.
- **Other campaigns may score differently.** The 1,000 known sybils and most of our labels come from the same LayerZero
  list. We have not tested against sybils from another campaign.
- **Solana scores look better than they are.** There are no known Solana sybils in the list, so only three of the four
  checks can work. The signed report says so.
- **Scores depend on the list.** A wallet that looks fine in a small list can be flagged in a larger one that also holds
  its partners. Scan the whole list at once.

An earlier version of this page quoted 0.9309. That figure compared sybils with ordinary Ethereum users instead of
airdrop users. On the realistic group the same scorer got 0.4002, worse than a coin toss. We fixed the two defects behind
it and retired the number. The full story, the threshold table and the experiments that failed are in
[METHODOLOGY.md](https://github.com/advisely/huma-scanner/blob/main/scanner/METHODOLOGY.md).

## Your list

A CSV with a header row. `address` and `chain` are required, the rest is optional.

| Column | Content |
|---|---|
| `address` | A `0x` address, a Solana address or an ENS name |
| `chain` | `ethereum` (or `evm`), `base`, `arbitrum`, `optimism`, `polygon`, `avalanche`, `solana` |
| `label` | Your own note. It appears in the report, so leave out private data |
| `allocation_usd`, `allocation_tokens` | What the wallet would receive. The report then adds up the amounts per group |

Lists from Excel work too: commas, semicolons or tabs between the columns, and quotes around a value that contains one.
A wallet that appears twice on the same network counts once. A row that starts with `#` is skipped. If the scanner cannot
read a row, it stops before the scan and tells you which one, so no wallet goes missing without notice.

Any token on these networks is covered, because the scanner looks at addresses and not at tokens. Bitcoin, Lightning,
Cardano, XRP, Tron and Polkadot are not supported.

If Alchemy answers that a network "is not enabled for this app", switch it on in the Alchemy dashboard under your app →
Networks. `huma doctor` shows the state of each one.

### Long scans

Progress is saved to disk. If a scan stops, because of Ctrl-C, a lost connection or a used-up quota, run the same command
again and it continues.

If some wallets still cannot be read, the scan exits with code 3 and signs nothing, so an incomplete scan cannot pass for
a complete one. Run it again, or add `--allow-partial` to get a report that says in its signed part how many wallets are
missing.

The Alchemy free tier covers about 66,000 EVM wallets a month. The scan shows its estimated cost before it starts.

## Check a report

```bash
huma verify ./out/eligibility.json --public-key=<the sender's public key>
```

Get the public key from the sender through a separate channel, such as their website or a call. A key that arrives
together with the report proves nothing about who signed it.

When you sign a report, your public key is the `HUMA_PUBLIC_KEY_B64` line that `huma init` wrote to `.env`. Send only
that line, never the file.

To check reports in your own code:

```ts
import { parseReport, verifyReport } from '@huma-protocol/sdk';

const report = parseReport(text); // the content of the .json file
const ok = await verifyReport(report, publicKeyBase64);
```

[`@huma-protocol/sdk`](https://www.npmjs.com/package/@huma-protocol/sdk) is licensed Apache-2.0, so you can build it into
anything.

The signature covers the scores and also what they rest on: thresholds, algorithm version, a hash of the sybil list, the
network of each wallet, wallets without any history, and wallets that could not be read.

## After the airdrop

Tell the scanner what you found out, and the next scan uses it:

```bash
huma feedback 0x1234567890abcdef1234567890abcdef12345678=sybil --source=my-review
huma feedback --file ./out/eligibility.feedback-template.csv
huma diff ./out/before.json ./out/after.json
```

The template lists every wallet of the scan. Fill in the `outcome` of the ones you know and leave the rest empty. If a row
has a mistake, nothing is imported and you get the row number.

Your feedback stays in `./data/feedback.csv` on your machine.

## What leaves your machine

The addresses you scan go to Alchemy and Helius, under your own keys, because that is where the on-chain history comes
from. `huma-fetch-corpus` downloads from GitHub, and `huma update` asks the npm registry for the latest version. Nothing
goes to HUMA.

`huma init` stores your API keys and your signing key in `.env` in the current folder. Do not commit or share that file,
and do not run a scan in a folder that someone else sent you.

## Reference

| Command | What it does |
|---|---|
| `huma init` | Asks for API keys and creates your signing key |
| `huma doctor` | Checks keys, networks, the sybil list and the output folder |
| `huma scan <list.csv>` | Scores a list. `-` reads it from stdin |
| `huma verify <report.json>` | Checks the signature of a report |
| `huma diff <old.json> <new.json>` | Shows what changed between two reports |
| `huma feedback <address>=<outcome>` | Records `sybil` or `legitimate` for a wallet |
| `huma update` | Installs the latest version. `--check` only looks |
| `huma completions <bash\|zsh\|fish>` | Prints the shell completion script |
| `huma-fetch-corpus` | Downloads the list of known sybils to `./data`, and **replaces** the one that is there. `--append` keeps it |

The options you are most likely to need for `huma scan` (all of them: `huma --help`):

| Option | What it does |
|---|---|
| `--out=<path>` | Where to write, without a file extension. Default `./out/<name of the list>` |
| `--thresholds=60:80` | Limits for `exclude` and `accept` |
| `--allow-partial` | Sign a report even when some wallets could not be read |
| `--explain` | Explain every wallet in plain English |
| `--quiet` | Print only the path of the report |
| `--keep-state` | Keep the data that was read, to score the same list again without new requests |

| Exit code | Meaning |
|---|---|
| 0 | Done. For `verify`: the signature is valid |
| 1 | It could not run: a missing key, file or connection, or a report that cannot be read |
| 2 | Something in the command or in a list is wrong, or a signature is **not** valid |
| 3 | The scan is incomplete and nothing was signed. Run it again to continue |

`huma doctor` exits with 0 when there are only warnings, and with 1 when a check failed.

## Working on the code

```bash
git clone https://github.com/advisely/huma-scanner && cd huma-scanner/scanner
pnpm install
pnpm test && pnpm typecheck && pnpm lint
pnpm scan examples/sample-wallets.csv
```

`pnpm audits` runs the extra checks (gitleaks, Trivy, shellcheck, knip). Changes are listed in
[CHANGELOG.md](https://github.com/advisely/huma-scanner/blob/main/scanner/CHANGELOG.md), and bugs go to the
[issue tracker](https://github.com/advisely/huma-scanner/issues).

## License

[Business Source License 1.1](https://github.com/advisely/huma-scanner/blob/main/scanner/LICENSE). You may use the scanner
for your own lists, in production too. You may not offer it, or something largely based on it, to others as a hosted or
commercial scoring service. On 2030-01-01 it becomes Apache 2.0.
