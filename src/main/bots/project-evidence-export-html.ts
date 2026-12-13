import {
  EvidenceBundleSchema,
  type EvidenceAdversarialEntry,
  type EvidenceBundle,
  type EvidenceGateEntry,
  type EvidenceRiskFile,
  type EvidenceRiskReason,
  type EvidenceVerdict,
  type EvidenceVisualProof
} from '../../shared/bots/evidence-bundle'

export type RenderEvidenceHtmlOptions = {
  embeddedVisuals?: ReadonlyMap<string, string>
  title?: string
}

export const EVIDENCE_VERDICT_LABEL: Readonly<Record<EvidenceVerdict, string>> = {
  'ready-to-accept': 'Ready to accept',
  'needs-attention': 'Needs attention',
  blocked: 'Blocked'
}

export const EVIDENCE_RISK_REASON_LABEL: Readonly<Record<EvidenceRiskReason, string>> = {
  'auth-or-security': 'Auth / Security',
  'schema-change': 'Schema / Migration',
  'public-api': 'Public API',
  'deleted-file': 'Deleted file',
  'large-rewrite': 'Large rewrite'
}

const SAFE_RASTER_DATA_URI_PATTERN = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/u

const REPORT_STYLESHEET = [
  `:root{color-scheme:light dark;--bg:#fafafa;--surface:#fff;--sub:#f5f5f5;--border:#e5e5e5;--ink:#171717;--muted:#525252;--pass-ink:#15803d;--pass-bg:#f0fdf4;--pass-bd:#bbf7d0;--warn-ink:#b45309;--warn-bg:#fffbeb;--warn-bd:#fde68a;--fail-ink:#b91c1c;--fail-bg:#fef2f2;--fail-bd:#fecaca;--sans:'Geist',-apple-system,BlinkMacSystemFont,'SF Pro Text','Inter','Segoe UI',sans-serif;--mono:'Geist Mono',ui-monospace,'SFMono-Regular',Menlo,Monaco,Consolas,monospace}`,
  `@media (prefers-color-scheme: dark){:root{--bg:#0a0a0a;--surface:#141414;--sub:#1c1c1c;--border:#262626;--ink:#f5f5f5;--muted:#a3a3a3;--pass-ink:#4ade80;--pass-bg:#052e16;--pass-bd:#14532d;--warn-ink:#fbbf24;--warn-bg:#451a03;--warn-bd:#78350f;--fail-ink:#f87171;--fail-bg:#450a0a;--fail-bd:#7f1d1d}}`,
  `*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}`,
  `.page{max-width:1040px;margin:0 auto;padding:32px 24px 56px}.header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:20px;border-bottom:1px solid var(--border)}`,
  `h1{margin:0;font-size:20px;font-weight:600;letter-spacing:-0.02em}h2{margin:0;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted)}`,
  `.meta-row{display:flex;flex-wrap:wrap;gap:12px;margin-top:8px;font-size:12px;color:var(--muted)}.mono{font-family:var(--mono);font-size:12px}.num{font-variant-numeric:tabular-nums;text-align:right}.muted{color:var(--muted)}`,
  `.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:20px 0}.metric{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:14px 16px}`,
  `.metric-label{font-size:11px;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted)}.metric-value{margin-top:6px;font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}`,
  `.panel{background:var(--surface);border:1px solid var(--border);border-radius:8px;margin-top:16px;overflow:hidden}.panel-header{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border);background:var(--sub)}`,
  `table{width:100%;border-collapse:collapse}th,td{padding:10px 14px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}tr:last-child td{border-bottom:none}th{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted)}`,
  `.path-cell{word-break:break-all}.cell-title{font-weight:500}.subline{margin-top:4px;font-size:12px;color:var(--muted)}.chip-row{display:flex;flex-wrap:wrap;gap:6px}`,
  `.pill,.chip{display:inline-flex;align-items:center;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:500;border:1px solid var(--border);background:var(--sub);color:var(--ink);white-space:nowrap}`,
  `.tone-pass{color:var(--pass-ink);background:var(--pass-bg);border-color:var(--pass-bd)}.tone-warn{color:var(--warn-ink);background:var(--warn-bg);border-color:var(--warn-bd)}.tone-fail{color:var(--fail-ink);background:var(--fail-bg);border-color:var(--fail-bd)}`,
  `.tone-fail-text{color:var(--fail-ink);font-weight:600}.tone-warn-text{color:var(--warn-ink);font-weight:600}.diff-add{color:var(--pass-ink)}.diff-del{color:var(--fail-ink)}.empty{margin:0;padding:16px;color:var(--muted);font-size:13px}`,
  `.visual-stack{padding:16px;display:flex;flex-direction:column;gap:16px}.visual-card{border:1px solid var(--border);border-radius:8px;padding:12px}.visual-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}`,
  `.visual-grid{display:grid;grid-template-columns:1fr;gap:12px}.visual-grid.two-col{grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}.visual-slot{margin:0}.visual-slot figcaption{font-size:11px;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px}`,
  `.visual-slot img{display:block;width:100%;height:auto;border:1px solid var(--border);border-radius:6px}.visual-path{padding:10px 12px;border:1px solid var(--border);border-radius:6px;background:var(--sub);word-break:break-all}`,
  `.footer{margin-top:24px;padding-top:16px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;font-size:12px;color:var(--muted)}`
].join('\n')

