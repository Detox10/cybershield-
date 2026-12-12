const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const { PersistenceStore } = require('../backend/persistenceStore');
const { SecurityStore } = require('../backend/securityStore');
const { AlertEngine } = require('../backend/alertEngine');
const {
  LocalGeoIpIndex,
  queryEventLogs,
  toggleStartupOrTask,
  parseWingetUpgradeTable,
  runWingetUpgrade,
} = require('../backend/systemAdminTools');
const { generateWeeklyReport } = require('../backend/reportGenerator');
const { OsCommandQueue } = require('../backend/psQueue');
const {
  collectSystemDiagnostics,
  getAgentCapabilities,
} = require('../agent/cybershield-agent');

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p6-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const secDir = path.join(tmpDir, 'sec');
  const store = new PersistenceStore();
  const sec = new SecurityStore(secDir);

  await store.init(dbPath);
  try {
    // 1. AlertEngine + SQLite v4 correlated_alerts + Webhook HMAC + Ack/Snooze
    let webhookReceived = null;
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c.toString('utf8'); });
      req.on('end', () => {
        webhookReceived = {
          headers: req.headers,
          body: JSON.parse(body),
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;

    sec.saveApiKey('webhook_secret', 'top-secret-hmac-key');
    sec.saveApiKey('telegram_token', 'bot-token-xyz');
    sec.updateSettings({
      notifyDesktop: true,
      webhookUrl: `http://127.0.0.1:${port}/hook`,
      telegramChatId: '123456',
      smtpHost: 'smtp.local',
      smtpPort: 587,
      smtpUser: 'alerts@local',
      smtpTo: 'soc@local',
      outboundAlertThresholdMbps: 50,
    });

    const sentDesktop = [];
    const postedUrls = [];
    let smtpCalls = 0;

    const engine = new AlertEngine({
      persistenceStore: store,
      securityStore: sec,
      showDesktopNotification: (msg) => sentDesktop.push(msg),
      sendSmtp: async () => {
        smtpCalls += 1;
        return { ok: true };
      },
      postJson: async (url, body, headers) => {
        postedUrls.push(url);
        if (url.includes('127.0.0.1')) {
          const { sendJsonPost } = require('../backend/alertEngine');
          return await sendJsonPost(url, body, headers);
        }
        return { ok: true, statusCode: 200 };
      },
    });

    engine.seedBaselines({
      listeningPorts: ['80', '443'],
      taskIds: ['\\ExistingTask'],
    });

    const recentTs = new Date(Date.now() - 60000).toISOString();
    const snapshot = {
      connections: [
        { state: 'LISTENING', localAddress: '0.0.0.0', localPort: '443', pid: 4, processName: 'System' },
        { state: 'LISTENING', localAddress: '0.0.0.0', localPort: '4444', pid: 9999, processName: 'ncat.exe' },
      ],
      startupItems: [
        { id: 'HKCU::Suspicious', name: 'WeirdUpdater', command: 'C:\\Temp\\weird.exe', signatureStatus: 'NotSigned' },
      ],
      diagnostics: {
        defender: { realTime: false, status: 'DISABLED' },
        firewall: { status: 'PARTIAL', profiles: [{ profile: 'Public', enabled: false }] },
      },
      securityEvents: [
        { eventId: 4625, timeCreated: recentTs },
        { eventId: 4625, timeCreated: recentTs },
        { eventId: 4625, timeCreated: recentTs },
        { eventId: 4625, timeCreated: recentTs },
        { eventId: 4625, timeCreated: recentTs },
      ],
      scheduledTasks: [
        { id: '\\ExistingTask', name: 'ExistingTask', taskPath: '\\', command: 'C:\\ok.exe' },
        { id: '\\NewEvilTask', name: 'NewEvilTask', taskPath: '\\', command: 'powershell.exe' },
      ],
      telemetryStats: { network: { txMbps: 85.4 } },
    };

    const res1 = await engine.processSnapshot(snapshot);
    assert.strictEqual(res1.evaluated, 7, 'All 7 correlation rules should evaluate and trigger');
    assert.strictEqual(res1.triggered.length, 7);
    assert.strictEqual(sentDesktop.length, 7);
    assert.ok(smtpCalls >= 1);
    assert.ok(postedUrls.some((u) => u.includes('api.telegram.org')));
    assert.ok(webhookReceived && webhookReceived.headers['x-cybershield-signature']);

    const expectedHmac =
      'sha256=' +
      crypto
        .createHmac('sha256', 'top-secret-hmac-key')
        .update(JSON.stringify(webhookReceived.body))
        .digest('hex');
    assert.strictEqual(webhookReceived.headers['x-cybershield-signature'], expectedHmac);

    // Deduplication test: re-running same non-new-baseline snapshot updates occurrenceCount without duplicates
    const res2 = await engine.processSnapshot(snapshot);
    assert.strictEqual(res2.triggered.length, 0, 'Duplicate alerts must not re-trigger');
    const alertsAfter = await store.listCorrelatedAlerts();
    assert.strictEqual(alertsAfter.length, 7);
    const defAlert = alertsAfter.find((a) => a.ruleId === 'DEFENDER_DISABLED');
    assert.ok(defAlert && defAlert.occurrenceCount === 2);

    // Ack & Snooze
    const ackRes = await store.acknowledgeCorrelatedAlert(defAlert.id);
    assert.strictEqual(ackRes.status, 'ACKNOWLEDGED');
    const fwAlert = alertsAfter.find((a) => a.ruleId === 'FIREWALL_OFF');
    const snoozeRes = await store.snoozeCorrelatedAlert(fwAlert.id, 30);
    assert.strictEqual(snoozeRes.status, 'SNOOZED');

    srv.close();

    // 2. Local Offline GeoIP CSV binary lookup + empty fallback
    const geo = new LocalGeoIpIndex();
    assert.strictEqual(geo.lookup('8.8.8.8').message, 'No local GeoIP database loaded');
    assert.strictEqual(geo.lookup('192.168.1.45').isPrivate, true);
    const csvFile = path.join(tmpDir, 'geoip.csv');
    fs.writeFileSync(
      csvFile,
      'cidr,country_code,country_name,org\n1.1.1.0/24,AU,Australia,Cloudflare\n8.8.8.0/24,US,United States,Google LLC\n',
      'utf8'
    );
    const loadGeo = geo.loadCsv(csvFile);
    assert.strictEqual(loadGeo.ok, true);
    assert.strictEqual(loadGeo.count, 2);
    const hitAu = geo.lookup('1.1.1.42');
    assert.strictEqual(hitAu.countryCode, 'AU');
    assert.strictEqual(hitAu.org, 'Cloudflare');
    const missIp = geo.lookup('9.9.9.9');
    assert.strictEqual(missIp.matched, false);

    // 3. System Admin Tools: Event Logs, Startup/Task Safety Guard, winget table & sanitization
    const evDenied = await queryEventLogs(
      { logName: 'Security', level: 'ALL', hours: 24, limit: 20 },
      {
        execPs: async () => {
          throw new Error('Attempted to perform an unauthorized operation.');
        },
      }
    );
    assert.strictEqual(evDenied.ok, false);
    assert.strictEqual(evDenied.accessDenied, true);

    const evOk = await queryEventLogs(
      { logName: 'Application', level: 'ERROR', hours: 24, limit: 20, search: 'appcrash' },
      {
        execPs: async () =>
          JSON.stringify([
            { TimeCreated: '2026-12-12T10:00:00Z', Id: 1000, LevelDisplayName: 'Error', ProviderName: 'Application Error', Message: 'AppCrash foo.exe' },
            { TimeCreated: '2026-12-12T10:05:00Z', Id: 1001, LevelDisplayName: 'Information', ProviderName: 'Other', Message: 'Healthy startup' },
          ]),
      }
    );
    assert.strictEqual(evOk.ok, true);
    assert.strictEqual(evOk.events.length, 1);

    const guardedToggle = await toggleStartupOrTask(
      { itemKind: 'STARTUP_ITEM', id: 'HKCU::SecurityHealth', name: 'SecurityHealth', location: 'HKCU', enable: false },
      store
    );
    assert.strictEqual(guardedToggle.ok, false);

    const safeToggle = await toggleStartupOrTask(
      { itemKind: 'STARTUP_ITEM', id: 'HKCU::CustomTool', name: 'CustomTool', location: 'HKCU\\Run', command: 'C:\\Tools\\custom.exe', enable: false },
      store,
      { execPs: async () => 'OK' }
    );
    assert.strictEqual(safeToggle.ok, true);
    const chainCheck = await store.verifyAuditIntegrity();
    assert.strictEqual(chainCheck.valid, true);

    const parsedWinget = parseWingetUpgradeTable([
      'Name               Id                     Version Available Source',
      '------------------------------------------------------------------',
      'Git                Git.Git                2.45.0  2.47.1    winget',
      '7-Zip 24.08        7zip.7zip              24.08   24.09     winget',
      '2 upgrades available.',
    ].join('\n'));
    assert.strictEqual(parsedWinget.length, 2);
    assert.strictEqual(parsedWinget[0].id, 'Git.Git');

    const badWinget = await runWingetUpgrade('bad; calc.exe', store);
    assert.strictEqual(badWinget.ok, false);

    // 4. Weekly Security Report generator (HTML + injected PDF renderer)
    const reportOut = await generateWeeklyReport({
      persistenceStore: store,
      diagnostics: { score: 85, defender: { status: 'ENABLED' }, firewall: { status: 'ENABLED' }, secureBoot: { status: 'ENABLED' } },
      outputDir: path.join(tmpDir, 'reports'),
      renderPdf: async (html, pdfPath) => {
        assert.ok(html.includes('CyberShield Weekly Endpoint Security Report'));
        assert.ok(html.includes('NEW_LISTENING_PORT'));
        fs.writeFileSync(pdfPath, '%PDF-1.4\n%MockedPDF\n');
        return pdfPath;
      },
    });
    assert.strictEqual(reportOut.ok, true);
    assert.strictEqual(reportOut.pdfGenerated, true);
    assert.ok(fs.existsSync(reportOut.pdfPath));

    // 5. Cross-Platform Companion Agent Linux/macOS/Windows diagnostics & capabilities
    const linuxDiag = collectSystemDiagnostics({
      platform: 'linux',
      procMeminfoRaw: 'MemTotal:       16384000 kB\nMemFree:         2048000 kB\nMemAvailable:    8192000 kB\nCached:          4096000 kB\n',
      osReleaseRaw: 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nVERSION_ID="24.04"\n',
    });
    assert.strictEqual(linuxDiag.platform, 'linux');
    assert.strictEqual(linuxDiag.capabilities.linuxProcMetrics, true);
    assert.strictEqual(linuxDiag.capabilities.defenderFirewallQuery, false);
    assert.strictEqual(linuxDiag.linux.distro, 'Ubuntu 24.04.1 LTS');

    const macCap = getAgentCapabilities('darwin');
    assert.strictEqual(macCap.defenderFirewallQuery, false);

    // 6. OsCommandQueue concurrency semaphore & TTL cache
    const queue = new OsCommandQueue(2);
    let currentConcurrent = 0;
    let maxSeen = 0;
    await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        queue.run(async () => {
          currentConcurrent += 1;
          if (currentConcurrent > maxSeen) maxSeen = currentConcurrent;
          await new Promise((r) => setTimeout(r, 20));
          currentConcurrent -= 1;
          return idx;
        })
      )
    );
    assert.ok(maxSeen <= 2, `Expected max concurrency <= 2, observed ${maxSeen}`);

    let cacheRuns = 0;
    const a = await queue.cached('test:key', 5000, async () => { cacheRuns += 1; return 42; });
    const b = await queue.cached('test:key', 5000, async () => { cacheRuns += 1; return 99; });
    assert.strictEqual(a, 42);
    assert.strictEqual(b, 42);
    assert.strictEqual(cacheRuns, 1);

    console.log('ALL PROMPT-6 FEATURE & PERF TESTS PASSED');
  } finally {
    await store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('PROMPT-6 TEST FAILED:', err);
  process.exit(1);
});
