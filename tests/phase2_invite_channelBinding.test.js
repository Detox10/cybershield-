const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { parseDeepLinkUrl, redactDeepLinkForAudit } = require('../backend/deepLink');
const {
  generateInviteSecret,
  encodeInviteToken,
  decodeInviteToken,
  buildInviteLink,
  parseHelperInviteInput,
  redactInviteForAudit,
  normalizeSha256Fingerprint,
} = require('../backend/inviteToken');
const {
  createEphemeralIdentity,
  extractSdpDtlsFingerprints,
  buildChannelBindingTranscript,
  deriveSixDigitSas,
  createHelloMessage,
  createHelloAuthMessage,
  verifyPeerHelloAuth,
} = require('../backend/supportChannelBinding');
const { PersistenceStore } = require('../backend/persistenceStore');
const { inviteInputSchema, sasConfirmationSchema, validateIpcPayload } = require('../backend/ipcValidation');

function makeSampleSdp(roleLabel, fingerprintColonHex) {
  return [
    'v=0',
    `o=- 123456 2 IN IP4 127.0.0.1`,
    `s=${roleLabel}`,
    't=0 0',
    `a=fingerprint:sha-256 ${fingerprintColonHex}`,
    'a=setup:actpass',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  ].join('\r\n');
}

function randomColonFp() {
  const hex = crypto.randomBytes(32).toString('hex').toUpperCase();
  return hex.match(/.{2}/g).join(':');
}

