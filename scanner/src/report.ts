// Markdown report renderer — the artifact we hand to pilot customers.

import {
  type Band,
  CAVEATS,
  HOW_TO_VERIFY,
  bandOf,
  bandRanges,
  corpusLine,
  groupByBand,
  reportWarnings,
} from './bands.js';
import type { SignedReport } from './score-and-sign.js';
import { markdown } from './text.js';

const BADGE: Record<Band, string> = { contract: '🤖', high: '🔴', review: '🟡', clean: '🟢' };

export function renderMarkdown(signed: SignedReport): string {
  const sorted = [...signed.wallets].sort((a, b) => a.score - b.score);
  const bands = groupByBand(sorted);
  const ranges = bandRanges(signed.thresholds);

  const lines: string[] = [];
  lines.push('# HUMA Sybil-Risk Scan Report');
  lines.push('');
  lines.push(`**Scanned at:** ${signed.scanned_at}`);
  lines.push(`**Cohort size:** ${signed.cohort_size} wallets`);
  if (signed.duplicates_removed) {
    lines.push(`**Duplicate rows removed:** ${signed.duplicates_removed}`);
  }
  lines.push(`**Algorithm version:** \`${signed.algorithm_version}\``);
  const corpus = corpusLine(signed);
  if (corpus) {
    lines.push(`**Sybil labels:** ${corpus.entries} (sha256 \`${markdown(corpus.hash)}\`)`);
  }
  lines.push(`**Public key id:** \`${signed.public_key_id}\``);
  lines.push(`**Signature:** \`${signed.signature.slice(0, 40)}…\``);
  lines.push('');
  for (const warning of reportWarnings(signed)) {
    lines.push(`> ⚠ **${warning}**`);
    lines.push('');
  }
  lines.push('---');
  lines.push('');

  lines.push('## Executive summary');
  lines.push('');
  lines.push('| Segment | Count | Wallets |');
  lines.push('|---|---|---|');
  const row = (name: string, count: number) =>
    lines.push(`| ${name} | ${count} | ${count ? 'See table below' : '—'} |`);
  row(`${BADGE.contract} Contract address (exclude)`, bands.contract.length);
  row(`${BADGE.high} High risk (${ranges.high})`, bands.high.length);
  row(`${BADGE.review} Review (${ranges.review})`, bands.review.length);
  row(`${BADGE.clean} Clean (${ranges.clean})`, bands.clean.length);
  lines.push('');

  lines.push(
    `**Bands used:** exclude: ${ranges.high} · review: ${ranges.review} · accept: ${ranges.clean}. Adjust to your false-positive tolerance.`
  );
  lines.push('');
  lines.push(
    '> **Decision-support, not autonomous denylist.** Every flag has the cohort evidence below — review before acting.'
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## Wallet scores');
  lines.push('');
  lines.push('| Score | Confidence | Chain | Address | Label | Age (d) | Tx count |');
  lines.push('|---:|---:|---|---|---|---:|---:|');
  for (const w of sorted) {
    lines.push(
      `| ${BADGE[bandOf(w)]} **${w.score}** | ${w.confidence.toFixed(2)} | ${markdown(w.network ?? w.chain)} | \`${short(w.address)}\` | ${w.label ? markdown(w.label) : '—'} | ${w.age_days ?? '—'} | ${w.tx_count} |`
    );
  }
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## Per-wallet evidence');
  lines.push('');
  for (const w of sorted) {
    lines.push(
      `### ${BADGE[bandOf(w)]} ${markdown(short(w.address))} · score ${w.score} · confidence ${w.confidence.toFixed(2)}`
    );
    lines.push('');
    if (w.resolved_address) lines.push(`- **Resolved address:** ${markdown(w.resolved_address)}`);
    lines.push(`- **Chain:** ${markdown(w.network ?? w.chain)}`);
    lines.push(`- **Full address:** \`${w.address}\``);
    if (w.label) lines.push(`- **Label:** ${markdown(w.label)}`);
    if (w.age_days !== null) lines.push(`- **Age:** ${w.age_days} days`);
    lines.push(`- **Tx count (probed):** ${w.tx_count}`);
    lines.push('');
    lines.push('**Cohort evidence:**');
    for (const e of w.features.evidence) lines.push(`- ${markdown(e)}`);
    if (w.features.shared_funder_with.length) {
      lines.push(
        `  - Shared funder with: ${w.features.shared_funder_with.map((a) => `\`${short(a)}\``).join(', ')}`
      );
    }
    if (w.features.sync_timing_with.length) {
      lines.push(
        `  - Sync timing with: ${w.features.sync_timing_with.map((a) => `\`${short(a)}\``).join(', ')}`
      );
    }
    if (w.features.common_exit_with.length) {
      lines.push(
        `  - Common exit with: ${w.features.common_exit_with.map((a) => `\`${short(a)}\``).join(', ')}`
      );
    }
    if (w.features.cluster_overlap_hits.length) {
      lines.push('  - **Corpus overlap hits** (labeled-sybil corpus):');
      for (const h of w.features.cluster_overlap_hits.slice(0, 8)) {
        const tag =
          h.kind === 'direct' ? '🎯 direct' : h.kind === 'funder' ? '↑ via funder' : '↓ via exit';
        const note = h.notes ? ` — ${markdown(h.notes)}` : '';
        lines.push(
          `    - ${tag}: \`${short(h.address)}\` · source=${markdown(h.source)} · conf=${h.confidence.toFixed(2)}${note}`
        );
      }
    }
    lines.push('');
    lines.push('**Signal breakdown:**');
    lines.push('');
    lines.push('| Source | Contribution | Max |');
    lines.push('|---|---:|---:|');
    for (const s of w.signal_breakdown) {
      const sign = s.kind === 'negative' ? '' : '+';
      lines.push(`| ${s.source} | ${sign}${s.contribution.toFixed(1)} | ${s.max} |`);
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  lines.push('## Verifying this report');
  lines.push('');
  lines.push(HOW_TO_VERIFY);
  lines.push('');
  lines.push('## Caveats');
  lines.push('');
  for (const caveat of CAVEATS) lines.push(`- ${caveat}`);
  lines.push('');

  return lines.join('\n');
}

function short(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-6)}`;
}

export function renderJson(signed: SignedReport): string {
  return JSON.stringify(signed, null, 2);
}
