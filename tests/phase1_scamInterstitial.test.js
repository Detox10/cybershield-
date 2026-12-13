const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager, HELPER_IDENTITY_NOTE } = require('../backend/remoteSupportManager');
const {
  supportCreateInviteSchema,
  supportApproveSessionSchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('--- CyberShield Phase 1.3 Scam Interstitial & Caller Warning Tests ---');

  // 1. Zod Schema Gate Tests
  assert.strictEqual(validateIpcPayload(supportCreateInviteSchema, {}).ok, false);
  assert.strictEqual(
    validateIpcPayload(supportCreateInviteSchema, { operatorName: 'Bank Support', scamWarningAcknowledged: false }).ok,
    false
  );
  assert.strictEqual(
    validateIpcPayload(supportCreateInviteSchema, { operatorName: 'Bank Support', scamWarningAcknowledged: 'true' }).ok,
    false
  );
  assert.strictEqual(
    validateIpcPayload(supportCreateInviteSchema, { operatorName: 'Trusted Friend', scamWarningAcknowledged: true }).ok,
    true
  );

  assert.strictEqual(
    validateIpcPayload(supportApproveSessionSchema, { code: 'SUP-AAAA-BBBB' }).ok,
    false
  );
  assert.strictEqual(
    validateIpcPayload(supportApproveSessionSchema, { code: 'SUP-AAAA-BBBB', scamWarningAcknowledged: false }).ok,
    false
  );
  assert.strictEqual(
    validateIpcPayload(supportApproveSessionSchema, { code: 'SUP-AAAA-BBBB', scamWarningAcknowledged: 'true' }).ok,
    false
  );
  assert.strictEqual(
    validateIpcPayload(supportApproveSessionSchema, { code: 'SUP-AAAA-BBBB', scamWarningAcknowledged: true }).ok,
    true
  );
  console.log('✓ Test 1 Passed: Zod schemas enforce literal scamWarningAcknowledged: true on invite and approve');

  // 2. Backend RemoteSupportManager + SQLite Audit Proof Tests (isolated temp DB)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p13-test-'));
  const dbPath = path.join(tmpDir, 'scam-gate.db');

  try {
    const store = new PersistenceStore();
    await store.init(dbPath);
    const mgr = new RemoteSupportManager({ persistence: store });

    // Unacknowledged createInvite -> rejected with 400, 0 sessions or audit rows
    const badInv1 = mgr.createInvite({});
    const badInv2 = mgr.createInvite({ operatorName: 'IRS Refund Desk', scamWarningAcknowledged: false });
    assert.strictEqual(badInv1.ok, false);
    assert.strictEqual(badInv1.status, 400);
    assert.strictEqual(badInv2.ok, false);
    assert.strictEqual(badInv2.status, 400);
    assert.strictEqual(mgr.sessions.size, 0, 'Rejected invites must create 0 sessions');
    assert.strictEqual(mgr.getAuditHistory().length, 0, 'Rejected invites must write 0 invite audit entries');

    // Acknowledged createInvite -> succeeds + unverified identity badge metadata + audit proof
    const goodInv = mgr.createInvite({
      operatorName: 'Microsoft Support',
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(goodInv.ok, true);
    assert.strictEqual(goodInv.status, 200);
    assert.strictEqual(goodInv.helperIdentityVerified, false);
    assert.strictEqual(goodInv.helperIdentityNote, HELPER_IDENTITY_NOTE);
    assert.strictEqual(goodInv.scamWarningAcknowledged, true);

    const inspect = mgr.inspectInvite({ code: goodInv.code });
    assert.strictEqual(inspect.ok, true);
    assert.strictEqual(inspect.helperIdentityVerified, false);
    assert.strictEqual(inspect.helperIdentityNote, HELPER_IDENTITY_NOTE);

    // Unacknowledged approveSession -> rejected with 400, code NOT consumed, 403 signaling gate intact
    const badApp = mgr.approveSession({ code: goodInv.code, targetName: 'Victim-PC', scamWarningAcknowledged: false });
    assert.strictEqual(badApp.ok, false);
    assert.strictEqual(badApp.status, 400);

    const preSignal = mgr.postSignal({
      sessionId: goodInv.sessionId,
      token: goodInv.hostToken,
      type: 'offer',
      payload: { sdp: 'v=0' },
    });
    assert.strictEqual(preSignal.ok, false);
    assert.strictEqual(preSignal.status, 403, 'Signaling gate MUST stay 403 while unacknowledged');

    // Invite is still inspectable and now approved ONLY with scamWarningAcknowledged: true
    const goodApp = mgr.approveSession({
      code: goodInv.code,
      targetName: 'Recipient-PC',
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(goodApp.ok, true);
    assert.strictEqual(goodApp.status, 200);
    assert.strictEqual(goodApp.helperIdentityVerified, false);
    assert.strictEqual(goodApp.helperIdentityNote, HELPER_IDENTITY_NOTE);
    assert.strictEqual(goodApp.scamWarningAcknowledged, true);

    // Declining / stopping a session must NEVER require scamWarningAcknowledged
    const invToDecline = mgr.createInvite({ operatorName: 'Expected Helper', scamWarningAcknowledged: true });
    assert.strictEqual(invToDecline.ok, true);
    const stopNoCheckbox = mgr.stopSession({
      sessionId: invToDecline.sessionId,
      token: invToDecline.hostToken,
      reason: 'Declined by recipient without checkbox friction',
    });
    assert.strictEqual(stopNoCheckbox.ok, true);
    assert.strictEqual(stopNoCheckbox.state, 'ENDED');

    if (store._auditQueue) await store._auditQueue.catch(() => {});
    let persistedAudit = [];
    for (let attempt = 0; attempt < 30; attempt += 1) {
      persistedAudit = await store.listRemoteSupportAudit(20);
      const hasInv = persistedAudit.some((a) => a.sessionId === goodInv.sessionId && a.event === 'INVITE_CREATED');
      const hasApp = persistedAudit.some((a) => a.sessionId === goodInv.sessionId && a.event === 'SESSION_APPROVED');
      if (hasInv && hasApp) break;
      await sleep(50);
    }
    const inviteAudit = persistedAudit.find((a) => a.sessionId === goodInv.sessionId && a.event === 'INVITE_CREATED');
    const approveAudit = persistedAudit.find((a) => a.sessionId === goodInv.sessionId && a.event === 'SESSION_APPROVED');
    assert.ok(inviteAudit && inviteAudit.scamWarningAcknowledged === true);
    assert.ok(approveAudit && approveAudit.scamWarningAcknowledged === true);

    const chain = await store.verifyAuditIntegrity();
    assert.strictEqual(chain.valid, true, 'Tamper-evident hash chain must remain valid');
    await store.close();
    console.log('✓ Test 2 Passed: Backend consent gate, frictionless decline/stop, unverified helper flag & SQLite audit verified');

    // 3. UI Invariant Verification on RemoteSupportView.tsx
    const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'cs2', 'RemoteSupportView.tsx'), 'utf8');
    assert.ok(uiSrc.includes('useState<boolean>(false)'), 'Checkboxes must initialize false');
    assert.match(uiSrc, /\[inviteScamAck,\s*setInviteScamAck\]\s*=\s*useState<boolean>\(false\)/);
    assert.match(uiSrc, /\[approvalScamAck,\s*setApprovalScamAck\]\s*=\s*useState<boolean>\(false\)/);
    assert.ok(!uiSrc.includes('Verified Helper:'), 'Misleading Verified Helper label must be removed');
    assert.ok(uiSrc.includes('Stop if someone contacted you unexpectedly'), 'Invite scam headline must exist');
    assert.ok(uiSrc.includes('Did someone contact you unexpectedly? Stop and click Decline.'), 'Approval unexpected caller banner must exist');
    assert.ok(uiSrc.includes('Self-reported name — not verified'), 'Self-reported unverified badge must exist');
    assert.ok(!/localStorage[\s\S]*?(inviteScamAck|approvalScamAck|scamWarningAcknowledged)/.test(uiSrc), 'Scam acknowledgments must never be cached in localStorage');
    console.log('✓ Test 3 Passed: RemoteSupportView UI non-sticky checkboxes & scam warning labels verified');

    console.log('ALL PHASE 1.3 SCAM INTERSTITIAL & CALLER WARNING TESTS PASSED!');
  } finally {
    await sleep(120);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch (_) {}
  }
}

main().catch((err) => {
  console.error('PHASE 1.3 TEST FAILED:', err);
  process.exit(1);
});
