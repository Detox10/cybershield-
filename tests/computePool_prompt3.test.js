const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { ComputePoolManager, BandwidthLimiter } = require('../backend/computePoolManager');

async function runTests() {
  console.log('--- CyberShield Prompt 3 Enforced Compute Pool Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-prompt3-compute-'));
  const dbPath = path.join(tmpRoot, 'compute_prompt3.db');
  let store = null;
  let reopened = null;

  try {
    store = new PersistenceStore();
    await store.init(dbPath);

    let onBattery = true;
    let idleSeconds = 10;
    // Fixed Wednesday 14:00 local time
    let mockNow = new Date(2026, 11, 9, 14, 0, 0);

    const manager = new ComputePoolManager({
      governor: { mode: 'NORMAL', isThrottled: false, systemCpuPercent: 22, systemMemPercent: 45 },
      persistence: store,
      powerProvider: {
        isOnBatteryPower: () => onBattery,
        getSystemIdleTime: () => idleSeconds,
      },
      nowProvider: () => mockNow,
    });

    // 1. acPowerOnly enforcement
    manager.setPolicy({
      enabled: true,
      paused: false,
      acPowerOnly: true,
      idleOnly: false,
      scheduleEnabled: false,
    });

    const batteryReject = manager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 'b1', data: 'battery-test' }],
    });
    assert.strictEqual(batteryReject.ok, false);
    assert.strictEqual(batteryReject.reasonCode, 'BATTERY_POWER');
    assert.ok(/battery power/i.test(batteryReject.error));
    assert.strictEqual(manager.getState().rejectedReasons[0].reasonCode, 'BATTERY_POWER');

    onBattery = false;
    manager.onPowerStateChanged();
    const acSubmit = manager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 'ac1', data: 'ac-power-ok' }],
    });
    assert.strictEqual(acSubmit.ok, true);
    const acDone = await manager.waitForJob(acSubmit.jobId);
    assert.strictEqual(acDone.status, 'COMPLETED');
    console.log('✓ Test 1 Passed: acPowerOnly blocked battery execution and allowed execution on AC');

    // 2. idleOnly + idleThresholdSeconds deferral and auto-resume
    idleSeconds = 15;
    manager.setPolicy({ idleOnly: true, idleThresholdSeconds: 120 });
    const idleDefer = manager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 'idle-1', data: 'wait-for-idle' }],
    });
    assert.strictEqual(idleDefer.ok, true);
    assert.strictEqual(idleDefer.deferred, true);
    assert.strictEqual(idleDefer.job.status, 'QUEUED');
    assert.strictEqual(manager.getState().poolStatus, 'PAUSED');
    assert.ok(/idle threshold/i.test(manager.getState().pauseReason || ''));

    idleSeconds = 180;
    manager.evaluatePolicyGates();
    const idleDone = await manager.waitForJob(idleDefer.jobId);
    assert.strictEqual(idleDone.status, 'COMPLETED');
    manager.setPolicy({ idleOnly: false });
    console.log('✓ Test 2 Passed: idleOnly deferred active host execution and auto-resumed at threshold');

    // 3. allowedHours overnight schedule enforcement (22:00 -> 06:00)
    mockNow = new Date(2026, 11, 9, 14, 0, 0); // 14:00 (blocked)
    manager.setPolicy({
      scheduleEnabled: true,
      allowedDays: [0, 1, 2, 3, 4, 5, 6],
      startHour: 22,
      endHour: 6,
    });
    const outSched = manager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 's1', data: 'daytime-blocked' }],
    });
    assert.strictEqual(outSched.ok, false);
    assert.strictEqual(outSched.reasonCode, 'OUTSIDE_SCHEDULE');

    mockNow = new Date(2026, 11, 9, 23, 30, 0); // 23:30 (allowed)
    const eveningSubmit = manager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 's2', data: 'evening-allowed' }],
    });
    assert.strictEqual(eveningSubmit.ok, true);
    assert.strictEqual((await manager.waitForJob(eveningSubmit.jobId)).status, 'COMPLETED');

    mockNow = new Date(2026, 11, 10, 2, 15, 0); // 02:15 (overnight allowed)
    const nightSubmit = manager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 's3', data: 'night-allowed' }],
    });
    assert.strictEqual(nightSubmit.ok, true);
    assert.strictEqual((await manager.waitForJob(nightSubmit.jobId)).status, 'COMPLETED');
    manager.setPolicy({ scheduleEnabled: false });
    console.log('✓ Test 3 Passed: allowedHours blocked 14:00 and allowed 23:30 / 02:15 overnight window');

    // 4. BandwidthLimiter token bucket enforcement at 0.5 Mbps (62,500 B/s)
    const limiter = new BandwidthLimiter(0.5);
    const delayMs = await limiter.acquire(40000);
    assert.ok(delayMs >= 350, `Expected throttled duration >= 350ms at 0.5 Mbps, got ${delayMs}ms`);
    console.log(`✓ Test 4 Passed: BandwidthLimiter paced 40 KB at 0.5 Mbps in ${delayMs}ms`);

    // 5. maxRamMb V8 resourceLimits OOM isolation
    const oomWorkerPath = path.join(tmpRoot, 'oom-test-worker.js');
    fs.writeFileSync(
      oomWorkerPath,
      `const chunks = [];
       function grow() {
         const arr = new Array(250000);
         for (let i = 0; i < arr.length; i += 1) arr[i] = 'v8-heap-item-' + i;
         chunks.push(arr);
         setImmediate(grow);
       }
       grow();`
    );
    const oomManager = new ComputePoolManager({
      governor: { mode: 'NORMAL', isThrottled: false },
      workerScriptPath: oomWorkerPath,
    });
    oomManager.setPolicy({
      enabled: true,
      paused: false,
      acPowerOnly: false,
      maxRamMb: 16,
      maxJobTimeoutMs: 10000,
    });
    const oomSub = oomManager.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 'oom1', data: 'trigger-heap-limit' }],
    });
    assert.strictEqual(oomSub.ok, true);
    const oomResult = await oomManager.waitForJob(oomSub.jobId);
    assert.strictEqual(oomResult.status, 'FAILED');
    assert.ok(
      /maxRamMb|ERR_WORKER_OUT_OF_MEMORY|exited unexpectedly/i.test(oomResult.error || ''),
      `Unexpected OOM error string: ${oomResult.error}`
    );
    console.log(`✓ Test 5 Passed: Tight maxRamMb (16 MB) halted worker cleanly without crashing host (${oomResult.error})`);

    // 6. FILE_HASH_MANIFEST & LOG_PATTERN_SCAN + measured CPU-s credits + Retry + SQLite Persistence
    const sampleDir = path.join(tmpRoot, 'sample-manifest-dir');
    fs.mkdirSync(path.join(sampleDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(sampleDir, 'alpha.txt'), 'alpha-content', 'utf8');
    fs.writeFileSync(path.join(sampleDir, 'nested', 'beta.bin'), Buffer.from([1, 2, 3, 4, 5]));
    const expectedAlphaSha = crypto.createHash('sha256').update('alpha-content', 'utf8').digest('hex');

    const manifestSub = manager.submitJob({
      workloadType: 'FILE_HASH_MANIFEST',
      items: [{ directoryPath: sampleDir }],
    });
    assert.strictEqual(manifestSub.ok, true);
    const manifestDone = await manager.waitForJob(manifestSub.jobId);
    assert.strictEqual(manifestDone.status, 'COMPLETED', manifestDone.error || 'manifest failed');
    assert.strictEqual(manifestDone.digestVerified, true);
    assert.strictEqual(manifestDone.result.processedCount, 2);
    const alphaEntry = manifestDone.result.items.find((i) => i.relativePath === 'alpha.txt');
    assert.ok(alphaEntry && alphaEntry.sha256 === expectedAlphaSha);

    const logSub = manager.submitJob({
      workloadType: 'LOG_PATTERN_SCAN',
      items: [
        { id: 'l1', lineNumber: 1, data: 'Failed password for invalid user root from 203.0.113.5' },
        { id: 'l2', lineNumber: 2, data: 'GET /favicon.ico 200 OK' },
        { id: 'l3', lineNumber: 3, data: 'powershell.exe -NoP -W Hidden -EncodedCommand UABvAHcAZQByAA==' },
      ],
    });
    assert.strictEqual(logSub.ok, true);
    const logDone = await manager.waitForJob(logSub.jobId);
    assert.strictEqual(logDone.status, 'COMPLETED', logDone.error || 'log scan failed');
    assert.strictEqual(logDone.digestVerified, true);
    assert.strictEqual(logDone.result.processedCount, 3);
    assert.strictEqual(logDone.result.flaggedCount, 2);
    assert.ok(logDone.cpuSeconds > 0, 'Expected real measured cpuSeconds > 0');

    // Verify retryJob works cleanly
    const retryRes = manager.retryJob(logSub.jobId);
    assert.strictEqual(retryRes.ok, true);
    const retryDone = await manager.waitForJob(retryRes.jobId);
    assert.strictEqual(retryDone.status, 'COMPLETED');

    await new Promise((r) => setTimeout(r, 120));
    const beforeCloseState = manager.getState();
    assert.ok(beforeCloseState.creditsLedger.length >= 6);
    assert.ok(beforeCloseState.creditsLedger[0].cpuSeconds > 0);
    assert.ok(beforeCloseState.creditsTotal > 0);

    await store.close();
    store = null;

    // Reload from SQLite and verify policy, jobs, credits ledger, and rejected log persist across restart
    reopened = new PersistenceStore();
    await reopened.init(dbPath);
    const reloadedManager = new ComputePoolManager({ persistence: reopened });
    await reloadedManager.loadFromPersistence();
    const reloadedState = reloadedManager.getState();
    assert.strictEqual(reloadedState.policy.enabled, true);
    assert.ok(reloadedState.jobs.length >= 6);
    assert.strictEqual(reloadedState.creditsTotal, beforeCloseState.creditsTotal);
    assert.ok(reloadedState.rejectedReasons.some((r) => r.reasonCode === 'BATTERY_POWER'));
    assert.ok(reloadedState.rejectedReasons.some((r) => r.reasonCode === 'OUTSIDE_SCHEDULE'));
    console.log('✓ Test 6 Passed: FILE_HASH_MANIFEST, LOG_PATTERN_SCAN, Retry, CPU-seconds credits, and SQLite persistence verified');

    console.log('\nALL 6 PROMPT 3 COMPUTE POOL ENFORCEMENT TESTS PASSED');
  } finally {
    if (store) await store.close().catch(() => {});
    if (reopened) await reopened.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('PROMPT 3 TEST FAILED:', err);
  process.exit(1);
});
