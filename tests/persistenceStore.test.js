const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { ComputePoolManager } = require('../backend/computePoolManager');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');

async function runTests() {
  console.log('--- CyberShield Versioned SQLite Persistence & Hash-Chain Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-persist-test-'));
  const dbPath = path.join(tmpRoot, 'cybershield_test.db');

  let store = null;
  let reopened = null;
  try {
    // 1. Initialize DB, create records across all 11 tables via managers + store, then close & reopen
    store = new PersistenceStore();
    await store.init(dbPath);

    const cp = new ComputePoolManager({
      governor: { isThrottled: false, mode: 'NORMAL' },
      persistence: store,
    });
    cp.setPolicy({ enabled: true, paused: false, maxCpuPercent: 50, maxConcurrentJobs: 1 });
    const jobRes = cp.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: 'f1', data: 'persistent-payload' }],
    });
    assert.equal(jobRes.ok, true);
    await cp.waitForJob(jobRes.jobId);
    // Allow async _persistJob/_persistCredit microtasks to settle cleanly before DB close
    await new Promise((r) => setTimeout(r, 80));

    const rs = new RemoteSupportManager({ persistence: store });
    const inv = rs.createInvite({ operatorName: 'AliceHelper', scamWarningAcknowledged: true });
    assert.equal(inv.ok, true);
    const appRes = rs.approveSession({ code: inv.code, targetName: 'BobPC', scamWarningAcknowledged: true });
    assert.equal(appRes.ok, true);
    await new Promise((r) => setTimeout(r, 80));

    await store.upsertIncident({
      id: 'inc-persist-1',
      title: 'Persistent Incident Check',
      severity: 'HIGH',
      status: 'INVESTIGATING',
      stage: 'INVESTIGATING',
    });
    await store.setIncidentStage({ incidentId: 'inc-persist-1', fromStage: 'NEW', toStage: 'INVESTIGATING' });
    await store.addIncidentNote({ incidentId: 'inc-persist-1', noteText: 'First forensic note' });
    await store.setDeviceTag({ deviceId: 'dev-123', tag: 'Engineering-Lab' });
    await store.saveGraphView({ name: 'DefaultCluster', preset: { zoom: 1.1, pan: { x: 10, y: 20 } } });
    await store.setSetting('retentionDays', 45);

    const integrityClean = await store.verifyAuditIntegrity();
    assert.equal(integrityClean.valid, true);
    assert.ok(integrityClean.policyAudit.count >= 1);
    assert.ok(integrityClean.remoteSupportAudit.count >= 2);
    await store.close();

    // 2. Reopen DB on fresh instances to prove full restart persistence
    reopened = new PersistenceStore();
    await reopened.init(dbPath);

    const cpReloaded = new ComputePoolManager({ persistence: reopened });
    await cpReloaded.loadFromPersistence();
    const cpState = cpReloaded.getState();
    assert.equal(cpState.jobs.length, 1);
    assert.equal(cpState.jobs[0].id, jobRes.jobId);
    assert.ok(cpState.creditsTotal > 0);

    const rsReloaded = new RemoteSupportManager({ persistence: reopened });
    await rsReloaded.loadFromPersistence();
    assert.ok(rsReloaded.getAuditHistory().length >= 2);

    assert.equal((await reopened.getIncidentStagesMap())['inc-persist-1'], 'INVESTIGATING');
    assert.equal((await reopened.getIncidentNotesMap())['inc-persist-1'][0], 'First forensic note');
    assert.equal((await reopened.getDeviceTagsMap())['dev-123'], 'Engineering-Lab');
    assert.equal((await reopened.listGraphViewsMap()).DefaultCluster.zoom, 1.1);
    assert.equal(await reopened.getSetting('retentionDays'), 45);
    console.log('✓ Test 1 Passed: All 11 tables persist accurately across DB connection close & reopen');

    // 3. Test legacy localStorage payload migration
    const migRes = await reopened.migrateLocalStoragePayload({
      incidentStages: { 'inc-legacy-9': 'CONTAINED' },
      incidentNotes: { 'inc-legacy-9': ['Legacy analyst note'] },
      deviceTags: { 'dev-legacy': 'Finance' },
      graphViews: { LegacyPreset: { zoom: 0.85, pan: { x: 0, y: 0 } } },
      policyAudit: { 'pol-legacy': { status: 'ACKNOWLEDGED', actionLabel: 'Imported from legacy' } },
    });
    assert.equal(migRes.ok, true);
    assert.equal((await reopened.getDeviceTagsMap())['dev-legacy'], 'Finance');
    assert.equal((await reopened.getIncidentStagesMap())['inc-legacy-9'], 'CONTAINED');
    console.log('✓ Test 2 Passed: Idempotent localStorage payload migration into SQLite succeeded');

    // 4. Test AES-256-GCM .csbackup export/restore and wrong passphrase rejection
    const exported = await reopened.exportEncryptedBackup('StrongBackupPass!99');
    assert.equal(exported.ok, true);
    const badRestore = await reopened.restoreEncryptedBackup(exported.content, 'WrongPassphrase!');
    assert.equal(badRestore.ok, false);

    await reopened.deleteAllUserData();
    assert.equal(Object.keys(await reopened.getDeviceTagsMap()).length, 0);

    const goodRestore = await reopened.restoreEncryptedBackup(exported.content, 'StrongBackupPass!99');
    assert.equal(goodRestore.ok, true);
    assert.equal((await reopened.getDeviceTagsMap())['dev-123'], 'Engineering-Lab');
    assert.equal((await reopened.verifyAuditIntegrity()).valid, true);
    console.log('✓ Test 3 Passed: Encrypted .csbackup round-trips data and rejects wrong passphrase');

    // 5. Tamper detection test on SHA-256 audit hash chain
    const seqRows = await reopened.prisma.$queryRawUnsafe(`SELECT MIN(seq) AS minSeq FROM policy_audit`);
    const targetSeq = Number(seqRows?.[0]?.minSeq || 1);
    await reopened.prisma.$executeRawUnsafe(
      `UPDATE policy_audit SET status = 'FORGED_STATUS' WHERE seq = ?`,
      targetSeq
    );
    const tamperCheck = await reopened.verifyAuditIntegrity();
    assert.equal(tamperCheck.valid, false);
    assert.equal(tamperCheck.policyAudit.valid, false);
    assert.equal(tamperCheck.policyAudit.brokenSeq, targetSeq);
    console.log(`✓ Test 4 Passed: Tamper-evident hash chain immediately detects row mutation at seq=${targetSeq}`);

    await reopened.close();
    console.log('\nALL 4 SQLITE PERSISTENCE & HASH-CHAIN TESTS PASSED');
  } finally {
    if (store) await store.close().catch(() => {});
    if (reopened) await reopened.close().catch(() => {});
    await new Promise((r) => setTimeout(r, 100));
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {}
  }
}

runTests().catch((err) => {
  console.error('Persistence test suite failure:', err);
  process.exit(1);
});