export function formatEvidenceDurationMs(durationMs: number): string {
  const safe = Math.max(0, Math.floor(durationMs))
  return safe < 1000 ? `${safe} ms` : `${(safe / 1000).toFixed(2)} s`
}

export function formatEvidenceIsoTimestamp(epochMs: number): string {
  return new Date(epochMs).toISOString().replace(/\.\d{3}Z$/u, 'Z')
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function gateStatusClass(status: EvidenceGateEntry['status']): string {
  return status === 'passed' ? 'tone-pass' : status === 'skipped' ? 'tone-warn' : 'tone-fail'
}

function verdictToneClass(verdict: EvidenceVerdict): string {
  return verdict === 'ready-to-accept'
    ? 'tone-pass'
    : verdict === 'needs-attention'
      ? 'tone-warn'
      : 'tone-fail'
}

function adversarialToneClass(entry: EvidenceAdversarialEntry): string {
  if (entry.blockingCount > 0 || entry.verdict === 'request-changes') {
    return 'tone-fail'
  }
  return entry.warningCount > 0 || entry.verdict === 'abstain' ? 'tone-warn' : 'tone-pass'
}

function renderRiskSpotlightHtml(riskSpotlight: readonly EvidenceRiskFile[]): string {
  if (riskSpotlight.length === 0) {
    return '<p class="empty">No files triggered static high-risk rules.</p>'
  }
  const rows = riskSpotlight
    .map((file) => {
      const chips = file.reasons
        .map((r) => `<span class="chip">${escapeHtml(EVIDENCE_RISK_REASON_LABEL[r])}</span>`)
        .join('')
      return `<tr><td class="mono path-cell">${escapeHtml(file.path)}</td><td><div class="chip-row">${chips}</div></td><td class="mono num diff-add">+${file.additions}</td><td class="mono num diff-del">-${file.deletions}</td></tr>`
    })
    .join('\n')
  return `<table><thead><tr><th>File</th><th>Signals</th><th class="num">Add</th><th class="num">Del</th></tr></thead><tbody>\n${rows}\n</tbody></table>`
}

function renderGateMatrixHtml(gateMatrix: readonly EvidenceGateEntry[]): string {
  if (gateMatrix.length === 0) {
    return '<p class="empty">No deterministic verification gates were recorded.</p>'
  }
  const rows = gateMatrix
    .map((gate) => {
      const policy = gate.required === false ? 'optional' : 'required'
      const exitText = gate.exitCode !== undefined ? String(gate.exitCode) : '—'
      const logCell = gate.logArtifactPath
        ? `<span class="mono muted">${escapeHtml(gate.logArtifactPath)}</span>`
        : '<span class="muted">—</span>'
      const sub = gate.summary ? `<div class="subline">${escapeHtml(gate.summary)}</div>` : ''
      return `<tr><td class="mono num">#${gate.itemNumber}</td><td><div class="cell-title">${escapeHtml(gate.gateLabel)}</div>${sub}</td><td><span class="chip">${policy}</span></td><td><span class="pill ${gateStatusClass(gate.status)}">${escapeHtml(gate.status)}</span></td><td class="mono num">${escapeHtml(exitText)}</td><td class="mono num">${escapeHtml(formatEvidenceDurationMs(gate.durationMs))}</td><td>${logCell}</td></tr>`
    })
    .join('\n')
  return `<table><thead><tr><th class="num">Item</th><th>Gate</th><th>Policy</th><th>Status</th><th class="num">Exit</th><th class="num">Duration</th><th>Log Artifact</th></tr></thead><tbody>\n${rows}\n</tbody></table>`
}

function renderAdversarialHtml(entries: readonly EvidenceAdversarialEntry[] | undefined): string {
  if (!entries?.length) {
    return ''
  }
  const rows = entries
    .map((entry) => {
      const sig = entry.model ? `${entry.agent} · ${entry.model}` : entry.agent
      const cov = entry.heterogeneous ? 'Heterogeneous' : 'Same-family'
      return `<tr><td>${escapeHtml(entry.reviewerName)}</td><td class="mono">${escapeHtml(sig)}</td><td class="mono">${escapeHtml(entry.lens)}</td><td><span class="chip">${cov}</span></td><td><span class="pill ${adversarialToneClass(entry)}">${escapeHtml(entry.verdict)}</span></td><td class="mono num${entry.blockingCount > 0 ? ' tone-fail-text' : ''}">${entry.blockingCount}</td><td class="mono num${entry.warningCount > 0 ? ' tone-warn-text' : ''}">${entry.warningCount}</td></tr>`
    })
    .join('\n')
  return `<section class="panel"><div class="panel-header"><h2>Adversarial Review</h2><span class="mono muted num">${entries.length} reviewer${entries.length === 1 ? '' : 's'}</span></div><table><thead><tr><th>Reviewer</th><th>Agent / Model</th><th>Lens</th><th>Coverage</th><th>Verdict</th><th class="num">Blocking</th><th class="num">Warnings</th></tr></thead><tbody>\n${rows}\n</tbody></table></section>`
}

function renderVisualFigureHtml(
  caption: string,
  filePath: string,
  embeddedVisuals?: ReadonlyMap<string, string>
): string {
  const uri = embeddedVisuals?.get(filePath)
  const safeUri = uri && SAFE_RASTER_DATA_URI_PATTERN.test(uri) ? uri : undefined
  const body = safeUri
    ? `<img src="${safeUri}" alt="${escapeHtml(caption)}" />`
    : `<div class="visual-path mono">${escapeHtml(filePath)}</div>`
  return `<figure class="visual-slot"><figcaption class="muted">${escapeHtml(caption)}</figcaption>${body}</figure>`
}

function renderVisualProofsHtml(
  visualProofs: readonly EvidenceVisualProof[],
  embeddedVisuals?: ReadonlyMap<string, string>
): string {
  if (visualProofs.length === 0) {
    return ''
  }
  const cards = visualProofs
    .map((proof) => {
      const vp = proof.viewport
        ? `<span class="chip mono">${escapeHtml(proof.viewport)}</span>`
        : ''
      const before = proof.beforePath
        ? renderVisualFigureHtml('Before', proof.beforePath, embeddedVisuals)
        : ''
      const after = renderVisualFigureHtml('After', proof.afterPath, embeddedVisuals)
      return `<article class="visual-card"><div class="visual-head"><strong>${escapeHtml(proof.label)}</strong>${vp}</div><div class="visual-grid${proof.beforePath ? ' two-col' : ''}">${before}${after}</div></article>`
    })
    .join('\n')
  return `<section class="panel"><div class="panel-header"><h2>Visual Proofs</h2><span class="mono muted num">${visualProofs.length} capture${visualProofs.length === 1 ? '' : 's'}</span></div><div class="visual-stack">\n${cards}\n</div></section>`
}

export function renderEvidenceBundleHtml(
  bundleInput: EvidenceBundle,
  options: RenderEvidenceHtmlOptions = {}
): string {
  const bundle = EvidenceBundleSchema.parse(bundleInput)
  const title = options.title?.trim() || 'Verification Evidence Bundle'
  const passedGates = bundle.gateMatrix.filter((gate) => gate.status === 'passed').length
  const totalGates = bundle.gateMatrix.length
  const metaParts = [
    `<span>Workspace: <strong class="mono">${escapeHtml(bundle.workspaceKind)}</strong></span>`,
    ...(bundle.branch
      ? [`<span>Branch: <strong class="mono">${escapeHtml(bundle.branch)}</strong></span>`]
      : []),
    ...(bundle.commitSha
      ? [
          `<span>Commit: <strong class="mono" title="${escapeHtml(bundle.commitSha)}">${escapeHtml(bundle.commitSha.slice(0, 7))}</strong></span>`
        ]
      : []),
    `<span>Generated: <strong class="mono">${escapeHtml(formatEvidenceIsoTimestamp(bundle.generatedAt))}</strong></span>`
  ]

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; script-src 'none';" />
  <title>${escapeHtml(title)}</title>
  <style>
${REPORT_STYLESHEET}
  </style>
</head>
<body>
  <main class="page">
    <header class="header">
      <div><h1>${escapeHtml(title)}</h1><div class="meta-row">${metaParts.join('')}</div></div>
      <span class="pill ${verdictToneClass(bundle.verdict)}">${escapeHtml(EVIDENCE_VERDICT_LABEL[bundle.verdict])}</span>
    </header>
    <section class="metrics" aria-label="Change and verification summary">
      <div class="metric"><div class="metric-label">Files Changed</div><div class="metric-value mono">${bundle.changeStats.filesChanged}</div></div>
      <div class="metric"><div class="metric-label">Line Delta</div><div class="metric-value mono"><span class="diff-add">+${bundle.changeStats.additions}</span> / <span class="diff-del">-${bundle.changeStats.deletions}</span></div></div>
      <div class="metric"><div class="metric-label">Gates Passed</div><div class="metric-value mono">${passedGates}/${totalGates}</div></div>
      <div class="metric"><div class="metric-label">Risk Spotlight</div><div class="metric-value mono">${bundle.riskSpotlight.length}</div></div>
    </section>
    <section class="panel"><div class="panel-header"><h2>Verification Gate Matrix</h2><span class="mono muted num">${passedGates}/${totalGates} passed</span></div>${renderGateMatrixHtml(bundle.gateMatrix)}</section>
    ${renderAdversarialHtml(bundle.adversarialSummary)}
    <section class="panel"><div class="panel-header"><h2>Risk Spotlight</h2><span class="mono muted num">Top ${bundle.riskSpotlight.length}</span></div>${renderRiskSpotlightHtml(bundle.riskSpotlight)}</section>
    ${renderVisualProofsHtml(bundle.visualProofs, options.embeddedVisuals)}
    <footer class="footer mono"><span>bundle:${escapeHtml(bundle.bundleId)}</span><span>group:${escapeHtml(bundle.groupId)}${bundle.planId ? ` · plan:${escapeHtml(bundle.planId)}` : ''}</span><span>Offline report · Orca Clear</span></footer>
  </main>
</body>
</html>
`
}
