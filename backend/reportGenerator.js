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

module.exports = {
  renderWeeklyReportHtml,
  generateWeeklyReport,
};
