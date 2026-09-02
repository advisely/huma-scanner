// Standalone HTML report renderer.
// Produces a single-file styled page per scan — same aesthetic as ../../demo/index.html
// (dark mode, pulse green, JetBrains Mono numerics, Linear/Vercel-adjacent).
//
// No JavaScript, no external dependencies beyond Google Fonts. Safe to send as an
// email attachment or screenshot for a pilot customer.

import type { ScoredWallet, SignedReport } from './score-and-sign.js';

const HTML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPE[c] ?? c);
}

function short(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

function scoreColor(score: number, addressType?: string): string {
  if (addressType === 'contract') return '#A1A1AA'; // grey — not a human, not a sybil
  if (score >= 60) return '#0FA46E';
  if (score >= 30) return '#F59E0B';
  return '#DC2626';
}

function ringSvg(score: number, color: string): string {
  const r = 56;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - score / 100);
  return `
    <svg viewBox="0 0 140 140" class="ring">
      <circle class="ring-bg" cx="70" cy="70" r="${r}"/>
      <circle class="ring-fg" cx="70" cy="70" r="${r}"
        stroke-dasharray="${c}" stroke-dashoffset="${offset}"
        style="stroke: ${color};"/>
    </svg>`;
}

function renderWalletCard(w: ScoredWallet): string {
  const isContract = w.address_type === 'contract';
  const color = scoreColor(w.score, w.address_type);
  const displayScore = isContract ? '🤖' : String(w.score);
  const displayLabel = isContract ? 'contract' : 'score';
  const evidence = w.features.evidence.map((e) => `<li>${esc(e)}</li>`).join('');
  const corpusHits = w.features.cluster_overlap_hits
    .slice(0, 8)
    .map((h) => {
      const tag =
        h.kind === 'direct' ? '🎯 direct' : h.kind === 'funder' ? '↑ via funder' : '↓ via exit';
      const notes = h.notes ? ` — ${esc(h.notes)}` : '';
      return `<li><span class="hit-tag">${esc(tag)}</span> <code>${esc(short(h.address))}</code> · source=<strong>${esc(h.source)}</strong> · conf=${h.confidence.toFixed(2)}${notes}</li>`;
    })
    .join('');

  const breakdownRows = w.signal_breakdown
    .map((s) => {
      const sign = s.kind === 'negative' ? '' : '+';
      const cls = s.kind === 'negative' ? 'neg' : 'pos';
      const pct = Math.min(100, (Math.abs(s.contribution) / Math.abs(s.max || 1)) * 100);
      return `
        <div class="bd-row">
          <span class="bd-src">${esc(s.source)}</span>
          <div class="bd-bar-bg"><div class="bd-bar-fg ${cls}" style="width:${pct}%"></div></div>
          <span class="bd-val ${cls}">${sign}${s.contribution.toFixed(1)}</span>
        </div>`;
    })
    .join('');

  return `
  <article class="wallet">
    <header class="wallet-head">
      <div class="ring-wrap" style="--ring-color: ${color}">
        ${ringSvg(isContract ? 100 : w.score, color)}
        <div class="ring-text">
          <span class="ring-num" style="color: ${color}; font-size: ${isContract ? '32px' : '38px'}">${displayScore}</span>
          <span class="ring-label">${displayLabel}</span>
        </div>
      </div>
      <div class="wallet-meta">
        <div class="wallet-type">${esc(w.chain)}${w.label ? ` · ${esc(w.label)}` : ''}</div>
        <div class="wallet-addr"><code>${esc(w.address)}</code></div>
        <div class="stat-row">
          <div class="stat"><span class="stat-v">${w.confidence.toFixed(2)}</span><span class="stat-k">confidence</span></div>
          <div class="stat"><span class="stat-v">${w.age_days ?? '—'}</span><span class="stat-k">age days</span></div>
          <div class="stat"><span class="stat-v">${w.tx_count}</span><span class="stat-k">tx count</span></div>
        </div>
      </div>
    </header>

    <section class="wallet-evidence">
      <h3>Evidence</h3>
      <ul>${evidence}</ul>
      ${corpusHits ? `<h3>Corpus overlap hits</h3><ul class="hits">${corpusHits}</ul>` : ''}
    </section>

    <section class="wallet-breakdown">
      <h3>Signal breakdown</h3>
      <div class="bd">${breakdownRows}</div>
    </section>
  </article>`;
}