function createMockSafeStorage() {
  const key = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ct]);
    },
    decryptString: (cipherBuf) => {
      const buf = Buffer.isBuffer(cipherBuf) ? cipherBuf : Buffer.from(cipherBuf);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
      decipher.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

async function runTests() {
  console.log('--- Phase 2.2: Base32 Invite Tokens, Channel Binding & SQLite v6 Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-phase22-'));
  const stores = [];

  try {
    // 1. Base32 Invite Token Round-Trip, Deep-Link Compat & Validation
    const nowSec = Math.floor(Date.now() / 1000);
    const secretK = generateInviteSecret();
    const rawCertFp = randomColonFp();
    const fullPayload = {
      v: 1,
      room: 'ABCD2345EFGH',
      k: secretK,
      relay: 'wss://relay.example.com/v1',
      lan: [{ ip: '192.168.1.44', port: 18495 }],
      certFp: rawCertFp,
      exp: nowSec + 600,
    };

    const link = buildInviteLink(fullPayload, { nowSec });
    assert.ok(link.startsWith('cybershield://join#'), 'Link must use # fragment');
    assert.strictEqual(link.includes('?'), false, 'Link must never put fields in query string');
    assert.ok(link.length < 1024, `Expected compact link under 1024 chars, got ${link.length}`);

    // Verify backend/deepLink.js accepts the Base32 invite link and never leaks k in redaction
    const dlParsed = parseDeepLinkUrl(link);
    assert.strictEqual(dlParsed.ok, true);
    assert.strictEqual(dlParsed.action, 'join');
    assert.strictEqual(dlParsed.hasFragmentSecret, true);
    const dlRedacted = redactDeepLinkForAudit(link, dlParsed);
    assert.strictEqual(dlRedacted.includes(secretK), false);

    const parsedLink = parseHelperInviteInput(link, { nowSec });
    assert.strictEqual(parsedLink.ok, true);
    assert.strictEqual(parsedLink.mode, 'link');
    assert.strictEqual(parsedLink.hasSecretK, true);
    assert.strictEqual(parsedLink.payload.room, 'ABCD2345EFGH');
    assert.strictEqual(parsedLink.payload.k, secretK);
    assert.strictEqual(parsedLink.payload.certFp, normalizeSha256Fingerprint(rawCertFp));

    const auditSafe = redactInviteForAudit(parsedLink.payload);
    assert.strictEqual(JSON.stringify(auditSafe).includes(secretK), false, 'redactInviteForAudit must never leak secret k');

    // Dictation codes & legacy SUP codes
    for (const dictInput of ['123 456 789', '123-456-789', '123456789']) {
      const d = parseHelperInviteInput(dictInput);
      assert.strictEqual(d.ok, true);
      assert.strictEqual(d.mode, 'dictation');
      assert.strictEqual(d.room, '123456789');
      assert.strictEqual(d.hasSecretK, false);
    }
    const leg = parseHelperInviteInput('SUP-ABCD-1234');
    assert.strictEqual(leg.ok, true);
    assert.strictEqual(leg.mode, 'legacy-lan');

    // Rejection cases
    const expiredRes = parseHelperInviteInput(link, { nowSec: nowSec + 700 });
    assert.strictEqual(expiredRes.ok, false);
    assert.strictEqual(expiredRes.code, 'TOKEN_EXPIRED');

    assert.strictEqual(
      parseHelperInviteInput(`cybershield://join?k=${secretK}#123456789`).code,
      'QUERY_SECRET_DISALLOWED'
    );
    assert.strictEqual(decodeInviteToken('INVALID!CHAR*').ok, false);

    assert.throws(() =>
      encodeInviteToken({ v: 1, room: '123456789', relay: 'http://insecure.example.com', exp: nowSec + 300 }, { nowSec })
    );
    assert.throws(() =>
      encodeInviteToken({ v: 1, room: '123456789', lan: [{ ip: '192.168.1.5', port: 18495 }], exp: nowSec + 300 }, { nowSec })
    );
    assert.throws(() =>
      encodeInviteToken({ v: 1, room: '123456789', lan: [{ ip: '8.8.8.8', port: 18495 }], certFp: rawCertFp, exp: nowSec + 300 }, { nowSec })
    );
    assert.throws(() =>
      encodeInviteToken({ v: 1, room: '123456789', lan: [{ ip: '0.0.0.0', port: 18495 }], certFp: rawCertFp, exp: nowSec + 300 }, { nowSec })
    );
    assert.throws(() =>
      encodeInviteToken({ v: 1, room: '123456789', k: 'too-short', exp: nowSec + 300 }, { nowSec })
    );

    // Local insecure ws://127.0.0.1 only when allowInsecureLocalRelay: true
    assert.throws(() =>
      encodeInviteToken({ v: 1, room: '123456789', relay: 'ws://127.0.0.1:8787', exp: nowSec + 300 }, { nowSec })
    );
    const localTok = encodeInviteToken(
      { v: 1, room: '123456789', relay: 'ws://127.0.0.1:8787', exp: nowSec + 300 },
      { nowSec, allowInsecureLocalRelay: true }
    );
    assert.strictEqual(decodeInviteToken(localTok, { nowSec, allowInsecureLocalRelay: true }).ok, true);
    console.log('✓ Test 1 Passed: Base32 invite tokens, deep-link compat, dictation parsing & strict validation verified');

    // 2. Ed25519 + DTLS-Fingerprint Channel Binding & 6-Digit SAS + Relay MITM Tamper Tests
    const hostId = createEphemeralIdentity();
    const helperId = createEphemeralIdentity();
    const hostFp = randomColonFp();
    const helperFp = randomColonFp();
    const offerSdp = makeSampleSdp('HelperOffer', helperFp);
    const answerSdp = makeSampleSdp('HostAnswer', hostFp);

    assert.strictEqual(extractSdpDtlsFingerprints(offerSdp)[0], helperFp);
    assert.throws(() => extractSdpDtlsFingerprints('v=0\r\ns=no-dtls\r\n'), /MISSING_DTLS_FINGERPRINT/);

    const hostHello = createHelloMessage({ role: 'host', name: 'OwnerPC', identity: hostId });
    const helperHello = createHelloMessage({ role: 'helper', name: 'HelperAlice', identity: helperId });

    // Both build transcript independently (localSdp vs remoteSdp swapped!)
    const txHost = buildChannelBindingTranscript({
      localSdp: answerSdp,
      remoteSdp: offerSdp,
      hostPub: hostHello.pub,
      helperPub: helperHello.pub,
      hostNonce: hostHello.nonce,
      helperNonce: helperHello.nonce,
    });
    const txHelper = buildChannelBindingTranscript({
      localSdp: offerSdp,
      remoteSdp: answerSdp,
      hostPub: hostHello.pub,
      helperPub: helperHello.pub,
      hostNonce: hostHello.nonce,
      helperNonce: helperHello.nonce,
    });
    assert.strictEqual(txHost.transcriptHashHex, txHelper.transcriptHashHex, 'Transcripts must match byte-for-byte');

    // 2a. Link Flow (with secretK): happy path auto-verified
    const hostAuthLink = createHelloAuthMessage({ transcriptBytes: txHost.transcriptBytes, identity: hostId, secretK });
    const helperAuthLink = createHelloAuthMessage({ transcriptBytes: txHelper.transcriptBytes, identity: helperId, secretK });

    const hostVerifiesHelper = verifyPeerHelloAuth({
      transcriptBytes: txHost.transcriptBytes,
      remotePub: helperHello.pub,
      authMsg: helperAuthLink,
      secretK,
    });
    const helperVerifiesHost = verifyPeerHelloAuth({
      transcriptBytes: txHelper.transcriptBytes,
      remotePub: hostHello.pub,
      authMsg: hostAuthLink,
      secretK,
    });
    assert.strictEqual(hostVerifiesHelper.ok, true);
    assert.strictEqual(hostVerifiesHelper.autoVerified, true);
    assert.strictEqual(helperVerifiesHost.ok, true);
    assert.strictEqual(hostVerifiesHelper.sas.raw, helperVerifiesHost.sas.raw);

    // 2b. Relay MITM SDP Fingerprint Rewrite in Link Flow
    const attackerFp = randomColonFp();
    const attackerId = createEphemeralIdentity();
    const mitmOfferSdp = offerSdp.replace(helperFp, attackerFp);
    const txHostMitm = buildChannelBindingTranscript({
      localSdp: answerSdp,
      remoteSdp: mitmOfferSdp,
      hostPub: hostHello.pub,
      helperPub: helperHello.pub,
      hostNonce: hostHello.nonce,
      helperNonce: helperHello.nonce,
    });
    const failSigMitm = verifyPeerHelloAuth({
      transcriptBytes: txHostMitm.transcriptBytes,
      remotePub: helperHello.pub,
      authMsg: helperAuthLink,
      secretK,
    });
    assert.strictEqual(failSigMitm.ok, false);
    assert.strictEqual(failSigMitm.abortRequired, true);

    // Even if active attacker replaces Ed25519 keypair and re-signs MITM transcript, lacking k breaks HMAC!
    const attackerSigned = createHelloAuthMessage({
      transcriptBytes: txHostMitm.transcriptBytes,
      identity: attackerId,
      secretK: generateInviteSecret(), // attacker guesses wrong k
    });
    const failHmacMitm = verifyPeerHelloAuth({
      transcriptBytes: txHostMitm.transcriptBytes,
      remotePub: attackerId.publicKeyDerB64Url,
      authMsg: attackerSigned,
      secretK,
    });
    assert.strictEqual(failHmacMitm.ok, false);
    assert.strictEqual(failHmacMitm.code, 'CHANNEL_BINDING_HMAC_MISMATCH');
    assert.strictEqual(failHmacMitm.abortRequired, true);

    // 2c. Dictation Flow (no k): identical 6-digit SAS on clean channel, mismatch + abort under MITM SDP rewrite
    const hostAuthDict = createHelloAuthMessage({ transcriptBytes: txHost.transcriptBytes, identity: hostId });
    const helperAuthDict = createHelloAuthMessage({ transcriptBytes: txHelper.transcriptBytes, identity: helperId });
    const hostVerifiesDict = verifyPeerHelloAuth({
      transcriptBytes: txHost.transcriptBytes,
      remotePub: helperHello.pub,
      authMsg: helperAuthDict,
    });
    const helperVerifiesDict = verifyPeerHelloAuth({
      transcriptBytes: txHelper.transcriptBytes,
      remotePub: hostHello.pub,
      authMsg: hostAuthDict,
    });
    assert.strictEqual(hostVerifiesDict.ok, true);
    assert.strictEqual(hostVerifiesDict.requiresSasConfirmation, true);
    assert.strictEqual(hostVerifiesDict.autoVerified, false);
    assert.match(hostVerifiesDict.sas.formatted, /^[0-9]{3} [0-9]{3}$/);
    assert.strictEqual(hostVerifiesDict.sas.raw, helperVerifiesDict.sas.raw);

    const mitmSasHost = deriveSixDigitSas(txHostMitm.transcriptBytes);
    assert.notStrictEqual(mitmSasHost.raw, hostVerifiesDict.sas.raw, 'MITM DTLS change must alter 6-digit SAS');
    const failDictMitm = verifyPeerHelloAuth({
      transcriptBytes: txHostMitm.transcriptBytes,
      remotePub: helperHello.pub,
      authMsg: helperAuthDict,
    });
    assert.strictEqual(failDictMitm.ok, false);
    assert.strictEqual(failDictMitm.abortRequired, true);
    console.log('✓ Test 2 Passed: Ephemeral Ed25519, DTLS channel binding, 6-digit SAS & MITM abort verified');

    // 3. SQLite Migration v4 -> v6 and v5 -> v6 + Backup Round-Trip + Zod IPC Checks
    const ss = createMockSafeStorage();
    const dbV4Path = path.join(tmpRoot, 'upgrade-v4-to-v6.db');
    const sV4Seed = new PersistenceStore({ safeStorage: ss });
    stores.push(sV4Seed);
    await sV4Seed.init(dbV4Path);
    const p4 = sV4Seed._requireClient();
    await p4.$executeRawUnsafe(`DROP TABLE IF EXISTS remote_support_sessions`);
    await p4.$executeRawUnsafe(`DELETE FROM schema_migrations WHERE version >= 5`);
    await p4.$executeRawUnsafe(`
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
    await p4.$executeRawUnsafe(
      `INSERT INTO remote_support_sessions (
        session_id, code, operator_name, state, view_only, remote_control_allowed, created_at, expires_at
      ) VALUES ('legacy-v4-sess', 'SUP-V444-1111', 'OldHelper', 'ENDED', 1, 0, '2026-12-01T00:00:00.000Z', '2026-12-01T00:10:00.000Z')`
    );
    await sV4Seed.close();

    const sUpgraded = new PersistenceStore({ safeStorage: ss });
    stores.push(sUpgraded);
    await sUpgraded.init(dbV4Path);
    const migRows = await sUpgraded._requireClient().$queryRawUnsafe(`SELECT version FROM schema_migrations ORDER BY version ASC`);
    assert.strictEqual(migRows[migRows.length - 1].version, 6, 'Schema v4 must upgrade cleanly to v6');

    // Also test upgrading directly from a Phase 1 v5 DB -> v6
    const dbV5Path = path.join(tmpRoot, 'upgrade-v5-to-v6.db');
    const sV5Seed = new PersistenceStore({ safeStorage: ss });
    stores.push(sV5Seed);
    await sV5Seed.init(dbV5Path);
    const p5 = sV5Seed._requireClient();
    await p5.$executeRawUnsafe(`DROP TABLE IF EXISTS remote_support_sessions`);
    await p5.$executeRawUnsafe(`DELETE FROM schema_migrations WHERE version >= 6`);
    await p5.$executeRawUnsafe(`
      CREATE TABLE remote_support_sessions (
        session_id TEXT PRIMARY KEY,
        code TEXT,
        numeric_id TEXT,
        operator_name TEXT NOT NULL,
        target_name TEXT,
        state TEXT NOT NULL,
        view_only INTEGER NOT NULL DEFAULT 1,
        remote_control_allowed INTEGER NOT NULL DEFAULT 0,
        control_epoch INTEGER NOT NULL DEFAULT 0,
        requested_scopes_json TEXT,
        granted_scopes_json TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        approved_at TEXT,
        ended_at TEXT,
        end_reason TEXT
      )
    `);
    await p5.$executeRawUnsafe(
      `INSERT INTO remote_support_sessions (
        session_id, code, operator_name, state, view_only, remote_control_allowed, control_epoch, created_at, expires_at
      ) VALUES ('phase1-v5-sess', 'SUP-V555-2222', 'V5Helper', 'ENDED', 1, 0, 2, '2026-12-10T00:00:00.000Z', '2026-12-10T00:10:00.000Z')`
    );
    await sV5Seed.close();

    const sV5Upgraded = new PersistenceStore({ safeStorage: ss });
    stores.push(sV5Upgraded);
    await sV5Upgraded.init(dbV5Path);
    const v5MigRows = await sV5Upgraded._requireClient().$queryRawUnsafe(`SELECT version FROM schema_migrations ORDER BY version ASC`);
    assert.strictEqual(v5MigRows[v5MigRows.length - 1].version, 6, 'Schema v5 must upgrade cleanly to v6');
    const v5Sessions = await sV5Upgraded.listRemoteSupportSessions(10);
    assert.strictEqual(v5Sessions[0].sessionId, 'phase1-v5-sess');
    assert.strictEqual(v5Sessions[0].controlEpoch, 2);
    assert.strictEqual(v5Sessions[0].transport, 'lan');
    assert.strictEqual(v5Sessions[0].sasVerified, false);

    const loadedBefore = await sUpgraded.listRemoteSupportSessions(20);
    assert.strictEqual(loadedBefore[0].sessionId, 'legacy-v4-sess');
    assert.strictEqual(loadedBefore[0].transport, 'lan');
    assert.strictEqual(loadedBefore[0].sasVerified, false);

    // Save a new Phase 2 relay session + log all Phase 2 audit events
    await sUpgraded.upsertRemoteSupportSession({
      sessionId: 'relay-sess-99',
      code: 'ABCD2345EFGH',
      operatorName: 'RelayHelper',
      targetName: 'OwnerHost',
      state: 'ACTIVE',
      viewOnly: true,
      remoteControlAllowed: false,
      controlEpoch: 0,
      transport: 'relay',
      sasVerified: true,
      icePath: 'relayed',
      peerPub: helperHello.pub,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    });
    for (const evt of ['SESSION_JOIN_ATTEMPT', 'SAS_CONFIRMED', 'TRANSPORT_FALLBACK', 'CHANNEL_BINDING_FAILED']) {
      await sUpgraded.appendRemoteSupportAudit({
        event: evt,
        sessionId: 'relay-sess-99',
        operatorName: 'RelayHelper',
        state: 'ACTIVE',
        reason: evt === 'SAS_CONFIRMED' ? `sas=${hostVerifiesDict.sas.raw}` : 'phase2-event',
      });
    }

    const sessionsAfter = await sUpgraded.listRemoteSupportSessions(20);
    const p2Row = sessionsAfter.find((s) => s.sessionId === 'relay-sess-99');
    assert.strictEqual(p2Row.transport, 'relay');
    assert.strictEqual(p2Row.sasVerified, true);
    assert.strictEqual(p2Row.icePath, 'relayed');
    assert.strictEqual(p2Row.peerPub, helperHello.pub);
    assert.strictEqual((await sUpgraded.verifyAuditIntegrity()).ok, true);

    // .csbackup round-trip into a clean DB preserves v6 columns
    const bak = await sUpgraded.exportEncryptedBackup('Phase2BackupPass!99');
    assert.strictEqual(bak.ok, true);

    const dbRestorePath = path.join(tmpRoot, 'restore-v6.db');
    const sRestore = new PersistenceStore({ safeStorage: ss });
    stores.push(sRestore);
    await sRestore.init(dbRestorePath);
    const resBak = await sRestore.restoreEncryptedBackup(bak.content, 'Phase2BackupPass!99');
    assert.strictEqual(resBak.ok, true);
    const restoredP2 = (await sRestore.listRemoteSupportSessions(20)).find((s) => s.sessionId === 'relay-sess-99');
    assert.strictEqual(restoredP2.transport, 'relay');
    assert.strictEqual(restoredP2.sasVerified, true);
    assert.strictEqual(restoredP2.icePath, 'relayed');
    assert.strictEqual(restoredP2.peerPub, helperHello.pub);
    assert.strictEqual((await sRestore.verifyAuditIntegrity()).ok, true);

    // Zod schema checks
    assert.strictEqual(validateIpcPayload(inviteInputSchema, { input: link }).ok, true);
    assert.strictEqual(validateIpcPayload(inviteInputSchema, { input: '' }).ok, false);
    assert.strictEqual(validateIpcPayload(sasConfirmationSchema, { sessionId: 's1', sasCode: '123 456', confirmed: true }).ok, true);
    assert.strictEqual(validateIpcPayload(sasConfirmationSchema, { sessionId: 's1', sasCode: '123456', confirmed: true }).ok, true);
    assert.strictEqual(validateIpcPayload(sasConfirmationSchema, { sessionId: 's1', sasCode: '123456', confirmed: false }).ok, false);
    assert.strictEqual(validateIpcPayload(sasConfirmationSchema, { sessionId: 's1', sasCode: 'abcdef', confirmed: true }).ok, false);
    console.log('✓ Test 3 Passed: SQLite v4 -> v6 upgrade, v6 session fields, anchored audit events & backup round-trip verified');

    console.log('ALL PHASE 2.2 INVITE & CHANNEL BINDING TESTS PASSED!');
  } finally {
    for (const s of stores) {
      await s.close().catch(() => {});
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Phase 2.2 test failure:', err);
  process.exit(1);
});
