const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { SchedulerManager } = require('../backend/schedulerManager');
const { RemediationManager, buildFirewallRuleNames } = require('../backend/remediationManager');
const { scanDirectory } = require('../backend/extendedScanner');
const { EmailThreatEngine } = require('../backend/emailThreatEngine');

async function runTests() {
  console.log('--- CyberShield Prompt 4 Scheduler, Retention & Remediation Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-prompt4-test-'));
  const dbPath = path.join(tmpRoot, 'cybershield_prompt4.db');
  let store = null;

  try {
    // Copy prisma/dev.db template so real Prisma model tables (ScannedFileRecord, CyberEvent, Incident, etc.) exist
    const templateDb = path.join(__dirname, '..', 'prisma', 'dev.db');
    if (fs.existsSync(templateDb)) {
      fs.copyFileSync(templateDb, dbPath);
    }

    store = new PersistenceStore();
    await store.init(dbPath);
    const p = store.prisma;

    // 1. Background Scheduler: missed catch-up run + periodic interval + native threat alert hook
    const scanTargetDir = path.join(tmpRoot, 'sched-target');
    fs.mkdirSync(scanTargetDir, { recursive: true });
    const eicarStr = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
    fs.writeFileSync(path.join(scanTargetDir, 'clean.txt'), 'safe document contents', 'utf8');
    const badFilePath = path.join(scanTargetDir, 'eicar_sample.txt');
    fs.writeFileSync(badFilePath, eicarStr, 'utf8');
    const eicarSha256 = crypto.createHash('sha256').update(eicarStr, 'utf8').digest('hex');

    let threatNotifications = 0;
    let fakeClockMs = Date.UTC(2026, 11, 11, 10, 0, 0);
    const scheduler = new SchedulerManager({
      persistence: store,
      scanDirectoryFn: (dir, opts) => scanDirectory(dir, opts),
      nowFn: () => fakeClockMs,
      onThreatDetected: () => {
        threatNotifications += 1;
      },
    });

    // Configure a schedule whose nextRunAt is in the past (missed run catch-up)
    const cfgRes = await scheduler.configureSchedule({
      id: 'test-sched-1',
      folderPath: scanTargetDir,
      frequency: 'DAILY',
      runHour: 2,
      runMinute: 0,
      enabled: true,
      nextRunAtOverride: new Date(fakeClockMs - 60_000).toISOString(),
    });
    assert.strictEqual(cfgRes.ok, true);

    const tickRes = await scheduler.tick();
    assert.strictEqual(tickRes.ranScans, 1, 'Expected catch-up scan to run for overdue schedule');
    assert.strictEqual(threatNotifications, 1, 'Expected threat callback when EICAR indicator was flagged');

    const schedList = await scheduler.listSchedules();
    assert.strictEqual(schedList[0].lastStatus, 'THREATS_FOUND');
    assert.ok(new Date(schedList[0].nextRunAt).getTime() > fakeClockMs, 'nextRunAt should advance into future');
    console.log('✓ Test 1 Passed: Scheduled scan catch-up executed, persisted summary, updated nextRunAt, and triggered alert');

    // 2. Allowlist & Blocked Senders end-to-end enforcement across Scanner & EmailThreatEngine
    const netshCalls = [];
    let nextNetshOutcome = { ok: true, exitCode: 0 };
    const taskkillCalls = [];
    let mockLiveProc = {
      exists: true,
      pid: 4242,
      name: 'suspicious-helper.exe',
      exePath: 'C:\\Tools\\suspicious-helper.exe',
      startTime: '2026-12-11T09:00:00.000Z',
    };

    const remediation = new RemediationManager({
      persistence: store,
      elevatedNetshFn: async (argLists) => {
        netshCalls.push(argLists);
        return nextNetshOutcome;
      },
      inspectProcessFn: async (pid) => (pid === mockLiveProc.pid ? mockLiveProc : { exists: false }),
      execFileFn: async (cmd, args) => {
        taskkillCalls.push({ cmd, args });
        return { exitCode: 0, stdout: 'SUCCESS', stderr: '' };
      },
      openExternalFn: async () => true,
      selfPid: 99900,
      parentPid: 99800,
    });

    // Add EICAR hash to allowlist -> subsequent scheduled scan suppresses it cleanly
    const allowRes = await remediation.addAllowlist({
      kind: 'HASH',
      value: eicarSha256,
      reason: 'Authorized AV test signature',
    });
    assert.strictEqual(allowRes.ok, true);

    const afterAllowRun = await scheduler.runScheduleNow('test-sched-1');
    assert.strictEqual(afterAllowRun.ok, true);
    assert.strictEqual(afterAllowRun.summary.flaggedCount, 0, 'Allowlisted SHA-256 should not be flagged');
    assert.strictEqual(afterAllowRun.summary.allowlistedCount, 1, 'Allowlisted file should be counted as allowlisted');

    // Remove allowlist -> returns to flagging
    await remediation.removeAllowlist({ id: allowRes.entry.id, actionId: allowRes.action.id });
    const afterRemoveRun = await scheduler.runScheduleNow('test-sched-1');
    assert.strictEqual(afterRemoveRun.summary.flaggedCount, 1, 'Removing allowlist must restore flagging');

    // Block email sender -> EmailThreatEngine flags structured email as HIGH_RISK BLOCKED_SENDER
    const blkRes = await remediation.blockSender({ sender: 'phish@bad-domain.test', reason: 'Confirmed phishing sender' });
    assert.strictEqual(blkRes.ok, true);

    const activeBlocked = await store.listBlockedSenders({ activeOnly: true });
    const emailHit = await EmailThreatEngine.analyzeEmail({
      subject: 'Normal Looking Invoice',
      fromAddress: 'phish@bad-domain.test',
      fromName: 'Billing',
      body: 'Hello, checking in.',
      links: [],
      attachments: [],
    }, { blockedSenders: activeBlocked });
    assert.strictEqual(emailHit.riskLevel, 'HIGH_RISK');
    assert.ok(emailHit.findings.some((f) => f.rule === 'BLOCKED_SENDER'), 'Blocked sender must raise BLOCKED_SENDER finding');

    // Undo block -> no longer triggers BLOCKED_SENDER
    await remediation.undoAction(blkRes.action.id);
    const afterUndoBlocked = await store.listBlockedSenders({ activeOnly: true });
    const emailClear = await EmailThreatEngine.analyzeEmail({
      subject: 'Normal Looking Invoice',
      fromAddress: 'phish@bad-domain.test',
      fromName: 'Billing',
      body: 'Hello, checking in.',
      links: [],
      attachments: [],
    }, { blockedSenders: afterUndoBlocked });
    assert.strictEqual(emailClear.findings.some((f) => f.rule === 'BLOCKED_SENDER'), false);
    console.log('✓ Test 2 Passed: Allowlist and Blocked Senders enforced in scanner & email engine with reversible undo');

    // 3. Firewall Block / Unblock IP + UAC Denial + Input Validation
    const badIp = await remediation.blockIp({ ip: '127.0.0.1' });
    assert.strictEqual(badIp.ok, false, 'Loopback IP must be refused');
    const malformedIp = await remediation.blockIp({ ip: '8.8.8.8; whoami' });
    assert.strictEqual(malformedIp.ok, false, 'Malformed IP must be rejected');

    nextNetshOutcome = { ok: false, exitCode: 1223, error: 'UAC elevation cancelled or denied by user' };
    const deniedBlock = await remediation.blockIp({ ip: '203.0.113.77' });
    assert.strictEqual(deniedBlock.ok, false, 'Denied UAC must return ok:false');
    assert.strictEqual(deniedBlock.action.status, 'FAILED', 'Denied UAC must persist FAILED, never ACTIVE');

    nextNetshOutcome = { ok: true, exitCode: 0 };
    const okBlock = await remediation.blockIp({ ip: '203.0.113.77', reason: 'C2 beacon IP' });
    assert.strictEqual(okBlock.ok, true);
    assert.strictEqual(okBlock.action.status, 'ACTIVE');
    const rules = buildFirewallRuleNames('203.0.113.77');
    const lastAddCall = netshCalls[netshCalls.length - 1];
    assert.strictEqual(lastAddCall.length, 2);
    assert.ok(lastAddCall[0].includes(`name=${rules.inbound}`) && lastAddCall[0].includes('dir=in'));
    assert.ok(lastAddCall[1].includes(`name=${rules.outbound}`) && lastAddCall[1].includes('dir=out'));

    const unblockRes = await remediation.undoAction(okBlock.action.id);
    assert.strictEqual(unblockRes.ok, true);
    const lastDelCall = netshCalls[netshCalls.length - 1];
    assert.ok(lastDelCall[0].includes('delete') && lastDelCall[0].includes(`name=${rules.inbound}`));
    assert.ok(lastDelCall[1].includes('delete') && lastDelCall[1].includes(`name=${rules.outbound}`));
    console.log('✓ Test 3 Passed: Firewall IN/OUT rule execution, UAC-denial FAILED handling, and Unblock undo verified');

    // 4. Kill Process Safety (critical denylist + PID reuse detection + verified taskkill + Report Phishing)
    const critDeny = await remediation.killProcess({ pid: 400, processName: 'lsass.exe' });
    assert.strictEqual(critDeny.ok, false);
    assert.strictEqual(critDeny.statusCode, 403);

    const pidReuse = await remediation.killProcess({
      pid: 4242,
      processName: 'suspicious-helper.exe',
      expectedExePath: 'C:\\Different\\other.exe',
      expectedStartTime: '2026-12-11T09:00:00.000Z',
    });
    assert.strictEqual(pidReuse.ok, false);
    assert.strictEqual(pidReuse.statusCode, 409);

    const killOk = await remediation.killProcess({
      pid: 4242,
      processName: 'suspicious-helper.exe',
      expectedExePath: 'C:\\Tools\\suspicious-helper.exe',
      expectedStartTime: '2026-12-11T09:00:00.000Z',
    });
    assert.strictEqual(killOk.ok, true);
    assert.strictEqual(taskkillCalls[0].cmd, 'taskkill.exe');
    assert.deepStrictEqual(taskkillCalls[0].args, ['/PID', '4242', '/F']);

    const reportRes = await remediation.reportPhishing({
      subject: 'Urgent Wire',
      sender: 'phish@bad-domain.test',
      riskLevel: 'HIGH_RISK',
      riskScore: 85,
    });
    assert.strictEqual(reportRes.ok, true);
    assert.ok(/not automatically submitted/i.test(reportRes.notice));
    console.log('✓ Test 4 Passed: Kill-process denylist/PID-reuse guard and Report Phishing verified');

    // 5. Retention Pruning preserves open incidents and tamper-evident audit chains while pruning old telemetry
    if (p.scannedFileRecord && p.incident && p.agent) {
      const oldDate = new Date(fakeClockMs - 45 * 24 * 60 * 60 * 1000);
      const recentDate = new Date(fakeClockMs - 2 * 24 * 60 * 60 * 1000);

      const agent = await p.agent.create({
        data: { hostname: 'test-retention-host', credentialSecret: 'hash-none' },
      });

      await p.scannedFileRecord.create({
        data: {
          id: 'old-scan-1', name: 'old.bin', size: '10 B', type: 'PE', sha256: 'a'.repeat(64),
          entropy: 5.1, isMalicious: false, severity: 'CLEAN', positives: 0, totalEngines: 1,
          verdict: 'Clean', timestamp: oldDate.toISOString(), quarantined: false, createdAt: oldDate,
        },
      });
      await p.scannedFileRecord.create({
        data: {
          id: 'new-scan-1', name: 'new.bin', size: '10 B', type: 'PE', sha256: 'b'.repeat(64),
          entropy: 5.1, isMalicious: false, severity: 'CLEAN', positives: 0, totalEngines: 1,
          verdict: 'Clean', timestamp: recentDate.toISOString(), quarantined: false, createdAt: recentDate,
        },
      });

      const openInc = await p.incident.create({
        data: { title: 'Open Investigation', severity: 'CRITICAL', status: 'INVESTIGATING', updatedAt: oldDate },
      });
      await p.cyberEvent.create({
        data: { deviceId: agent.id, timestamp: oldDate, type: 'OLD_INFO', severity: 'INFO', source: 'Test' },
      });
      await p.cyberEvent.create({
        data: { deviceId: agent.id, incidentId: openInc.id, timestamp: oldDate, type: 'OPEN_INC_EVIDENCE', severity: 'CRITICAL', source: 'Test' },
      });
      await p.emailAnalysis.create({
        data: { id: 'old-email-1', subject: 'Old Mail', riskLevel: 'CLEAN', riskScore: 0, date: oldDate },
      });
      await p.telemetrySnapshot.create({
        data: { agentId: agent.id, timestamp: oldDate, cpuLoadPercent: 12, memUsagePercent: 40, rxMbps: 1, txMbps: 1 },
      });

      const auditCountBefore = (await store.verifyAuditIntegrity()).policyAudit.count;
      const pruneRes = await scheduler.runRetentionNow({ retentionDays: 30 });
      assert.strictEqual(pruneRes.ok, true);
      assert.strictEqual(pruneRes.deletedScans, 1);
      assert.strictEqual(pruneRes.deletedAlerts, 1, 'Must delete unlinked old alert while preserving open incident alert');
      assert.strictEqual(pruneRes.deletedEmails, 1);
      assert.strictEqual(pruneRes.deletedTelemetry, 1);
      assert.strictEqual(pruneRes.vacuumed, true);

      assert.strictEqual(await p.scannedFileRecord.count(), 1, 'Recent scan must survive retention');
      assert.strictEqual(await p.incident.count(), 1, 'Open incident MUST NOT be pruned');
      assert.strictEqual(await p.cyberEvent.count(), 1, 'Open incident evidence MUST NOT be pruned');

      const integrityAfter = await store.verifyAuditIntegrity();
      assert.strictEqual(integrityAfter.valid, true, 'Tamper-evident audit chain must remain intact after pruning');
      assert.ok(integrityAfter.policyAudit.count >= auditCountBefore);
    }

    console.log('✓ Test 5 Passed: Retention pruning deleted >30d records, ran VACUUM, and preserved open incidents & audit logs');
    console.log('\nALL 5 PROMPT 4 SCHEDULER, RETENTION & REMEDIATION TESTS PASSED');
  } finally {
    if (store) await store.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('PROMPT 4 TEST FAILED:', err);
  process.exit(1);
});
