const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { SecurityStore } = require('../backend/securityStore');
const {
  inspectBufferContent,
  scanDirectory,
  QuarantineVault,
} = require('../backend/extendedScanner');
const { checkPasswordHibp, explainAlertWithAi } = require('../backend/securityTools');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { ComputePoolManager } = require('../backend/computePoolManager');

async function runTests() {
  console.log('--- CyberShield Extended Security, Scanner & Co-Working Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-ext-test-'));

  try {
    // 1. SecurityStore Keystore & Settings Backup (no plaintext exposure in summary)
    const store = new SecurityStore(path.join(tmpRoot, 'keystore'));
    const saveRes = store.saveApiKey('virustotal', 'vt-secret-test-key-9988');
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.configured, true);
    const summary = store.getApiKeysSummary();
    assert.equal(summary.keys.virustotal.configured, true);
    assert.equal(summary.keys.virustotal.last4, '••••9988');
    assert.equal(JSON.stringify(summary).includes('vt-secret-test-key'), false);
    assert.equal(store.getDecryptedApiKey('virustotal'), 'vt-secret-test-key-9988');
    const backup = store.exportConfigBackup();
    assert.equal(backup.schemaVersion, '2.0');
    console.log('✓ Test 1 Passed: SecurityStore encrypts API keys, masks summary, and exports config');

    // 2. YARA signature + entropy + Folder scan
    const scanDir = path.join(tmpRoot, 'scan-sample');
    fs.mkdirSync(scanDir, { recursive: true });
    const benignPath = path.join(scanDir, 'notes.txt');
    const flaggedPath = path.join(scanDir, 'eicar_sample.txt');
    fs.writeFileSync(benignPath, 'Hello benign CyberShield documentation text.');
    fs.writeFileSync(
      flaggedPath,
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H* https://192.168.1.55/test'
    );
    const bufCheck = inspectBufferContent(fs.readFileSync(flaggedPath), 'eicar_sample.txt');
    assert.equal(bufCheck.yaraMatches.some((m) => m.id === 'CS_RULE_EICAR_TEST'), true);
    const dirResult = scanDirectory(scanDir);
    assert.equal(dirResult.ok, true);
    assert.equal(dirResult.scannedCount, 2);
    assert.equal(dirResult.flaggedCount, 1);
    console.log('✓ Test 2 Passed: YARA signature engine & directory scan detect EICAR indicator cleanly');

    // 3. Real QuarantineVault isolate, restore & SHA-256 verification
    const vault = new QuarantineVault(path.join(tmpRoot, 'vault-base'));
    const originalData = fs.readFileSync(flaggedPath);
    const originalHash = crypto.createHash('sha256').update(originalData).digest('hex');
    const qRes = vault.quarantineFile(flaggedPath, 'Test isolation');
    assert.equal(qRes.ok, true);
    assert.equal(fs.existsSync(flaggedPath), false);
    assert.equal(vault.listQuarantined().length, 1);
    const rRes = vault.restoreFile(qRes.record.id);
    assert.equal(rRes.ok, true);
    assert.equal(fs.existsSync(flaggedPath), true);
    const restoredHash = crypto.createHash('sha256').update(fs.readFileSync(flaggedPath)).digest('hex');
    assert.equal(restoredHash, originalHash);
    console.log('✓ Test 3 Passed: QuarantineVault XOR-neutralizes, restores cleanly, and verifies SHA-256');

    // 4. HIBP k-anonymity prefix-only matching & AI Explainer local fallback
    const testPwd = 'P@ssw0rd123!';
    const sha1 = crypto.createHash('sha1').update(testPwd, 'utf8').digest('hex').toUpperCase();
    const expectedPrefix = sha1.slice(0, 5);
    const expectedSuffix = sha1.slice(5);
    let capturedPrefix = '';
    const hibpRes = await checkPasswordHibp(testPwd, async (prefix) => {
      capturedPrefix = prefix;
      return `AAAAA00000:2\r\n${expectedSuffix}:42\r\nFFFFF11111:1`;
    });
    assert.equal(capturedPrefix, expectedPrefix);
    assert.equal(hibpRes.ok, true);
    assert.equal(hibpRes.pwned, true);
    assert.equal(hibpRes.count, 42);

    const aiRes = await explainAlertWithAi({
      alert: { title: 'Phishing Alert', category: 'Email', severity: 'HIGH', description: 'SPF FAIL' },
      apiKey: null,
    });
    assert.equal(aiRes.ok, true);
    assert.equal(aiRes.mode, 'LOCAL_HEURISTIC');
    assert.ok(Array.isArray(aiRes.nextSteps) && aiRes.nextSteps.length >= 2);
    console.log('✓ Test 4 Passed: HIBP k-anonymity sends 5-char prefix only; AI explainer runs offline');

    // 5. RemoteSupportManager 9-digit Session ID + ComputePoolManager Abuse Blocker & Credits
    const rs = new RemoteSupportManager();
    const invite = rs.createInvite({ operatorName: 'Alice', scamWarningAcknowledged: true });
    assert.ok(/^\d{3}-\d{3}-\d{3}$/.test(invite.numericId));
    const inspectByPin = rs.inspectInvite({ code: invite.numericId.replace(/-/g, '') });
    assert.equal(inspectByPin.ok, true);
    assert.equal(inspectByPin.sessionId, invite.sessionId);

    const cp = new ComputePoolManager({ governor: { isThrottled: false, mode: 'NORMAL' } });
    cp.setPolicy({ enabled: true, paused: false, maxCpuPercent: 50, maxConcurrentJobs: 1 });
    const abuseRes = cp.submitJob({ workloadType: 'HASH_CRACK', items: [{ id: '1', data: 'abc' }] });
    assert.equal(abuseRes.ok, false);
    assert.equal(abuseRes.status, 400);

    const goodJob = cp.submitJob({
      workloadType: 'SHA256_BATCH_VERIFY',
      items: [{ id: '1', data: 'hello-world' }],
    });
    assert.equal(goodJob.ok, true);
    await cp.waitForJob(goodJob.jobId);
    const state = cp.getState();
    assert.ok(state.creditsTotal > 0);
    assert.ok(state.creditsLedger[0].cpuSeconds > 0);
    console.log('✓ Test 5 Passed: 9-digit PIN pairing, Compute abuse blocker, and Credits Ledger verified');

    console.log('\nALL 5 EXTENDED SECURITY & CO-WORKING TESTS PASSED');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Extended test suite failure:', err);
  process.exit(1);
});
