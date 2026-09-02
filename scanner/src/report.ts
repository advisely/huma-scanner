// Markdown report renderer — the artifact we hand to pilot customers.

import type { ScoredWallet, SignedReport } from './score-and-sign.js';

export function renderMarkdown(signed: SignedReport): string {
  const sorted = [...signed.wallets].sort((a, b) => a.score - b.score);
  const high = sorted.filter((w) => w.score < 30);
  const mid = sorted.filter((w) => w.score >= 30 && w.score < 60);
  const clean = sorted.filter((w) => w.score >= 60);

  const lines: string[] = [];
  lines.push('# HUMA Sybil-Risk Scan Report');
  lines.push('');
  lines.push(`**Scanned at:** ${signed.scanned_at}`);
  lines.push(`**Cohort size:** ${signed.cohort_size} wallets`);
  lines.push(`**Algorithm version:** \`${signed.algorithm_version}\``);
  lines.push(`**Public key id:** \`${signed.public_key_id}\``);
  lines.push(`**Signature:** \`${signed.signature.slice(0, 40)}…\``);
  lines.push('');
  lines.push('---');
  lines.push('');

  const contracts = sorted.filter((w) => w.address_type === 'contract');

  lines.push('## Executive summary');
  lines.push('');
  lines.push('| Segment | Count | Wallets |');
  lines.push('|---|---|---|');
  lines.push(
    `| 🤖 Contract address (exclude) | ${contracts.length} | ${contracts.length ? 'See table below' : '—'} |`
  );
  lines.push(
    `| 🔴 High risk (score < 30, EOAs) | ${high.length - contracts.length} | ${high.length - contracts.length ? 'See table below' : '—'} |`
  );
  lines.push(`| 🟡 Review (30–59) | ${mid.length} | ${mid.length ? 'See table below' : '—'} |`);
  lines.push(`| 🟢 Clean (≥ 60) | ${clean.length} | ${clean.length ? 'See table below' : '—'} |`);
  lines.push('');

  lines.push(
    '**Recommended threshold:** exclude < 30 · review 30–59 · accept ≥ 60. Adjust based on your false-positive tolerance.'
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
      `| ${badge(w.score, w.address_type)} **${w.score}** | ${w.confidence.toFixed(2)} | ${w.chain} | \`${short(w.address)}\` | ${w.label ?? '—'} | ${w.age_days ?? '—'} | ${w.tx_count} |`
    );
  }
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## Per-wallet evidence');
  lines.push('');
  for (const w of sorted) {
    lines.push(
      `### ${badge(w.score, w.address_type)} ${short(w.address)} · score ${w.score} · confidence ${w.confidence.toFixed(2)}`
    );
    lines.push('');
    lines.push(`- **Chain:** ${w.chain}`);
    lines.push(`- **Full address:** \`${w.address}\``);
    if (w.label) lines.push(`- **Label:** ${w.label}`);
    if (w.age_days !== null) lines.push(`- **Age:** ${w.age_days} days`);
    lines.push(`- **Tx count (probed):** ${w.tx_count}`);
    lines.push('');
    lines.push('**Cohort evidence:**');
    for (const e of w.features.evidence) lines.push(`- ${e}`);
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
        const note = h.notes ? ` — ${h.notes}` : '';
        lines.push(
          `    - ${tag}: \`${short(h.address)}\` · source=${h.source} · conf=${h.confidence.toFixed(2)}${note}`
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
  lines.push(
    'This report is Ed25519-signed. Verify the signature against the public key registered at `huma_pk_poc_local` (POC stage — production keys ship via `/v1/verify`).'
  );
  lines.push('');
  lines.push('Use `verifyReport()` from `scanner/src/score-and-sign.ts`.');
  lines.push('');
  lines.push('## Caveats');
  lines.push('');
  lines.push(
    '- **Scanner v0.2.** Four cohort features active: shared funder, sync timing, common exit, **cluster overlap** (against the labeled-sybil corpus). Gas-pattern similarity and quest-completion timing are planned for Phase 2.'
  );
  lines.push(
    '- Scores are **cohort-relative**. A wallet that scores clean in this scan may flag in a larger cohort where its peers become visible.'
  );
  lines.push('- Free-tier RPC limits cap probe depth. Recent activity is sampled, not exhaustive.');
  lines.push('');

  return lines.join('\n');
}

function badge(score: number, addressType?: string): string {
  if (addressType === 'contract') return '🤖';
  if (score >= 60) return '🟢';
  if (score >= 30) return '🟡';
  return '🔴';
}

function short(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-6)}`;
}

export function renderJson(signed: SignedReport): string {
  return JSON.stringify(signed, null, 2);
}
