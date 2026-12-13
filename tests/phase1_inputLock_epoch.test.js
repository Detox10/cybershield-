const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { isInputTargetingCyberShield } = require('../backend/windowSecurity');
const {
  supportInputLockSchema,
  supportInjectInputSchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('--- CyberShield Phase 1.2 InputLock, Window Protection & Monotonic Epoch Tests ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p12-test-'));
  const dbPath = path.join(tmpDir, 'upgrade-v4-to-v5.db');

  try {
    // 1. SQLite v4 -> v5 Backwards-Compatible Upgrade Test
    const v4Seed = new PersistenceStore();
    await v4Seed.init(dbPath);
    const p = v4Seed._requireClient();
    // Simulate a legacy v1.0.0 v4 database by removing migration v5 + control_epoch column if recreated,
    // or verify upgrading from explicit v4 table structure preserves existing session rows.
    await p.$executeRawUnsafe(`DROP TABLE IF EXISTS remote_support_sessions`);
    await p.$executeRawUnsafe(`DELETE FROM schema_migrations WHERE version >= 5`);
    await p.$executeRawUnsafe(`
      CREATE TABLE remote_support_sessions (
        session_id TEXT PRIMARY KEY,
        code TEXT,
        numeric_id TEXT,
        operator_name TEXT NOT NULL,
        target_name TEXT,
        state TEXT NOT NULL,
        view_only INTEGER NOT NULL DEFAULT 1,
        remote_control_allowed INTEGER NOT NULL DEFAULT 0,
        requested_scopes_json TEXT,
        granted_scopes_json TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        approved_at TEXT,
        ended_at TEXT,
        end_reason TEXT
      )
    `);
    await p.$executeRawUnsafe(
      `INSERT INTO remote_support_sessions (
        session_id, code, operator_name, state, view_only, remote_control_allowed, created_at, expires_at
      ) VALUES ('legacy-sess-1', 'SUP-AAAA-BBBB', 'LegacyHelper', 'ENDED', 1, 0, '2026-12-01T00:00:00.000Z', '2026-12-01T00:15:00.000Z')`
    );
    await v4Seed.close();

    // Re-open with PersistenceStore -> runs v5 upgrade cleanly preserving legacy-sess-1
    const store = new PersistenceStore();
    await store.init(dbPath);
    const sessionsBefore = await store.listRemoteSupportSessions(20);
    assert.strictEqual(sessionsBefore.length, 1);
    assert.strictEqual(sessionsBefore[0].sessionId, 'legacy-sess-1');
    assert.strictEqual(sessionsBefore[0].controlEpoch, 0);

    // 2. Monotonic Epoch, Grant, Revoke, Re-Grant & Stale Rejection + Persistence across reopen
    const mgr = new RemoteSupportManager({ persistence: store });
    const invite = mgr.createInvite({ operatorName: 'Helper-1', scamWarningAcknowledged: true });
    assert.strictEqual(invite.controlEpoch, 0);

    const approve = mgr.approveSession({ code: invite.code, targetName: 'Target-PC', scamWarningAcknowledged: true });
    assert.strictEqual(approve.ok, true);
    assert.strictEqual(approve.controlEpoch, 0);
    assert.strictEqual(mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 0 }).allowed, false);

    // Grant control -> epoch 1
    const grant1 = mgr.setControlConsent({
      sessionId: approve.sessionId,
      token: approve.targetToken,
      remoteControlAllowed: true,
    });
    assert.strictEqual(grant1.ok, true);
    assert.strictEqual(grant1.controlEpoch, 1);
    assert.strictEqual(
      mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 1 }).allowed,
      true
    );
    assert.strictEqual(
      mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 0 }).code,
      'STALE_CONTROL_EPOCH'
    );

    // Revoke -> epoch 2 (late epoch 1 rejected)
    const rev1 = mgr.setControlConsent({
      sessionId: approve.sessionId,
      token: approve.targetToken,
      remoteControlAllowed: false,
    });
    assert.strictEqual(rev1.ok, true);
    assert.strictEqual(rev1.controlEpoch, 2);
    const lateGate = mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 1 });
    assert.strictEqual(lateGate.allowed, false);

    // Re-grant -> epoch 3 (both epoch 1 and epoch 2 rejected; only 3 accepted)
    const grant2 = mgr.setControlConsent({
      sessionId: approve.sessionId,
      token: approve.targetToken,
      remoteControlAllowed: true,
    });
    assert.strictEqual(grant2.controlEpoch, 3);
    assert.strictEqual(mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 1 }).code, 'STALE_CONTROL_EPOCH');
    assert.strictEqual(mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 2 }).code, 'STALE_CONTROL_EPOCH');
    assert.strictEqual(mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 3 }).allowed, true);
    console.log('✓ Test 1 & 2 Passed: SQLite v4->v5 migration preserves rows & monotonic controlEpoch blocks stale events');

    // 3. Synchronous Revoke Queue Flush Test
    let executedCount = 0;
    const queuedPromises = [];
    for (let i = 0; i < 5; i += 1) {
      const pItem = mgr.inputDispatchQueue.enqueue({
        sessionId: approve.sessionId,
        controlEpoch: 3,
        preCheck: () => mgr.canInjectInput({ sessionId: approve.sessionId, targetToken: approve.targetToken, controlEpoch: 3 }),
        executeFn: async () => {
          executedCount += 1;
          await sleep(45);
          return { ok: true, seq: i };
        },
      });
      queuedPromises.push(pItem);
    }
    // Wait briefly so item #0 starts in-flight while #1-#4 sit queued
    await sleep(10);
    const revFlush = mgr.setControlConsent({
      sessionId: approve.sessionId,
      token: approve.targetToken,
      remoteControlAllowed: false,
    });
    assert.strictEqual(revFlush.ok, true);
    assert.strictEqual(revFlush.controlEpoch, 4);
    assert.strictEqual(revFlush.droppedQueuedCount, 4, 'Queued items #1-#4 must be flushed synchronously on revoke');

    const results = await Promise.all(queuedPromises);
    assert.strictEqual(executedCount, 1, 'Only item #0 already started could run; items #1-#4 must never execute');
    assert.strictEqual(results[0].dropped, true);
    assert.strictEqual(results[1].reason, 'EPOCH_REVOKED');
    assert.strictEqual(results[4].reason, 'EPOCH_REVOKED');
    console.log('✓ Test 3 Passed: Synchronous revoke flush drained all 4 queued events immediately');

    // Verify control_epoch survived DB close & reopen
    await sleep(50); // allow queued async _persistSession to finish
    await store.close();
    const reopened = new PersistenceStore();
    await reopened.init(dbPath);
    const loadedSessions = await reopened.listRemoteSupportSessions(20);
    const match = loadedSessions.find((s) => s.sessionId === approve.sessionId);
    assert.ok(match);
    assert.strictEqual(match.controlEpoch, 4, 'Persisted control_epoch must survive SQLite close & reopen');

    // 4. Reference-Counted Overlapping inputLock Test
    const mgr2 = new RemoteSupportManager({ persistence: reopened });
    const inv2 = mgr2.createInvite({ operatorName: 'Helper-2', scamWarningAcknowledged: true });
    const app2 = mgr2.approveSession({ code: inv2.code, targetName: 'Target-2', scamWarningAcknowledged: true });
    const g2 = mgr2.setControlConsent({ sessionId: app2.sessionId, token: app2.targetToken, remoteControlAllowed: true });
    assert.strictEqual(g2.controlEpoch, 1);

    mgr2.setInputLock({ lockId: 'consent-dialog', locked: true, reason: 'Firewall UAC confirmation' });
    mgr2.setInputLock({ lockId: 'file-offer', locked: true, reason: 'Incoming file offer' });
    assert.strictEqual(mgr2.isInputLocked().count, 2);

    const blockedBoth = mgr2.canInjectInput({ sessionId: app2.sessionId, targetToken: app2.targetToken, controlEpoch: 1 });
    assert.strictEqual(blockedBoth.allowed, false);
    assert.strictEqual(blockedBoth.code, 'INPUT_LOCKED_FOR_CONSENT_DIALOG');

    // Release 1st lock -> still locked by 2nd lock!
    mgr2.setInputLock({ lockId: 'consent-dialog', locked: false });
    assert.strictEqual(mgr2.isInputLocked().count, 1);
    const blockedStill = mgr2.canInjectInput({ sessionId: app2.sessionId, targetToken: app2.targetToken, controlEpoch: 1 });
    assert.strictEqual(blockedStill.allowed, false);
    assert.strictEqual(blockedStill.code, 'INPUT_LOCKED_FOR_CONSENT_DIALOG');

    // Release 2nd lock -> allowed again
    mgr2.setInputLock({ lockId: 'file-offer', locked: false });
    assert.strictEqual(mgr2.isInputLocked().locked, false);
    assert.strictEqual(
      mgr2.canInjectInput({ sessionId: app2.sessionId, targetToken: app2.targetToken, controlEpoch: 1 }).allowed,
      true
    );
    console.log('✓ Test 4 Passed: Overlapping reference-counted inputLocks block & release cleanly');

    // 5. CyberShield Window Target Self-Protection Test
    const mockWindowsFocused = [
      { bounds: { x: 100, y: 100, width: 800, height: 600 }, focused: true },
    ];
    const mockWindowsUnfocused = [
      { bounds: { x: 100, y: 100, width: 800, height: 600 }, focused: false },
    ];

    // Inside window bounds & within 4px border margin -> BLOCKED
    assert.strictEqual(
      isInputTargetingCyberShield({ kind: 'click', screenX: 250, screenY: 250, windowStates: mockWindowsUnfocused, marginPx: 4 }).reason,
      'TARGET_IS_CYBERSHIELD_WINDOW'
    );
    assert.strictEqual(
      isInputTargetingCyberShield({ kind: 'move', screenX: 97, screenY: 150, windowStates: mockWindowsUnfocused, marginPx: 4 }).reason,
      'TARGET_IS_CYBERSHIELD_WINDOW'
    );
    // Outside window bounds -> ALLOWED
    assert.strictEqual(
      isInputTargetingCyberShield({ kind: 'click', screenX: 1200, screenY: 800, windowStates: mockWindowsUnfocused, marginPx: 4 }).blocked,
      false
    );
    // Keyboard focused vs unfocused
    assert.strictEqual(
      isInputTargetingCyberShield({ kind: 'key', windowStates: mockWindowsFocused }).reason,
      'TARGET_IS_CYBERSHIELD_WINDOW'
    );
    assert.strictEqual(
      isInputTargetingCyberShield({ kind: 'key', windowStates: mockWindowsUnfocused }).blocked,
      false
    );
    console.log('✓ Test 5 Passed: CyberShield window bounds (+4px margin) & focused keyboard blocking verified');

    // 6. Zod IPC Schema Validation Test
    assert.strictEqual(validateIpcPayload(supportInjectInputSchema, { sessionId: 's1', kind: 'click', controlEpoch: 0 }).ok, true);
    assert.strictEqual(validateIpcPayload(supportInjectInputSchema, { sessionId: 's1', kind: 'click' }).ok, false);
    assert.strictEqual(validateIpcPayload(supportInjectInputSchema, { sessionId: 's1', kind: 'click', controlEpoch: -1 }).ok, false);
    assert.strictEqual(validateIpcPayload(supportInjectInputSchema, { sessionId: 's1', kind: 'click', controlEpoch: 1.5 }).ok, false);
    assert.strictEqual(validateIpcPayload(supportInputLockSchema, { lockId: 'l1', locked: true, reason: 'Consent' }).ok, true);
    assert.strictEqual(validateIpcPayload(supportInputLockSchema, { lockId: '', locked: true }).ok, false);
    console.log('✓ Test 6 Passed: Zod IPC schemas enforce integer nonnegative controlEpoch & valid lock payloads');

    const chain = await reopened.verifyAuditIntegrity();
    assert.strictEqual(chain.valid, true, 'Tamper-evident remote_support_audit chain must verify cleanly');
    await reopened.close();
    console.log('ALL PHASE 1.2 INPUT-LOCK, WINDOW-TARGET & EPOCH TESTS PASSED!');
  } finally {
    await sleep(120);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch (_) {}
  }
}

main().catch((err) => {
  console.error('PHASE 1.2 TEST FAILED:', err);
  process.exit(1);
});
