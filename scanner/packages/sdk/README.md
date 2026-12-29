# @huma-protocol/sdk

Check a signed [HUMA Scanner](https://www.npmjs.com/package/@huma-protocol/scanner) report in your own code, offline.
One dependency: `@noble/ed25519`.

## Install

```bash
npm install @huma-protocol/sdk
# or
pnpm add @huma-protocol/sdk
```

## Verify a report

```ts
import { parseReport, verifyReport } from '@huma-protocol/sdk';

const report = parseReport(text); // the content of the .json file
const ok = await verifyReport(report, publicKeyBase64);
if (!ok) throw new Error('not signed by this key, or changed after signing');
```

- **Use `parseReport`, not `JSON.parse`.** It refuses files that two programs could read differently.
- **Get the public key through a separate channel**, such as the sender's website. A key that arrives with the report
  proves nothing about who signed it.
- **Accept a report only when the result is `true`.** `verifyReport` returns `false` when the signature does not match the
  key, also when the key itself is unusable. It throws `VerifyError` when the report is malformed.

### What the signature covers

Everything except `signature` and `public_key_id`. That includes the scores and also the `thresholds`, the algorithm
version, the hash of the list of known sybils, the network of each wallet, and `partial` when some wallets could not be
read. `public_key_id` is only a label. Since 0.8.0 a report also carries `signer_key_id`, which is signed.

## Why

A token team can pass a report on, and everyone who receives it can check that nobody edited a score on the way.

## Public surface

```ts
parseReport(text) // SignedReport, or throws VerifyError
verifyReport(signed, publicKeyB64, opts?) // Promise<boolean>
canonicalize(value) // string — for cross-language verifier implementations
class VerifyError extends Error
interface SignedReport, ScanReport, ScoredWallet, FeatureScores, ...
```

## Not included

This package only **verifies**. To **sign** reports, run the HUMA scanner CLI (`huma scan`) — signing keys live with the operator.

## License

Apache-2.0. Deliberately permissive, and deliberately different from the scanner
(`@huma-protocol/scanner`, BUSL-1.1): this package contains no scoring logic —
only signature verification — and it is meant to be embedded wherever a HUMA
report needs checking, including in code that competes with us. A verifier
nobody is allowed to depend on verifies nothing.
