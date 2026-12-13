const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { formatSqliteUrl } = require('../backend/db');
const { PersistenceStore } = require('../backend/persistenceStore');
const { SchedulerManager } = require('../backend/schedulerManager');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { retentionPruneSchema, validateIpcPayload } = require('../backend/ipcValidation');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('--- CyberShield Phase 1.4 SQLite WAL, busy_timeout & Idle-Only VACUUM Tests ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p14-test-'));
  const dbPath = path.join(tmpDir, 'wal-vacuum.db');

  try {
    // 1. formatSqliteUrl & Startup PRAGMA verification
    const urlFromWinPath = formatSqliteUrl('C:\\Users\\Test User\\cybershield.db');
    assert.strictEqual(urlFromWinPath.includes('connection_limit=1'), true);
    assert.strictEqual(urlFromWinPath.startsWith('file:'), true);

    const urlExistingQuery = formatSqliteUrl('file:C:/temp/cs.db?connection_limit=5&cache=shared');
    assert.strictEqual((urlExistingQuery.match(/connection_limit=/g) || []).length, 1, 'Must never duplicate connection_limit');
    assert.strictEqual(urlExistingQuery.includes('connection_limit=1'), true);
    assert.strictEqual(urlExistingQuery.includes('cache=shared'), true);

    const store = new PersistenceStore();
    await store.init(dbPath);
    const pragmaStatus = await store.getSqlitePragmaStatus();
    assert.strictEqual(pragmaStatus.journalMode, 'wal', 'SQLite must boot in WAL mode');
    assert.strictEqual(pragmaStatus.busyTimeout, 5000, 'SQLite busy_timeout must be 5000ms');
    assert.strictEqual(pragmaStatus.synchronous, 1, 'SQLite synchronous=NORMAL (1) must be enabled');
    assert.strictEqual(pragmaStatus.connectionLimit, 1);
    assert.ok(store.datasourceUrl && store.datasourceUrl.includes('connection_limit=1'));
    console.log('✓ Test 1 Passed: Startup PRAGMAs (WAL, busy_timeout=5000, synchronous=NORMAL) & connection_limit=1 verified');

    // 2. Parallel Writers Concurrency Test (36 simultaneous promises across 6 writer methods)
    const promises = [];
    for (let i = 0; i < 6; i += 1) {
      promises.push(
        store.appendPolicyAudit({
          itemId: `conc-pol-${i}`,
          status: 'ACKNOWLEDGED',
          actionLabel: `Concurrent Policy Write #${i}`,
          details: { idx: i },
        })
      );
      promises.push(
        store.appendRemoteSupportAudit({
          event: 'CONCURRENT_EVENT',
          sessionId: `sess-conc-${i}`,
          operatorName: `Helper-${i}`,
          targetName: 'Workstation',
          state: 'ACTIVE_VIEW_ONLY',
          viewOnly: true,
          remoteControlAllowed: false,
          reason: `Parallel test #${i}`,
        })
      );
      promises.push(
        store.upsertRemoteSupportSession({
          sessionId: `sess-conc-${i}`,
          code: `SUP-AA${i}0-BB${i}0`,
          operatorName: `Helper-${i}`,
          targetName: 'Workstation',
          state: 'ACTIVE_VIEW_ONLY',
          viewOnly: true,
          remoteControlAllowed: false,
          controlEpoch: i,
        })
      );
      promises.push(
        store.upsertIncident({
          id: `inc-conc-${i}`,
          title: `Concurrent Incident #${i}`,
          severity: 'MEDIUM',
          status: 'INVESTIGATING',
        })
      );
      promises.push(
        store.upsertCorrelatedAlert({
          ruleId: 'CONC_RULE',
          dedupeKey: `conc-dedupe-${i % 2}`, // Exercise colliding dedupeKey updates too
          severity: 'HIGH',
          title: `Concurrent Alert #${i}`,
          description: 'Concurrency stress check',
          source: 'phase1.4-test',
        })
      );
      promises.push(store.setSetting(`conc_key_${i}`, { val: i }));
    }

    const writeResults = await Promise.all(promises);
    assert.strictEqual(writeResults.length, 36);
    const integrity = await store.verifyAuditIntegrity();
    assert.strictEqual(integrity.valid, true, 'Audit chains must remain valid under 36 parallel writers');
    assert.strictEqual(integrity.policyAudit.valid, true);
    assert.strictEqual(integrity.policyAudit.count, 6);
    assert.strictEqual(integrity.remoteSupportAudit.valid, true);
    assert.strictEqual(integrity.remoteSupportAudit.count, 6);
    assert.strictEqual((await store.listIncidents()).length, 6);
    console.log('✓ Test 2 Passed: 36 simultaneous concurrent SQLite writes completed with 0 SQLITE_BUSY errors & valid hash chains');

    // 3. RemoteSupportManager.hasActiveSession & Support-Session VACUUM Guard Test
    const supportMgr = new RemoteSupportManager({ persistence: store });
    assert.strictEqual(supportMgr.hasActiveSession(), false);
    const inv = supportMgr.createInvite({ operatorName: 'Helper', scamWarningAcknowledged: true });
    assert.strictEqual(inv.ok, true);
    assert.strictEqual(supportMgr.hasActiveSession(), true);

    const p = store._requireClient();
    const oldIso = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    await p.$executeRawUnsafe(
      `INSERT INTO incidents (id, title, severity, status, stage, created_at, updated_at)
       VALUES ('old-resolved-1', 'Old Closed', 'LOW', 'RESOLVED', 'CLOSED', ?, ?)`,
      oldIso,
      oldIso
    );

    const guardedPrune = await store.runRetentionPrune({
      retentionDays: 30,
      isSupportSessionActive: supportMgr.hasActiveSession(),
    });
    assert.strictEqual(guardedPrune.ok, true);
    assert.ok(guardedPrune.deletedClosedIncidents >= 1, 'Expired resolved incident must still be pruned');
    assert.strictEqual(guardedPrune.vacuumed, false, 'VACUUM MUST NOT run while remote support session is active');
    assert.strictEqual(guardedPrune.vacuumDeferred, true);
    assert.ok(/remote support session is active/i.test(guardedPrune.summary));

    supportMgr.stopSession({ sessionId: inv.sessionId, token: inv.hostToken, reason: 'Done' });
    assert.strictEqual(supportMgr.hasActiveSession(), false);
    console.log('✓ Test 3 Passed: Active remote support session defers VACUUM cleanly while pruning expired rows');

    // 4. Idle-Only Deferred VACUUM Scheduler Test
    await p.$executeRawUnsafe(
      `INSERT INTO incidents (id, title, severity, status, stage, created_at, updated_at)
       VALUES ('old-resolved-2', 'Old Closed 2', 'LOW', 'RESOLVED', 'CLOSED', ?, ?)`,
      oldIso,
      oldIso
    );
    // Clear last_retention_prune_at so tick() triggers scheduled prune
    await p.$executeRawUnsafe(`DELETE FROM settings WHERE key = 'last_retention_prune_at'`);

    let isSupportActive = false;
    let idleSecs = 15; // Busy user (< 120s)
    let vacCalls = 0;

    const scheduler = new SchedulerManager({
      persistence: store,
      isSupportSessionActive: () => isSupportActive,
      getSystemIdleTime: () => idleSecs,
      vacuumIdleThresholdSeconds: 120,
      vacuumExecutor: async () => {
        vacCalls += 1;
      },
    });

    // Scheduled tick while user is active (15s idle) -> deletes row, defers VACUUM
    const t1 = await scheduler.tick();
    assert.strictEqual(t1.ranRetention, true);
    assert.strictEqual(t1.ranDeferredVacuum, false);
    assert.strictEqual(vacCalls, 0);
    assert.strictEqual(scheduler.pendingVacuum, true);

    // Tick with 300s idle BUT remote support active -> STILL defers VACUUM
    isSupportActive = true;
    idleSecs = 300;
    const t2 = await scheduler.tick();
    assert.strictEqual(t2.ranDeferredVacuum, false);
    assert.strictEqual(vacCalls, 0);
    assert.strictEqual(scheduler.pendingVacuum, true);

    // Tick once support ends AND idle >= 120s -> runs deferred VACUUM once & clears flag
    isSupportActive = false;
    idleSecs = 300;
    const t3 = await scheduler.tick();
    assert.strictEqual(t3.ranDeferredVacuum, true);
    assert.strictEqual(vacCalls, 1);
    assert.strictEqual(scheduler.pendingVacuum, false);
    console.log('✓ Test 4 Passed: Scheduler defers VACUUM until user idle AND no remote support session is active');

    // Zod schema check for scheduler:runRetentionNow
    assert.strictEqual(validateIpcPayload(retentionPruneSchema, {}).ok, true);
    assert.strictEqual(validateIpcPayload(retentionPruneSchema, { retentionDays: 45, scheduled: false }).ok, true);
    assert.strictEqual(validateIpcPayload(retentionPruneSchema, { retentionDays: 9999 }).ok, false);

    // Verify WAL mode survives DB reopen
    await store.close();
    const reopened = new PersistenceStore();
    await reopened.init(dbPath);
    const postPragma = await reopened.getSqlitePragmaStatus();
    assert.strictEqual(postPragma.journalMode, 'wal');
    assert.strictEqual(postPragma.busyTimeout, 5000);
    await reopened.close();

    console.log('ALL PHASE 1.4 SQLITE WAL, CONCURRENCY & IDLE-ONLY VACUUM TESTS PASSED!');
  } finally {
    await sleep(120);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch (_) {}
  }
}

main().catch((err) => {
  console.error('PHASE 1.4 TEST FAILED:', err);
  process.exit(1);
});
