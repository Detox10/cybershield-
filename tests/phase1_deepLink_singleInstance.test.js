const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  extractDeepLinkFromArgv,
  parseDeepLinkUrl,
  redactDeepLinkForAudit,
} = require('../backend/deepLink');
const {
  deepLinkUrlSchema,
  deepLinkResolutionSchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');
const { PersistenceStore } = require('../backend/persistenceStore');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('--- CyberShield Phase 1.8 Deep-Link & Single-Instance Lock Tests ---');

  // 1. Valid Deep-Link Parsing Tests
  const jFrag = parseDeepLinkUrl('cybershield://join#SUP-ABCD-1234');
  assert.strictEqual(jFrag.ok, true);
  assert.strictEqual(jFrag.action, 'join');
  assert.strictEqual(jFrag.targetView, 'support');
  assert.strictEqual(jFrag.token, 'SUP-ABCD-1234');
  assert.strictEqual(jFrag.tokenSource, 'fragment');
  assert.strictEqual(jFrag.hasFragmentSecret, true);
  assert.ok(jFrag.redactedDisplay.startsWith('SUP-...') && jFrag.redactedDisplay.includes('13 chars'));

  const jQuery = parseDeepLinkUrl('cybershield://join?code=SUP-ABCD-1234');
  assert.strictEqual(jQuery.ok, true);
  assert.strictEqual(jQuery.action, 'join');
  assert.strictEqual(jQuery.targetView, 'support');
  assert.strictEqual(jQuery.token, 'SUP-ABCD-1234');
  assert.strictEqual(jQuery.tokenSource, 'query');
  assert.strictEqual(jQuery.hasFragmentSecret, false);

  const pLink = parseDeepLinkUrl('cybershield://pair#CS-PAIR-TOKEN-99');
  assert.strictEqual(pLink.ok, true);
  assert.strictEqual(pLink.action, 'pair');
  assert.strictEqual(pLink.targetView, 'devices');
  assert.strictEqual(pLink.token, 'CS-PAIR-TOKEN-99');
  console.log('✓ Test 1 Passed: Valid cybershield://join and cybershield://pair URLs parsed accurately');

  // 2. Malicious / Invalid Deep-Link Rejection Tests
  const badUrls = [
    '',
    'javascript:alert(1)',
    'http://evil.com/join#ABCD-1234',
    'cybershield://exec?cmd=calc',
    'cybershield://approve#123456',
    'cybershield://settings#123456',
    'cybershield://join#bad/../path',
    'cybershield://join#<script>alert(1)</script>',
    'cybershield://join#SUP-AAAA\r\nINJECT',
    'cybershield://join#',
    'cybershield://join',
    'cybershield://join/extra/path#SUP-1234',
    `cybershield://join#${'A'.repeat(2100)}`,
  ];
  for (const bad of badUrls) {
    const res = parseDeepLinkUrl(bad);
    assert.strictEqual(res.ok, false, `Malicious/invalid deep link MUST be rejected: ${bad.slice(0, 60)}`);
  }
  console.log('✓ Test 2 Passed: All invalid schemes, actions, XSS, traversal, control chars & oversized URLs rejected');

  // 3. Secret Redaction & SQLite Audit Integrity Test
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p18-test-'));
  const dbPath = path.join(tmpDir, 'deeplink-audit.db');
  const secretToken = 'SECRETPAYLOADTOKEN9876543210ZYXW';
  const rawSecretUrl = `cybershield://join#${secretToken}`;
  const parsedSecret = parseDeepLinkUrl(rawSecretUrl);
  assert.strictEqual(parsedSecret.ok, true);

  const redacted = redactDeepLinkForAudit(rawSecretUrl, parsedSecret);
  assert.strictEqual(redacted.includes(secretToken), false, 'Redacted string MUST never contain raw secret token');
  const redactedInvalid = redactDeepLinkForAudit(`cybershield://exec#${secretToken}`, null);
  assert.strictEqual(redactedInvalid.includes(secretToken), false, 'Invalid redaction MUST never leak secret fragment');

  try {
    const store = new PersistenceStore();
    await store.init(dbPath);
    await store.appendPolicyAudit({
      itemId: 'deep-link',
      status: 'ACKNOWLEDGED',
      actionLabel: 'DEEP_LINK_RECEIVED: cybershield://join',
      details: { id: parsedSecret.id, redactedUrl: redacted, redactedDisplay: parsedSecret.redactedDisplay },
    });
    await store.appendPolicyAudit({
      itemId: 'deep-link',
      status: 'REJECTED',
      actionLabel: 'DEEP_LINK_REJECTED',
      details: { redactedUrl: redactedInvalid },
    });

    const hist = await store.listPolicyAuditMapAndHistory(20);
    const dumped = JSON.stringify(hist);
    assert.strictEqual(dumped.includes(secretToken), false, 'SQLite policy_audit MUST NOT persist raw deep-link tokens');
    const integrity = await store.verifyAuditIntegrity();
    assert.strictEqual(integrity.valid, true);
    await store.close();
    console.log('✓ Test 3 Passed: Secret redaction strips raw fragments & SQLite audit hash chain verifies cleanly');
  } finally {
    await sleep(120);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch (_) {}
  }

  // 4. extractDeepLinkFromArgv Test
  assert.strictEqual(
    extractDeepLinkFromArgv([
      'C:\\Program Files\\CyberShield\\CyberShield.exe',
      '--allow-file-access-from-files',
      'cybershield://join#TOKEN1234',
    ]),
    'cybershield://join#TOKEN1234'
  );
  assert.strictEqual(extractDeepLinkFromArgv(['electron.exe', '.', '--user-data-dir=C:\\tmp']), null);
  console.log('✓ Test 4 Passed: extractDeepLinkFromArgv extracts cybershield:// links from second-instance argv cleanly');

  // 5. Zod Resolution & Static Structural Invariants
  assert.strictEqual(validateIpcPayload(deepLinkUrlSchema, 'cybershield://join#ABCD1234').ok, true);
  assert.strictEqual(
    validateIpcPayload(deepLinkResolutionSchema, { id: crypto.randomUUID(), decision: 'review' }).ok,
    true
  );
  assert.strictEqual(
    validateIpcPayload(deepLinkResolutionSchema, { id: crypto.randomUUID(), decision: 'dismiss' }).ok,
    true
  );
  assert.strictEqual(
    validateIpcPayload(deepLinkResolutionSchema, { id: 'not-a-uuid', decision: 'review' }).ok,
    false
  );
  assert.strictEqual(
    validateIpcPayload(deepLinkResolutionSchema, { id: crypto.randomUUID(), decision: 'auto-connect' }).ok,
    false
  );

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('app.requestSingleInstanceLock()'));
  assert.ok(mainSrc.includes('if (!gotSingleInstanceLock)'));
  assert.ok(mainSrc.includes("app.on('second-instance'"));
  assert.ok(mainSrc.includes("app.on('open-url'"));
  assert.ok(mainSrc.includes("app.setAsDefaultProtocolClient('cybershield'"));
  assert.ok(mainSrc.includes("ipcMain.handle('app:getPendingDeepLink'"));
  assert.ok(mainSrc.includes("ipcMain.handle('app:resolveDeepLink'"));
  assert.ok(mainSrc.includes('validateIpcPayload(deepLinkResolutionSchema'));

  const modalSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'cs2', 'DeepLinkConfirmModal.tsx'),
    'utf8'
  );
  assert.ok(modalSrc.includes('setInputLock'));
  assert.ok(modalSrc.includes('An external link opened CyberShield'));
  assert.strictEqual(
    /approveSupportSession|postSupportSignal|connectPeer|startListener/.test(modalSrc),
    false,
    'DeepLinkConfirmModal must NEVER auto-connect or approve sessions'
  );
  console.log('✓ Test 5 Passed: Single-instance, Zod resolution & never-auto-acting modal invariants verified');

  console.log('ALL PHASE 1.8 DEEP-LINK & SINGLE-INSTANCE TESTS PASSED!');
}

main().catch((err) => {
  console.error('PHASE 1.8 TEST FAILED:', err);
  process.exit(1);
});
