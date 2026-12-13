const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore, canonicalJson, computeChainHash } = require('../backend/persistenceStore');
const { ANCHOR_ENC_FILENAME, ANCHOR_FALLBACK_FILENAME } = require('../backend/auditAnchorStore');

function createMockSafeStorage() {
  const key = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, ct]);
    },
    decryptString: (cipherBuf) => {
      const buf = Buffer.isBuffer(cipherBuf) ? cipherBuf : Buffer.from(cipherBuf);
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const ct = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    },
  };
}

function createUnavailableSafeStorage() {
  return {
    isEncryptionAvailable: () => false,
  };
}

async function runTests() {
  console.log('--- Phase 1.10: Audit Anchor Sidecar & Tail-Truncation Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-phase110-'));
  const mockSafeStorage = createMockSafeStorage();
  const storesToClose = [];

  try {
    // Test 1: Encrypted sidecar creation & MATCHES_ANCHOR
    const dir1 = path.join(tmpRoot, 't1');
    const db1 = path.join(dir1, 'audit.db');
    const s1 = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s1);
    await s1.init(db1);

    const polRow1 = await s1.appendPolicyAudit({
      itemId: 'firewall-rule',
      status: 'ACKNOWLEDGED',
      actionLabel: 'Blocked test IP',
      details: { ip: '198.51.100.1' },
    });
    const supRow1 = await s1.appendRemoteSupportAudit({
      event: 'INVITE_CREATED',
      sessionId: 'sess-1',
      operatorName: 'Helper',
      state: 'AWAITING_APPROVAL',
    });

    const encPath1 = path.join(dir1, ANCHOR_ENC_FILENAME);
    const jsonPath1 = path.join(dir1, ANCHOR_FALLBACK_FILENAME);
    assert.strictEqual(fs.existsSync(encPath1), true, 'Expected audit_anchor.enc beside DB');
    assert.strictEqual(fs.existsSync(jsonPath1), false, 'Must not write plaintext audit_anchor.json when safeStorage is ready');

    const rawEncDisk = fs.readFileSync(encPath1, 'utf8');
    assert.strictEqual(rawEncDisk.includes(polRow1.rowHash), false, 'Plaintext policy rowHash must not appear in audit_anchor.enc');
    assert.strictEqual(rawEncDisk.includes(supRow1.rowHash), false, 'Plaintext support rowHash must not appear in audit_anchor.enc');

    const check1 = await s1.verifyAuditIntegrity();
    assert.strictEqual(check1.ok, true);
    assert.strictEqual(check1.valid, true);
    assert.strictEqual(check1.anchorStatus, 'MATCHES_ANCHOR');
    assert.strictEqual(check1.anchorProtection.storageMode, 'safeStorage');
    assert.strictEqual(check1.policyAudit.chainOk, true);
    assert.strictEqual(check1.policyAudit.anchorOk, true);
    assert.strictEqual(check1.policyAudit.anchorStatus, 'MATCHES_ANCHOR');
    assert.strictEqual(check1.remoteSupportAudit.chainOk, true);
    assert.strictEqual(check1.remoteSupportAudit.anchorOk, true);
    assert.strictEqual(check1.remoteSupportAudit.anchorStatus, 'MATCHES_ANCHOR');
    console.log('✓ Test 1 Passed: Encrypted audit_anchor.enc shields hashes and verifies MATCHES_ANCHOR');

    // Test 2: Tail truncation detection (even when valid prefix remains intact)
    const dir2 = path.join(tmpRoot, 't2');
    const db2 = path.join(dir2, 'audit.db');
    const s2 = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s2);
    await s2.init(db2);

    for (let i = 1; i <= 5; i += 1) {
      await s2.appendPolicyAudit({
        itemId: `item-${i}`,
        status: 'ACKNOWLEDGED',
        actionLabel: `Action ${i}`,
      });
    }
    assert.strictEqual((await s2.verifyAuditIntegrity()).ok, true);

    await s2.prisma.$executeRawUnsafe(`DELETE FROM policy_audit WHERE seq >= 4`);
    const check2 = await s2.verifyAuditIntegrity();
    assert.strictEqual(check2.ok, false);
    assert.strictEqual(check2.valid, false);
    assert.strictEqual(check2.policyAudit.chainOk, true, 'Prefix SQLite chain still validates cleanly');
    assert.strictEqual(check2.policyAudit.anchorOk, false);
    assert.strictEqual(check2.policyAudit.anchorStatus, 'TAIL_TRUNCATED_SINCE_ANCHOR');
    assert.ok(check2.policyAudit.anchorMessage.includes('Tail missing since anchor'));
    console.log('✓ Test 2 Passed: Tail deletion detected as TAIL_TRUNCATED_SINCE_ANCHOR despite valid prefix');

    // Test 3: Full wipe & forged equal/longer valid chain rewrite detection
    const dir3 = path.join(tmpRoot, 't3');
    const db3 = path.join(dir3, 'audit.db');
    const s3 = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s3);
    await s3.init(db3);

    for (let i = 1; i <= 3; i += 1) {
      await s3.appendRemoteSupportAudit({
        event: 'SESSION_EVENT',
        sessionId: `orig-${i}`,
        operatorName: 'OrigOp',
        state: 'ACTIVE',
      });
    }
    await s3.prisma.$executeRawUnsafe(`DELETE FROM remote_support_audit`);
    const wipeCheck = await s3.verifyAuditIntegrity();
    assert.strictEqual(wipeCheck.ok, false);
    assert.strictEqual(wipeCheck.remoteSupportAudit.anchorStatus, 'TAIL_TRUNCATED_SINCE_ANCHOR');

    // Insert 4 freshly forged valid hash-chained rows from GENESIS
    let forgedPrev = 'GENESIS';
    for (let i = 1; i <= 4; i += 1) {
      const payload = {
        id: `forged-${i}`,
        event: 'FORGED_CLEAN',
        sessionId: `forged-sess-${i}`,
        operatorName: 'Attacker',
        targetName: null,
        state: 'ENDED',
        viewOnly: true,
        remoteControlAllowed: false,
        reason: null,
        timestamp: new Date(1700000000000 + i * 1000).toISOString(),
      };
      const payloadJson = canonicalJson(payload);
      const rowHash = computeChainHash(forgedPrev, payload);
      await s3.prisma.$executeRawUnsafe(
        `INSERT INTO remote_support_audit (
          id, event, session_id, operator_name, target_name, state,
          view_only, remote_control_allowed, reason, timestamp,
          payload_json, prev_hash, row_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        payload.id, payload.event, payload.sessionId, payload.operatorName, payload.targetName,
        payload.state, 1, 0, payload.reason, payload.timestamp, payloadJson, forgedPrev, rowHash
      );
      forgedPrev = rowHash;
    }

    const forgedCheck = await s3.verifyAuditIntegrity();
    assert.strictEqual(forgedCheck.ok, false);
    assert.strictEqual(forgedCheck.remoteSupportAudit.chainOk, true, 'Forged internal chain is self-consistent');
    assert.strictEqual(forgedCheck.remoteSupportAudit.anchorOk, false);
    assert.strictEqual(forgedCheck.remoteSupportAudit.anchorStatus, 'ANCHOR_MISMATCH_REWRITTEN');
    console.log('✓ Test 3 Passed: Full wipe -> TAIL_TRUNCATED_SINCE_ANCHOR; forged longer chain -> ANCHOR_MISMATCH_REWRITTEN');

    // Test 4: Deleted anchor sidecar + unavailable safeStorage refusal
    const dir4 = path.join(tmpRoot, 't4');
    const db4 = path.join(dir4, 'audit.db');
    const s4 = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s4);
    await s4.init(db4);
    await s4.appendPolicyAudit({ itemId: 'p1', status: 'ACKNOWLEDGED', actionLabel: 'Initial entry' });

    const encPath4 = path.join(dir4, ANCHOR_ENC_FILENAME);
    fs.unlinkSync(encPath4);
    const missingCheck = await s4.verifyAuditIntegrity();
    assert.strictEqual(missingCheck.ok, false);
    assert.strictEqual(missingCheck.anchorStatus, 'ANCHOR_FILE_MISSING');

    // Subsequent routine write must NOT recreate a deleted anchor
    await s4.appendPolicyAudit({ itemId: 'p2', status: 'ACKNOWLEDGED', actionLabel: 'Follow-up write' });
    assert.strictEqual(fs.existsSync(encPath4), false, 'Must not silently recreate deleted anchor sidecar');
    const stillMissing = await s4.verifyAuditIntegrity();
    assert.strictEqual(stillMissing.ok, false);
    assert.strictEqual(stillMissing.anchorStatus, 'ANCHOR_FILE_MISSING');

    // Verify existing audit_anchor.enc refuses silent downgrade when safeStorage becomes unavailable
    await s1.close();
    const s1NoKeychain = new PersistenceStore({ safeStorage: createUnavailableSafeStorage() });
    storesToClose.push(s1NoKeychain);
    await s1NoKeychain.init(db1);
    const lockedCheck = await s1NoKeychain.verifyAuditIntegrity();
    assert.strictEqual(lockedCheck.ok, false);
    assert.strictEqual(lockedCheck.anchorStatus, 'ANCHOR_UNREADABLE');
    assert.strictEqual(lockedCheck.anchorProtection.storageMode, 'safeStorage-unavailable');
    assert.strictEqual(fs.existsSync(encPath1), true, 'Encrypted anchor must not be overwritten when keychain unavailable');
    console.log('✓ Test 4 Passed: Deleted anchor flagged ANCHOR_FILE_MISSING and unavailable keychain refuses overwrite');

    // Test 5: v1.0.0 Upgrade Bootstrap (intact vs tampered)
    const dir5 = path.join(tmpRoot, 't5');
    const db5 = path.join(dir5, 'audit.db');
    const s5Old = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s5Old);
    await s5Old.init(db5);
    await s5Old.appendPolicyAudit({ itemId: 'v1-item', status: 'ACKNOWLEDGED', actionLabel: 'Legacy v1 entry' });
    await s5Old.prisma.$executeRawUnsafe(`DELETE FROM settings WHERE key = 'audit_anchor_initialized'`);
    await s5Old.close();
    fs.unlinkSync(path.join(dir5, ANCHOR_ENC_FILENAME));

    const s5Upgraded = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s5Upgraded);
    await s5Upgraded.init(db5);
    assert.strictEqual(fs.existsSync(path.join(dir5, ANCHOR_ENC_FILENAME)), true, 'Bootstrap should create encrypted anchor on intact v1 DB');
    assert.strictEqual(await s5Upgraded.getSetting('audit_anchor_initialized'), '1');
    const upgCheck = await s5Upgraded.verifyAuditIntegrity();
    assert.strictEqual(upgCheck.ok, true);
    assert.strictEqual(upgCheck.anchorStatus, 'MATCHES_ANCHOR');

    // Corrupt v1 upgrade refusal
    await s5Upgraded.prisma.$executeRawUnsafe(`UPDATE policy_audit SET status = 'CORRUPTED' WHERE seq = 1`);
    await s5Upgraded.prisma.$executeRawUnsafe(`DELETE FROM settings WHERE key = 'audit_anchor_initialized'`);
    await s5Upgraded.close();
    fs.unlinkSync(path.join(dir5, ANCHOR_ENC_FILENAME));

    const s5Broken = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s5Broken);
    await s5Broken.init(db5);
    assert.strictEqual(fs.existsSync(path.join(dir5, ANCHOR_ENC_FILENAME)), false, 'Must refuse bootstrapping anchor over tampered chain');
    assert.strictEqual((await s5Broken.verifyAuditIntegrity()).ok, false);
    console.log('✓ Test 5 Passed: v1.0.0 upgrade bootstraps intact DBs and refuses broken chains');

    // Test 6: Backup Round-Trip across DBs & User Wipe Reset
    await s5Upgraded.close().catch(() => {});
    const dir6a = path.join(tmpRoot, 't6a');
    const db6a = path.join(dir6a, 'src.db');
    const dir6b = path.join(tmpRoot, 't6b');
    const db6b = path.join(dir6b, 'dst.db');

    const s6Src = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s6Src);
    await s6Src.init(db6a);
    await s6Src.appendPolicyAudit({ itemId: 'rule-1', status: 'ACKNOWLEDGED', actionLabel: 'Rule backed up' });
    await s6Src.appendRemoteSupportAudit({ event: 'APPROVED', sessionId: 's-bak', operatorName: 'Bob', state: 'ACTIVE' });
    const backup = await s6Src.exportEncryptedBackup('AnchorBackupPass!2026');
    assert.strictEqual(backup.ok, true);
    assert.ok(backup.envelope.auditAnchorSummary);
    assert.strictEqual(backup.envelope.auditAnchorSummary.policyAuditCount, 1);

    const s6Dst = new PersistenceStore({ safeStorage: mockSafeStorage });
    storesToClose.push(s6Dst);
    await s6Dst.init(db6b);
    const restoreRes = await s6Dst.restoreEncryptedBackup(backup.content, 'AnchorBackupPass!2026');
    assert.strictEqual(restoreRes.ok, true, `Restore failed: ${restoreRes.error}`);

    const restoredVerify = await s6Dst.verifyAuditIntegrity();
    assert.strictEqual(restoredVerify.ok, true);
    assert.strictEqual(restoredVerify.anchorStatus, 'MATCHES_ANCHOR');
    assert.strictEqual(restoredVerify.policyAudit.count, 2); // 1 backed up + 1 restore audit entry
    assert.strictEqual(restoredVerify.remoteSupportAudit.count, 1);

    // User Wipe Reset
    const wipeRes = await s6Dst.deleteAllUserData();
    assert.strictEqual(wipeRes.ok, true);
    const postWipeVerify = await s6Dst.verifyAuditIntegrity();
    assert.strictEqual(postWipeVerify.ok, true);
    assert.strictEqual(postWipeVerify.anchorStatus, 'MATCHES_ANCHOR');
    assert.strictEqual(postWipeVerify.policyAudit.count, 1); // fresh genesis wipe audit row
    assert.strictEqual(postWipeVerify.remoteSupportAudit.count, 0);
    console.log('✓ Test 6 Passed: Encrypted .csbackup round-trip & deleteAllUserData() reconcile anchors cleanly');

    console.log('ALL PHASE 1.10 AUDIT ANCHOR TESTS PASSED!');
  } finally {
    for (const s of storesToClose) {
      await s.close().catch(() => {});
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Phase 1.10 test failure:', err);
  process.exit(1);
});
