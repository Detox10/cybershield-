const fs = require('fs');
const path = require('path');
const { applyWindowContentProtection } = require('./windowSecurity');

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderWeeklyReportHtml(summary) {
  const {
    generatedAt,
    windowStart,
    windowEnd,
    postureScore,
    defenderStatus,
    firewallStatus,
    secureBootStatus,
    scanStats,
    emailStats,
    correlatedAlerts,
    incidents,
    remediations,
    auditIntegrity,
  } = summary;

  const alertRows = (correlatedAlerts || [])
    .slice(0, 20)
    .map(
      (a) => `
      <tr>
        <td><span class="badge ${escapeHtml(String(a.severity || 'INFO').toLowerCase())}">${escapeHtml(a.severity)}</span></td>
        <td>${escapeHtml(a.title)}</td>
        <td>${escapeHtml(a.ruleId)}</td>
        <td>${escapeHtml(a.status)}</td>
        <td>${escapeHtml(String(a.lastSeenAt || '').slice(0, 19).replace('T', ' '))}</td>
      </tr>`
    )
    .join('');

  const remRows = (remediations || [])
    .slice(0, 15)
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.actionType)}</td>
        <td>${escapeHtml(r.target)}</td>
        <td>${escapeHtml(r.status)}</td>
        <td>${escapeHtml(String(r.createdAt || '').slice(0, 19).replace('T', ' '))}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>CyberShield Weekly Security Report</title>