export function renderHtml(signed: SignedReport): string {
  const sorted = [...signed.wallets].sort((a, b) => a.score - b.score);
  const contracts = sorted.filter((w) => w.address_type === 'contract');
  const eoas = sorted.filter((w) => w.address_type !== 'contract');
  const high = eoas.filter((w) => w.score < 30);
  const mid = eoas.filter((w) => w.score >= 30 && w.score < 60);
  const clean = eoas.filter((w) => w.score >= 60);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>HUMA scan — ${esc(signed.scanned_at)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root {
    --bg-0: #0A0A0B; --bg-1: #111114; --bg-2: #18181B; --bg-3: #1F1F23; --bg-4: #27272A;
    --border: #27272A; --border-strong: #3F3F46;
    --text-0: #FAFAFA; --text-1: #D4D4D8; --text-2: #A1A1AA; --text-3: #71717A;
    --pulse: #0FA46E; --pulse-bright: #14C485; --pulse-glow: rgba(15, 164, 110, 0.15);
    --red: #DC2626; --red-soft: #FCA5A5;
    --amber: #F59E0B; --amber-soft: #FCD34D;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    background: var(--bg-0); color: var(--text-0);
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased; line-height: 1.5;
  }
  body::before {
    content: ''; position: fixed; top: -20%; right: -10%;
    width: 60vw; height: 60vw; pointer-events: none; z-index: 0;
    background: radial-gradient(circle, var(--pulse-glow) 0%, transparent 60%);
  }
  code, .mono { font-family: 'JetBrains Mono', monospace; }

  .container { max-width: 1100px; margin: 0 auto; padding: 48px 28px; position: relative; z-index: 1; }
  header.report-head { display: flex; align-items: start; justify-content: space-between; gap: 24px; margin-bottom: 32px; flex-wrap: wrap; }
  .logo { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; letter-spacing: -0.01em; }
  .logo svg { display: block; }
  .meta { font-family: 'JetBrains Mono'; font-size: 12px; color: var(--text-3); text-align: right; line-height: 1.7; }
  .meta b { color: var(--text-1); font-weight: 500; }

  h1 { font-size: 36px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.15; margin-bottom: 8px; }
  h2 { font-size: 22px; font-weight: 600; letter-spacing: -0.02em; margin: 48px 0 18px; }
  h3 { font-size: 13px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-3); margin-bottom: 12px; }
  p { color: var(--text-2); font-size: 15px; }

  .eyebrow {
    display: inline-block; font-size: 11px; font-weight: 600;
    letter-spacing: 0.08em; text-transform: uppercase; color: var(--pulse);
    margin-bottom: 14px; padding: 4px 10px;
    background: var(--pulse-glow); border: 1px solid rgba(15, 164, 110, 0.3); border-radius: 999px;
  }

  .summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 22px; }
  @media (max-width: 700px) { .summary-grid { grid-template-columns: 1fr; } }
  .summary-cell {
    background: var(--bg-1); border: 1px solid var(--border); border-radius: 12px;
    padding: 20px 22px; display: flex; flex-direction: column; gap: 6px;
  }
  .summary-cell.high { border-left: 3px solid var(--red); }
  .summary-cell.mid  { border-left: 3px solid var(--amber); }
  .summary-cell.clean{ border-left: 3px solid var(--pulse); }
  .summary-num { font-family: 'JetBrains Mono'; font-size: 32px; font-weight: 600; color: var(--text-0); }
  .summary-num.red { color: var(--red-soft); }
  .summary-num.amber { color: var(--amber-soft); }
  .summary-num.green { color: var(--pulse-bright); }
  .summary-lbl { font-size: 12px; color: var(--text-2); }

  .reco {
    margin: 22px 0 0; padding: 16px 20px;
    background: var(--bg-1); border: 1px solid var(--border); border-radius: 10px;
    font-size: 14px; color: var(--text-1);
  }
  .reco b { color: var(--text-0); }
  .reco code { background: var(--bg-3); padding: 1px 6px; border-radius: 4px; font-size: 12.5px; }
  .reco-note { margin-top: 8px; font-size: 12.5px; color: var(--text-3); }

  .wallet {
    background: var(--bg-1); border: 1px solid var(--border); border-radius: 14px;
    padding: 26px; margin-bottom: 18px; transition: border-color 0.2s;
  }
  .wallet:hover { border-color: var(--border-strong); }

  .wallet-head { display: grid; grid-template-columns: 140px 1fr; gap: 28px; align-items: center; }
  @media (max-width: 700px) { .wallet-head { grid-template-columns: 1fr; } }

  .ring-wrap { width: 140px; height: 140px; position: relative; }
  .ring { width: 100%; height: 100%; transform: rotate(-90deg); }
  .ring-bg { stroke: var(--bg-4); fill: none; stroke-width: 8; }
  .ring-fg { fill: none; stroke-width: 8; stroke-linecap: round; }
  .ring-text {
    position: absolute; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center;
  }
  .ring-num { font-family: 'JetBrains Mono'; font-size: 38px; font-weight: 600; letter-spacing: -0.02em; }
  .ring-label { font-size: 11px; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.08em; margin-top: 2px; }

  .wallet-meta { display: flex; flex-direction: column; gap: 8px; }
  .wallet-type { font-size: 11px; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.06em; }
  .wallet-addr code { font-size: 14px; color: var(--text-0); word-break: break-all; }
  .stat-row { display: flex; gap: 24px; margin-top: 6px; flex-wrap: wrap; }
  .stat { display: flex; flex-direction: column; }
  .stat-v { font-family: 'JetBrains Mono'; font-size: 18px; color: var(--text-0); font-weight: 600; }
  .stat-k { font-size: 11px; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.06em; margin-top: 2px; }

  .wallet-evidence { margin-top: 24px; }
  .wallet-evidence ul { list-style: none; padding: 0; font-size: 13.5px; color: var(--text-1); }
  .wallet-evidence li { padding: 5px 0; padding-left: 18px; position: relative; }
  .wallet-evidence li::before { content: '·'; position: absolute; left: 4px; color: var(--text-3); }
  .wallet-evidence .hits li { background: rgba(220, 38, 38, 0.04); border-left: 2px solid var(--red); margin: 4px 0; padding: 8px 12px; border-radius: 0 6px 6px 0; }
  .wallet-evidence .hits li::before { content: ''; }
  .hit-tag { font-family: 'JetBrains Mono'; font-size: 11px; color: var(--red-soft); margin-right: 6px; }

  .wallet-breakdown { margin-top: 24px; }
  .bd { display: flex; flex-direction: column; gap: 6px; }
  .bd-row { display: grid; grid-template-columns: 200px 1fr 60px; align-items: center; gap: 14px; font-size: 13px; }
  @media (max-width: 700px) { .bd-row { grid-template-columns: 1fr; row-gap: 4px; } }
  .bd-src { color: var(--text-1); font-family: 'JetBrains Mono'; }
  .bd-bar-bg { height: 6px; background: var(--bg-3); border-radius: 3px; overflow: hidden; }
  .bd-bar-fg { height: 100%; background: var(--pulse); border-radius: 3px; }
  .bd-bar-fg.neg { background: var(--red); }
  .bd-val { font-family: 'JetBrains Mono'; text-align: right; color: var(--text-2); }
  .bd-val.neg { color: var(--red-soft); }

  .signature-card {
    margin: 48px 0 0; padding: 22px 26px;
    background: rgba(15, 164, 110, 0.05);
    border: 1px solid rgba(15, 164, 110, 0.25); border-radius: 12px;
    display: grid; grid-template-columns: auto 1fr; gap: 18px; align-items: center;
  }
  .sig-icon { font-size: 28px; color: var(--pulse-bright); }
  .sig-body { font-size: 13.5px; color: var(--text-1); }
  .sig-body b { color: var(--text-0); }
  .sig-body code { font-family: 'JetBrains Mono'; font-size: 12px; color: var(--pulse-bright); word-break: break-all; }
  .sig-meta { font-family: 'JetBrains Mono'; font-size: 11px; color: var(--text-3); margin-top: 4px; }

  .caveats {
    margin-top: 28px; padding: 18px 22px;
    background: var(--bg-1); border: 1px dashed var(--border-strong); border-radius: 10px;
    font-size: 12.5px; color: var(--text-3); line-height: 1.65;
  }
  .caveats b { color: var(--text-2); }

  footer.report-foot {
    margin-top: 48px; padding-top: 24px; border-top: 1px solid var(--border);
    font-family: 'JetBrains Mono'; font-size: 11px; color: var(--text-3);
    display: flex; justify-content: space-between; flex-wrap: wrap; gap: 16px;
  }
