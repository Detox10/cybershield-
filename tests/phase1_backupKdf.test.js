const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  PersistenceStore,
  BACKUP_KDF_V2,
  BACKUP_KDF_V1_LEGACY,
  BACKUP_SCRYPT_MAXMEM,
  validateScryptKdfParams,
} = require('../backend/persistenceStore');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('--- CyberShield Phase 1.5 .csbackup v2 scrypt KDF & Legacy v1 Restore Tests ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p15-test-'));
  const srcDbPath = path.join(tmpDir, 'src.db');
  const dstDbPath = path.join(tmpDir, 'dst.db');
  const backupFilePath = path.join(tmpDir, 'test-export.csbackup');

  try {
    // 1. v2 Export & Header Verification
    const srcStore = new PersistenceStore();
    await srcStore.init(srcDbPath);
    await srcStore.setDeviceTag({ deviceId: 'dev-v2-tag', tag: 'Sensitive-Production-Asset-Alpha' });
    await srcStore.setSetting('retentionDays', 42);
    await srcStore.upsertIncident({
      id: 'inc-v2-1',
      title: 'TopSecretLateralMovement',
      severity: 'HIGH',
      status: 'INVESTIGATING',
    });

    const pass = 'Strong-Phase15-Passphrase!';
    const exp = await srcStore.exportEncryptedBackup(pass);
    assert.strictEqual(exp.ok, true);
    assert.strictEqual(exp.formatVersion, 2);
    fs.writeFileSync(backupFilePath, exp.content, 'utf8');

    const diskRaw = fs.readFileSync(backupFilePath, 'utf8');
    const parsedDisk = JSON.parse(diskRaw);
    assert.strictEqual(parsedDisk.format, 'cybershield-backup');
    assert.strictEqual(parsedDisk.formatVersion, 2);
    assert.strictEqual(parsedDisk.cipher, 'aes-256-gcm');
    assert.strictEqual(parsedDisk.kdf.algorithm, BACKUP_KDF_V2.algorithm);
    assert.strictEqual(parsedDisk.kdf.N, 131072);
    assert.strictEqual(parsedDisk.kdf.r, 8);
    assert.strictEqual(parsedDisk.kdf.p, 1);
    assert.strictEqual(parsedDisk.kdf.keyLen, 32);
    assert.strictEqual(diskRaw.includes('Sensitive-Production-Asset-Alpha'), false, 'Ciphertext must hide device tag');
    assert.strictEqual(diskRaw.includes('TopSecretLateralMovement'), false, 'Ciphertext must hide incident title');
    assert.strictEqual(diskRaw.includes(pass), false, 'Passphrase must never appear in backup file');
    await srcStore.close();
    console.log('✓ Test 1 Passed: v2 .csbackup writes authenticated scrypt (N=131072, r=8, p=1) header & encrypts payload');

    // 2. v2 Round-Trip, Wrong Passphrase & AAD Header Tamper Test
    const dstStore = new PersistenceStore();
    await dstStore.init(dstDbPath);
    await dstStore.setDeviceTag({ deviceId: 'keep-me', tag: 'Existing-Before-Restore' });

    // Wrong passphrase preserves destination DB intact
    const wrongRes = await dstStore.restoreEncryptedBackup(diskRaw, 'WrongPassphrase!123');
    assert.strictEqual(wrongRes.ok, false);
    assert.strictEqual((await dstStore.getDeviceTagsMap())['keep-me'], 'Existing-Before-Restore');

    // AAD Header Tamper #1: change exportedAt
    const tamperedExportedAt = { ...parsedDisk, exportedAt: '2099-01-01T00:00:00.000Z' };
    const tamperRes1 = await dstStore.restoreEncryptedBackup(tamperedExportedAt, pass);
    assert.strictEqual(tamperRes1.ok, false, 'Mutated exportedAt in AAD header MUST fail auth tag check');
    assert.strictEqual((await dstStore.getDeviceTagsMap())['keep-me'], 'Existing-Before-Restore');

    // AAD Header Tamper #2: change kdf.p
    const tamperedKdfP = { ...parsedDisk, kdf: { ...parsedDisk.kdf, p: 2 } };
    const tamperRes2 = await dstStore.restoreEncryptedBackup(tamperedKdfP, pass);
    assert.strictEqual(tamperRes2.ok, false, 'Mutated kdf.p in AAD header MUST fail decryption/AAD');

    // Valid restore
    const restoreV2 = await dstStore.restoreEncryptedBackup(diskRaw, pass);
    assert.strictEqual(restoreV2.ok, true);
    assert.strictEqual(restoreV2.formatVersion, 2);
    assert.strictEqual(restoreV2.kdf.N, 131072);
    assert.strictEqual((await dstStore.getDeviceTagsMap())['dev-v2-tag'], 'Sensitive-Production-Asset-Alpha');
    assert.strictEqual(await dstStore.getSetting('retentionDays'), 42);
    assert.strictEqual((await dstStore.verifyAuditIntegrity()).valid, true);
    const pragmaAfter = await dstStore.getSqlitePragmaStatus();
    assert.strictEqual(pragmaAfter.journalMode, 'wal');
    assert.strictEqual(pragmaAfter.busyTimeout, 5000);
    console.log('✓ Test 2 Passed: v2 restore, wrong-passphrase safety, AAD header tamper rejection & WAL preservation verified');

    // 3. Legacy v1.0.0 (N=16384, r=8, p=1, no AAD) Backwards-Compatibility Restore Test
    const v1Snapshot = {
      schemaVersion: 1,
      exportedAt: '2026-12-12T00:00:00.000Z',
      tables: {
        device_tags: [{ device_id: 'legacy-dev-1', tag: 'Legacy-v1-Host', updated_at: '2026-12-12T00:00:00.000Z' }],
        settings: [{ key: 'legacyBackupMarker', value_json: JSON.stringify('restored-from-v1'), updated_at: '2026-12-12T00:00:00.000Z' }],
      },
    };
    const v1Salt = crypto.randomBytes(16);
    const v1Iv = crypto.randomBytes(12);
    const v1Key = crypto.scryptSync(pass, v1Salt, BACKUP_KDF_V1_LEGACY.keyLen, {
      N: BACKUP_KDF_V1_LEGACY.N,
      r: BACKUP_KDF_V1_LEGACY.r,
      p: BACKUP_KDF_V1_LEGACY.p,
      maxmem: BACKUP_SCRYPT_MAXMEM,
    });
    const v1Cipher = crypto.createCipheriv('aes-256-gcm', v1Key, v1Iv);
    const v1Ct = Buffer.concat([v1Cipher.update(Buffer.from(JSON.stringify(v1Snapshot), 'utf8')), v1Cipher.final()]);
    const v1Tag = v1Cipher.getAuthTag();
    const v1Envelope = {
      format: 'cybershield-backup',
      version: 1,
      kdf: 'scrypt',
      cipher: 'aes-256-gcm',
      saltHex: v1Salt.toString('hex'),
      ivHex: v1Iv.toString('hex'),
      tagHex: v1Tag.toString('hex'),
      ciphertextBase64: v1Ct.toString('base64'),
      createdAt: '2026-12-12T00:00:00.000Z',
    };

    const restoreV1 = await dstStore.restoreEncryptedBackup(JSON.stringify(v1Envelope), pass);
    assert.strictEqual(restoreV1.ok, true, `Legacy v1 restore must succeed: ${restoreV1.error}`);
    assert.strictEqual(restoreV1.formatVersion, 1);
    assert.strictEqual(restoreV1.kdf.N, 16384);
    assert.strictEqual((await dstStore.getDeviceTagsMap())['legacy-dev-1'], 'Legacy-v1-Host');
    assert.strictEqual(await dstStore.getSetting('legacyBackupMarker'), 'restored-from-v1');
    console.log('✓ Test 3 Passed: Legacy v1.0.0 (scrypt N=16384) .csbackup restores seamlessly');

    // 4. KDF Parameter Bounds DoS Protection Test
    assert.strictEqual(validateScryptKdfParams({ algorithm: 'scrypt', N: 131072, r: 8, p: 1, keyLen: 32 }).ok, true);
    assert.strictEqual(validateScryptKdfParams({ algorithm: 'scrypt', N: 16777216, r: 8, p: 1, keyLen: 32 }).ok, false);
    assert.strictEqual(validateScryptKdfParams({ algorithm: 'scrypt', N: 20000, r: 8, p: 1, keyLen: 32 }).ok, false);
    assert.strictEqual(validateScryptKdfParams({ algorithm: 'pbkdf2', N: 131072, r: 8, p: 1, keyLen: 32 }).ok, false);
    assert.strictEqual(validateScryptKdfParams({ algorithm: 'scrypt', N: 131072, r: 64, p: 1, keyLen: 32 }).ok, false);

    const maliciousHugeN = {
      ...parsedDisk,
      kdf: { algorithm: 'scrypt', N: 16777216, r: 8, p: 1, keyLen: 32 },
    };
    const tStart = Date.now();
    const dosRes = await dstStore.restoreEncryptedBackup(maliciousHugeN, pass);
    const elapsed = Date.now() - tStart;
    assert.strictEqual(dosRes.ok, false);
    assert.ok(/memory bounds|power of 2|exceed/i.test(dosRes.error));
    assert.ok(elapsed < 1000, `DoS KDF rejection must fail fast before scryptSync (took ${elapsed}ms)`);

    const wrongAlgoRes = await dstStore.restoreEncryptedBackup(
      { ...parsedDisk, kdf: { algorithm: 'pbkdf2', N: 131072, r: 8, p: 1, keyLen: 32 } },
      pass
    );
    assert.strictEqual(wrongAlgoRes.ok, false);

    const badPowerRes = await dstStore.restoreEncryptedBackup(
      { ...parsedDisk, kdf: { algorithm: 'scrypt', N: 20000, r: 8, p: 1, keyLen: 32 } },
      pass
    );
    assert.strictEqual(badPowerRes.ok, false);

    const hugeRRes = await dstStore.restoreEncryptedBackup(
      { ...parsedDisk, kdf: { algorithm: 'scrypt', N: 131072, r: 64, p: 1, keyLen: 32 } },
      pass
    );
    assert.strictEqual(hugeRRes.ok, false);
    console.log('✓ Test 4 Passed: Forged KDF parameters (huge N, huge r, non-pow2 N, wrong algorithm) rejected before scryptSync');

    await dstStore.close();

    // 5. Documentation Consistency Test (zero stale PBKDF2 claims for .csbackup)
    const docPaths = [
      'README.md',
      'CHANGELOG.md',
      'docs/ARCHITECTURE.md',
      'docs/THREAT_MODEL.md',
      'docs/CYBERSHIELD_MASTER_BRIEF.md',
      'docs/USER_GUIDE.md',
    ];
    for (const rel of docPaths) {
      const text = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      assert.strictEqual(/pbkdf2/i.test(text), false, `${rel} must not contain stale PBKDF2 claim for .csbackup`);
      assert.ok(/scrypt/i.test(text) && /131072/.test(text), `${rel} must accurately document v2 scrypt N=131072`);
    }
    console.log('✓ Test 5 Passed: Documentation consistency verified across docs/ and README.md (zero PBKDF2 claims)');

    console.log('ALL PHASE 1.5 .CSBACKUP KDF & DOC CONSISTENCY TESTS PASSED!');
  } finally {
    await sleep(120);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch (_) {}
  }
}

main().catch((err) => {
  console.error('PHASE 1.5 TEST FAILED:', err);
  process.exit(1);
});
