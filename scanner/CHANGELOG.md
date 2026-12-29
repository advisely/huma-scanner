# Changelog

`@huma-protocol/scanner` and `@huma-protocol/sdk` always carry the same version number.

## 0.8.1 (2026-12-29)

The first 0.8 version on npm. It holds everything listed under 0.8.0, which was not published there.

- The license names an address that works for questions about other licensing arrangements.
- Coming from 0.7.0, install it with `npm install -g @huma-protocol/scanner@latest`. The `huma update` of 0.7.0 looks for
  new versions in the wrong place and fails.

## 0.8.0 (2026-12-29)

Scores did not change: the algorithm is still `wallet-graph-v0.3.1`, and the 2,000 evaluation wallets get the same
scores as before. Reports signed with older versions still verify.

### Scan again the lists you scanned with 0.7.0 or earlier

Four defects could give you a wrong picture of a list:

- **The readable reports used old limits.** The `.md` and `.html` files and `--explain` still used 30 and 60. A wallet
  with a score from 30 to 59 appeared under "review" while the signed `.json` said `exclude`, and one from 60 to 79
  appeared as clean while it said `review`.
- **An incomplete scan could look finished.** When wallets could not be read, the scan still signed a report, deleted its
  saved progress and exited with 0. The signed part did say `partial`.
- **On Solana, some failed requests were hidden.** When the provider refused a request, for example because a quota was
  used up, the scan went on without that data, and the wallet could get a better score than it should.
- **Repeated wallets distorted the result.** A wallet that was listed twice counted as two partners of every wallet in its
  group, and a wallet listed on two networks got the same evidence on both.

### Breaking changes

- An incomplete scan exits with **3**, signs nothing and keeps its progress. Run the same command again to continue, or
  add `--allow-partial` to sign what was read.
- Unknown options and extra arguments exit with **2** in every command. Before, only `huma scan` refused unknown options,
  and a second list was ignored.
- A row with an invalid address, network or amount stops the scan before the first request and names the row.
- `huma verify` looks for the public key in this order: `--public-key`, the `HUMA_PUBLIC_KEY_B64` variable,
  `~/.huma/pk.b64`, then `.env` in the current folder. A match with that last one is called a self-check, because it only
  shows that the report did not change since you signed it.
- SDK: `verifyReport` rejects a malformed signature. In reports signed with 0.8.0 or later it also rejects a changed
  `public_key_id`.

### New

- The signature now also covers the limits, a hash and the size of the sybil list, the name of the signing key, the
  network of each wallet, and the number of wallets without any activity.
- Lists from Excel: semicolons or tabs between the columns, quoted values, and amounts such as `$1,250.00`.
- `huma feedback --file` accepts the feedback template that a scan writes. It imports every row, or none if one has a
  mistake.
- `huma diff` compares each wallet per network.
- A lost connection is retried, too. A scan stops early when the provider keeps failing, and continues later.
- SDK: `parseReport(text)` refuses a file in which a key is written twice.
- A new README, and the evaluation in its own file,
  [METHODOLOGY.md](https://github.com/advisely/huma-scanner/blob/main/scanner/METHODOLOGY.md).

### Fixed

- A wallet that is listed twice, or once by name and once by address, counts once.
- Text from a list or a report can no longer act as a formula, a link or a terminal command in the files and output.
- The HTML report loads nothing from the internet.
- Feedback cannot lower the confidence of a label that is already in the sybil list.
- `huma update` installs an exact version, and a typo no longer starts an update.
- `huma init`, `huma doctor` and `huma-fetch-corpus` have `--help`. Before, `huma-fetch-corpus --help` or a mistyped
  `--append` downloaded the list and replaced yours.

## 0.7.0 (2026-09-02)

- Needs Node 22.23.2 or later. Node 20 no longer gets security fixes.
- `huma doctor` reads the required Node version from the package.

## 0.6.1 (2026-09-02)

- First public release.