<style>
  body { font-family: "Segoe UI", system-ui, -apple-system, sans-serif; color: #0f172a; margin: 28px; line-height: 1.45; }
  h1 { font-size: 22px; margin: 0 0 4px; color: #0f172a; }
  .subtitle { font-size: 12px; color: #475569; margin-bottom: 18px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
  .card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; background: #f8fafc; }
  .card .label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 700; }
  .card .val { font-size: 20px; font-weight: 800; margin-top: 4px; color: #0f172a; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin: 18px 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 14px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
  th { background: #f1f5f9; color: #334155; font-weight: 700; }
  .badge { display: inline-block; padding: 2px 6px; border-radius: 99px; font-size: 10px; font-weight: 700; }
  .critical, .high { background: #fee2e2; color: #b91c1c; }
  .medium { background: #fef3c7; color: #b45309; }
  .info, .low { background: #dbeafe; color: #1d4ed8; }
  .empty { font-size: 12px; color: #64748b; font-style: italic; margin-bottom: 12px; }
  .footer { margin-top: 24px; font-size: 10px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 8px; }
</style>
</head>
<body>
  <h1>CyberShield Weekly Endpoint Security Report</h1>
  <div class="subtitle">Period: ${escapeHtml(windowStart.slice(0, 10))} to ${escapeHtml(windowEnd.slice(0, 10))} &bull; Generated ${escapeHtml(generatedAt)}</div>

  <div class="grid">
    <div class="card"><div class="label">Health Posture</div><div class="val">${escapeHtml(postureScore !== null ? `${postureScore}%` : 'Unavailable')}</div></div>
    <div class="card"><div class="label">Correlated Alerts (7d)</div><div class="val">${escapeHtml((correlatedAlerts || []).length)}</div></div>
    <div class="card"><div class="label">File Scans (7d)</div><div class="val">${escapeHtml(scanStats.total)} (${escapeHtml(scanStats.flagged)} flagged)</div></div>
    <div class="card"><div class="label">Emails Analyzed (7d)</div><div class="val">${escapeHtml(emailStats.total)} (${escapeHtml(emailStats.flagged)} risky)</div></div>
  </div>

  <h2>Windows Security Controls</h2>
  <table>
    <tr><th>Control</th><th>Observed Status</th></tr>
    <tr><td>Microsoft Defender Real-Time</td><td>${escapeHtml(defenderStatus)}</td></tr>
    <tr><td>Windows Firewall</td><td>${escapeHtml(firewallStatus)}</td></tr>
    <tr><td>UEFI Secure Boot</td><td>${escapeHtml(secureBootStatus)}</td></tr>
    <tr><td>Tamper-Evident Audit Hash Chain</td><td>${auditIntegrity && auditIntegrity.valid ? 'VALID' : 'VERIFICATION FAILED / UNAVAILABLE'}</td></tr>
  </table>

  <h2>Correlated Security Alerts</h2>
  ${
    alertRows
      ? `<table><thead><tr><th>Severity</th><th>Alert</th><th>Rule</th><th>Status</th><th>Last Seen</th></tr></thead><tbody>${alertRows}</tbody></table>`
      : `<div class="empty">No correlated security alerts recorded during this 7-day window.</div>`
  }

  <h2>Incidents &amp; Remediation Actions</h2>
  <p style="font-size:12px;margin:0 0 8px;">Tracked Incidents in Queue: <strong>${escapeHtml((incidents || []).length)}</strong> &bull; Recorded OS Remediation Actions: <strong>${escapeHtml((remediations || []).length)}</strong></p>
  ${
    remRows
      ? `<table><thead><tr><th>Action</th><th>Target</th><th>Status</th><th>Timestamp</th></tr></thead><tbody>${remRows}</tbody></table>`
      : `<div class="empty">No OS remediation actions executed in this period.</div>`
  }

  <div class="footer">Generated strictly from locally measured telemetry and SQLite operational tables. Zero cloud telemetry uploaded.</div>
</body>
</html>`;
}

async function defaultElectronHtmlToPdf(htmlContent, outPdfPath) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1100,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  applyWindowContentProtection(win, 'weekly-report-pdf');
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));
    const pdfBuf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
    });
    fs.writeFileSync(outPdfPath, pdfBuf);
    return outPdfPath;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

async function generateWeeklyReport({
  persistenceStore,
  prisma = null,
  diagnostics = null,
  outputDir,
  renderPdf = null,
} = {}) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const dir = path.resolve(outputDir || path.join(process.cwd(), 'reports'));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  let correlatedAlerts = [];
  let incidents = [];
  let remediations = [];
  let auditIntegrity = null;
  let scanStats = { total: 0, flagged: 0 };
  let emailStats = { total: 0, flagged: 0 };

  if (persistenceStore && persistenceStore.isReady()) {
    const allAlerts = await persistenceStore.listCorrelatedAlerts({ limit: 200 }).catch(() => []);
    correlatedAlerts = allAlerts.filter((a) => String(a.lastSeenAt || '') >= cutoff);
    incidents = await persistenceStore.listIncidents(100).catch(() => []);
    remediations = await persistenceStore.listRemediationActions(100).catch(() => []);
    auditIntegrity = await persistenceStore.verifyAuditIntegrity().catch(() => null);
  }

  if (prisma) {
    try {
      const scanTotalRows = await prisma.$queryRawUnsafe(
        `SELECT COUNT(*) as cnt FROM "ScannedFileRecord" WHERE scannedAt >= ?`,
        cutoff
      );
      const scanFlagRows = await prisma.$queryRawUnsafe(
        `SELECT COUNT(*) as cnt FROM "ScannedFileRecord" WHERE scannedAt >= ? AND upper(status) IN ('THREAT','MALICIOUS','INFECTED','QUARANTINED')`,
        cutoff
      );
      scanStats = {
        total: Number(scanTotalRows?.[0]?.cnt || 0),
        flagged: Number(scanFlagRows?.[0]?.cnt || 0),
      };
    } catch (_) {}
    try {
      const emailTotalRows = await prisma.$queryRawUnsafe(
        `SELECT COUNT(*) as cnt FROM "EmailAnalysis" WHERE createdAt >= ?`,
        cutoff
      );
      const emailFlagRows = await prisma.$queryRawUnsafe(
        `SELECT COUNT(*) as cnt FROM "EmailAnalysis" WHERE createdAt >= ? AND upper(riskLevel) IN ('HIGH','CRITICAL')`,
        cutoff
      );
      emailStats = {
        total: Number(emailTotalRows?.[0]?.cnt || 0),
        flagged: Number(emailFlagRows?.[0]?.cnt || 0),
      };
    } catch (_) {}
  }

  const summary = {
    generatedAt: now.toISOString(),
    windowStart: cutoff,
    windowEnd: now.toISOString(),
    postureScore: diagnostics && typeof diagnostics.score === 'number' ? diagnostics.score : null,
    defenderStatus: diagnostics?.defender?.status || 'Unavailable',
    firewallStatus: diagnostics?.firewall?.status || 'Unavailable',
    secureBootStatus: diagnostics?.secureBoot?.status || 'Unavailable',
    scanStats,
    emailStats,
    correlatedAlerts,
    incidents,
    remediations,
    auditIntegrity,
  };

  const html = renderWeeklyReportHtml(summary);
  const stamp = now.toISOString().slice(0, 10);
  const pdfPath = path.join(dir, `cybershield-weekly-report-${stamp}.pdf`);
  const htmlPath = path.join(dir, `cybershield-weekly-report-${stamp}.html`);

  fs.writeFileSync(htmlPath, html, 'utf8');

  let pdfGenerated = false;
  let pdfError = null;
  try {
    const renderer = renderPdf || defaultElectronHtmlToPdf;
    await renderer(html, pdfPath);
    pdfGenerated = fs.existsSync(pdfPath);
  } catch (err) {
    pdfError = String(err && err.message ? err.message : err);
  }

  return {
    ok: true,
    generatedAt: summary.generatedAt,
    pdfPath: pdfGenerated ? pdfPath : null,
    htmlPath,
    pdfGenerated,
    pdfError,
    summary: {
      postureScore: summary.postureScore,
      alertsCount: correlatedAlerts.length,
      scansCount: scanStats.total,
      emailsCount: emailStats.total,
      incidentsCount: incidents.length,
      remediationsCount: remediations.length,
    },
  };
}

function parsePeerWitnessReason(reasonText) {
  const out = {};
  const str = String(reasonText || '');
  for (const part of str.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function extractVerifiedPeerWitnesses(auditRows = [], sessions = []) {
  const bySession = new Map();
  for (const s of sessions || []) {
    if (s && s.peerWitness && s.peerWitness.verified) {
      bySession.set(String(s.sessionId), {
        sessionId: String(s.sessionId),
        role: s.peerWitness.role || 'peer',
        headSeq: Number(s.peerWitness.headSeq || 0),
        headHash: String(s.peerWitness.headHash || ''),
        eventCount: Number(s.peerWitness.eventCount || 0),
        peerPubFp: String(s.peerWitness.peerPubFp || ''),
        verified: true,
        timestamp: s.peerWitness.timestamp || s.peerWitness.verifiedAt || '',
      });
    }
  }
  for (const row of auditRows || []) {
    if (!row || row.event !== 'PEER_AUDIT_WITNESS_VERIFIED') continue;
    const parsed = parsePeerWitnessReason(row.reason);
    const sid = String(row.sessionId || '');
    if (!sid) continue;
    const candidate = {
      sessionId: sid,
      role: parsed.role || 'peer',
      headSeq: Number(parsed.headSeq || 0),
      headHash: String(parsed.headHash || ''),
      eventCount: Number(parsed.eventCount || 0),
      peerPubFp: String(parsed.peerPubFp || ''),
      verified: true,
      timestamp: row.timestamp || '',
    };
    const prev = bySession.get(sid);
    if (!prev || candidate.headSeq >= prev.headSeq) {
      bySession.set(sid, candidate);
    }
  }
  return Array.from(bySession.values());
}

function renderSupportSessionReportHtml({
  generatedAt = new Date().toISOString(),
  sessions = [],
  auditRows = [],
  integrity = { valid: false },
} = {}) {
  const peerWitnesses = extractVerifiedPeerWitnesses(auditRows, sessions);
  const witnessIds = new Set(peerWitnesses.map((w) => w.sessionId));

  const sessionRowsHtml = (sessions || [])
    .map((s) => {
      const cwBadge = witnessIds.has(String(s.sessionId))
        ? ' <span class="cw">Cross-Witnessed</span>'
        : '';
      return `<tr><td><code>${escapeHtml(String(s.sessionId || '').slice(0, 12))}</code>${cwBadge}</td><td>${escapeHtml(s.operatorName)}</td><td>${escapeHtml(s.targetName || '—')}</td><td>${escapeHtml(s.state)}</td><td>${s.remoteControlAllowed ? 'View + Input' : 'View-Only'}</td><td>${escapeHtml(s.createdAt)}</td></tr>`;
    })
    .join('');

  const witnessSectionHtml =
    peerWitnesses.length > 0
      ? `<h2>Verified Peer Cross-Witness Digests (${peerWitnesses.length})</h2>
      <table><thead><tr><th>Session</th><th>Peer Role</th><th>Head Seq</th><th>Events</th><th>Peer Key FP</th><th>Signed Audit Head SHA-256</th><th>Status</th></tr></thead><tbody>
      ${peerWitnesses
        .map(
          (w) =>
            `<tr><td><code>${escapeHtml(w.sessionId.slice(0, 12))}</code></td><td>${escapeHtml(w.role)}</td><td>${escapeHtml(w.headSeq)}</td><td>${escapeHtml(w.eventCount)}</td><td><code>${escapeHtml(w.peerPubFp || '—')}</code></td><td><code>${escapeHtml(w.headHash)}</code></td><td><strong>VERIFIED</strong></td></tr>`
        )
        .join('')}
      </tbody></table>`
      : '';

  const auditRowsHtml = (auditRows || [])
    .map(
      (a) =>
        `<tr><td>${escapeHtml(a.seq)}</td><td>${escapeHtml(a.event)}</td><td><code>${escapeHtml(String(a.sessionId || '').slice(0, 10))}</code></td><td>${escapeHtml(a.timestamp)}</td><td><code>${escapeHtml(a.rowHash)}</code></td></tr>`
    )
    .join('');

  return `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Segoe UI,sans-serif;padding:28px;color:#0f172a;font-size:12px}
      h1{font-size:18px;margin-bottom:4px} h2{font-size:13px;margin:16px 0 6px} .meta{color:#475569;margin-bottom:16px}
      table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;font-size:10px}
      th{background:#f1f5f9} code{font-family:Consolas,monospace;font-size:9px}
      .cw{display:inline-block;padding:1px 5px;border-radius:999px;background:#d1fae5;color:#065f46;font-size:9px;font-weight:700}
    </style></head><body>
      <h1>CyberShield Remote Support Session &amp; Audit Report</h1>
      <div class="meta">Generated: ${escapeHtml(generatedAt)} &middot; Sessions: ${sessions.length} &middot; Peer Cross-Witnessed: ${peerWitnesses.length} &middot; Audit Hash Chain Valid: <strong>${integrity && integrity.valid ? 'VERIFIED' : 'TAMPER DETECTED'}</strong></div>
      <h2>Sessions (${sessions.length})</h2>
      <table><thead><tr><th>Session</th><th>Operator</th><th>Target</th><th>State</th><th>Scope</th><th>Created</th></tr></thead><tbody>
      ${sessionRowsHtml}
      </tbody></table>
      ${witnessSectionHtml}
      <h2>Tamper-Evident Audit Chain (${auditRows.length} entries)</h2>
      <table><thead><tr><th>Seq</th><th>Event</th><th>Session</th><th>Time</th><th>Row SHA-256 Hash</th></tr></thead><tbody>
      ${auditRowsHtml}
      </tbody></table>
    </body></html>`;
}

module.exports = {
  renderWeeklyReportHtml,
  generateWeeklyReport,
  parsePeerWitnessReason,
  extractVerifiedPeerWitnesses,
  renderSupportSessionReportHtml,
};