</style>
</head>
<body>
<div class="container">

  <header class="report-head">
    <div class="logo">
      <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
        <path d="M3 11 L7 11 L9 4 L13 18 L15 11 L19 11" stroke="#0FA46E" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      </svg>
      <span>HUMA</span>
    </div>
    <div class="meta">
      <b>Scanned:</b> ${esc(signed.scanned_at)}<br/>
      <b>Cohort:</b> ${signed.cohort_size} wallets<br/>
      <b>Algorithm:</b> <code>${esc(signed.algorithm_version)}</code>
    </div>
  </header>

  <span class="eyebrow">Sybil-Risk Scan Report</span>
  <h1>${signed.cohort_size} wallet${signed.cohort_size === 1 ? '' : 's'} scored.</h1>
  <p>${contracts.length} contract · ${high.length} high-risk · ${mid.length} review · ${clean.length} clean. Decision-support, not autonomous denylist — every flag below carries on-chain evidence.</p>

  <div class="summary-grid" style="grid-template-columns: repeat(${contracts.length ? 4 : 3}, 1fr);">
    ${
      contracts.length
        ? `
    <div class="summary-cell" style="border-left: 3px solid #71717A;">
      <div class="summary-num" style="color: #D4D4D8;">${contracts.length}</div>
      <div class="summary-lbl">🤖 Contract addresses</div>
    </div>`
        : ''
    }
    <div class="summary-cell high">
      <div class="summary-num red">${high.length}</div>
      <div class="summary-lbl">High risk (score &lt; 30)</div>
    </div>
    <div class="summary-cell mid">
      <div class="summary-num amber">${mid.length}</div>
      <div class="summary-lbl">Review (30–59)</div>
    </div>
    <div class="summary-cell clean">
      <div class="summary-num green">${clean.length}</div>
      <div class="summary-lbl">Clean (≥ 60)</div>
    </div>
  </div>

  <div class="reco">
    <b>Recommended thresholds:</b>
    exclude <code>score &lt; 30</code> · review <code>30–59</code> · accept <code>≥ 60</code>.
    <div class="reco-note">Adjust to your false-positive tolerance. The cohort/corpus signals shown below are decision support — operator review is required before any exclusion.</div>
  </div>

  <h2>Wallets</h2>
  ${sorted.map(renderWalletCard).join('')}

  <div class="signature-card">
    <div class="sig-icon">●</div>
    <div class="sig-body">
      <b>This report is Ed25519-signed.</b> Verify the signature against the public key registered at <code>${esc(signed.public_key_id)}</code>. Production keys are served via <code>/v1/verify</code>; this POC report uses a local keypair.
      <div class="sig-meta">${esc(signed.signature)}</div>
    </div>
  </div>

  <div class="caveats">
    <b>Caveats.</b> POC scanner (v0.1) — four features: shared funder, sync timing, common exit, cluster overlap against the labeled corpus. Production adds gas-pattern similarity and quest-completion timing. Scores are <b>cohort-relative</b> — a wallet that scores clean here may flag in a larger cohort where its peers become visible. Free-tier RPC limits cap probe depth; recent activity is sampled, not exhaustive.
  </div>

  <footer class="report-foot">
    <span>HUMA scanner · ${esc(signed.algorithm_version)} · ${esc(signed.scanned_at.slice(0, 10))}</span>
    <span>${signed.cohort_size} wallet${signed.cohort_size === 1 ? '' : 's'} · ${signed.public_key_id}</span>
  </footer>
</div>
</body>
</html>`;
}
