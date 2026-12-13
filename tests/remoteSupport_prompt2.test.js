const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

const {
  getOrCreateLanCertificate,
  verifyPinnedFingerprint,
  normalizeFingerprint,
} = require('../backend/tlsManager');
const { FleetManager } = require('../backend/fleetManager');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const {
  CHUNK_SIZE,
  isDangerousFilename,
  sha256HexBuffer,
  encodeChunkFrame,
  decodeChunkFrame,
  ChunkedFileAssembler,
} = require('../backend/coworkProtocol');

function pinnedHttpsRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null, expectedFingerprint }) {
  return new Promise((resolve, reject) => {
    let pinChecked = false;
    let settled = false;
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
        agent: new https.Agent({ keepAlive: false }),
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch (_) {
            parsed = raw;
          }
          resolve({ status: res.statusCode, data: parsed, pinChecked });
        });
      }
    );
    req.on('socket', (socket) => {
      socket.once('secureConnect', () => {
        pinChecked = true;
        const peerCert = socket.getPeerCertificate(false);
        if (!verifyPinnedFingerprint(peerCert, expectedFingerprint)) {
          settled = true;
          const err = new Error('TLS certificate fingerprint pin mismatch');
          socket.destroy(err);
          req.destroy(err);
          reject(err);
        }
      });
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-prompt2-test-'));
  let fleet = null;

  try {
    // 1. Self-signed TLS certificate generation & SHA-256 fingerprint pinning
    const certInfo = getOrCreateLanCertificate(tmpDir);
    assert(certInfo.cert.includes('BEGIN CERTIFICATE'), 'Expected PEM certificate');
    assert(certInfo.key.includes('BEGIN PRIVATE KEY') || certInfo.key.includes('BEGIN RSA PRIVATE KEY'), 'Expected PEM private key');
    assert.strictEqual(normalizeFingerprint(certInfo.fingerprint256).length, 64, 'Expected 64 hex chars for SHA-256 fingerprint');

    const support = new RemoteSupportManager();
    fleet = new FleetManager({
      port: 0,
      host: '127.0.0.1',
      getPrisma: () => null,
      tlsDir: tmpDir,
      remoteSupportManager: support,
    });

    const listener = await fleet.startListener({ port: 0, host: '127.0.0.1' });
    assert.strictEqual(listener.success, true, 'Expected HTTPS listener to start');
    assert.strictEqual(listener.protocol, 'https', 'Expected HTTPS protocol');
    assert.strictEqual(listener.tlsFingerprint, certInfo.fingerprint256, 'Listener must expose certificate fingerprint');

    // Verify matching TLS pin succeeds
    const invite = support.createInvite({
      operatorName: 'Helper PC',
      scamWarningAcknowledged: true,
      requestedScopes: { viewOnly: true, remoteControl: false, fileTransfer: true, diagnostics: true },
    });
    assert.strictEqual(invite.ok, true);

    const inspectOk = await pinnedHttpsRequest({
      port: listener.port,
      method: 'POST',
      reqPath: '/api/support/inspect',
      headers: { 'Content-Type': 'application/json' },
      body: { code: invite.numericId },
      expectedFingerprint: listener.tlsFingerprint,
    });
    assert.strictEqual(inspectOk.pinChecked, true);
    assert.strictEqual(inspectOk.status, 200);
    assert.strictEqual(inspectOk.data.sessionId, invite.sessionId);

    // Verify wrong TLS pin is rejected cleanly on TLS handshake
    const wrongPin = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
    let pinFailed = false;
    try {
      await pinnedHttpsRequest({
        port: listener.port,
        method: 'POST',
        reqPath: '/api/support/inspect',
        headers: { 'Content-Type': 'application/json' },
        body: { code: invite.numericId },
        expectedFingerprint: wrongPin,
      });
    } catch (err) {
      pinFailed = /pin mismatch/i.test(err.message);
    }
    assert.strictEqual(pinFailed, true, 'Mismatched TLS fingerprint MUST be rejected');

    // 2. Pre-approval signaling must return 403
    const preSignal = await pinnedHttpsRequest({
      port: listener.port,
      method: 'POST',
      reqPath: '/api/support/signal',
      headers: { 'Content-Type': 'application/json' },
      body: { sessionId: invite.sessionId, token: invite.hostToken, type: 'offer', payload: { sdp: 'v=0' } },
      expectedFingerprint: listener.tlsFingerprint,
    });
    assert.strictEqual(preSignal.status, 403, 'Signaling before approval must return 403');

    // 3. Brute-force PIN lockout (5 failed attempts -> 429 on 6th) from same IP
    const attackerSupport = new RemoteSupportManager();
    for (let i = 0; i < 5; i += 1) {
      const bad = attackerSupport.inspectInvite({ code: '999999999', clientIp: '192.168.1.99' });
      assert.strictEqual(bad.status, 401);
    }
    const locked = attackerSupport.inspectInvite({ code: '999999999', clientIp: '192.168.1.99' });
    assert.strictEqual(locked.status, 429, 'Expected 429 lockout after 5 failed attempts');

    // 4. Explicit Recipient Approval + View-Only Default + Input Control Consent Gate + Instant Stop
    const approved = await pinnedHttpsRequest({
      port: listener.port,
      method: 'POST',
      reqPath: '/api/support/approve',
      headers: { 'Content-Type': 'application/json' },
      body: {
        code: invite.code,
        targetName: 'Recipient Laptop',
        scamWarningAcknowledged: true,
        grantedScopes: { viewOnly: true, remoteControl: false, fileTransfer: true, diagnostics: true },
      },
      expectedFingerprint: listener.tlsFingerprint,
    });
    assert.strictEqual(approved.status, 200);
    const targetToken = approved.data.targetToken;
    assert(targetToken, 'Recipient must receive targetToken');

    // View-only default: input injection MUST be denied
    const initialInput = support.canInjectInput({ sessionId: invite.sessionId, targetToken });
    assert.strictEqual(initialInput.allowed, false, 'Input injection must default to OFF (view-only)');

    // Host cannot grant control to itself over /api/support/control
    const hostAttempt = await pinnedHttpsRequest({
      port: listener.port,
      method: 'POST',
      reqPath: '/api/support/control',
      headers: { 'Content-Type': 'application/json' },
      body: { sessionId: invite.sessionId, token: invite.hostToken, remoteControlAllowed: true },
      expectedFingerprint: listener.tlsFingerprint,
    });
    assert.strictEqual(hostAttempt.status, 401, 'Helper must NOT be able to enable input control without recipient');

    // Recipient grants input control via HTTPS
    const targetGrant = await pinnedHttpsRequest({
      port: listener.port,
      method: 'POST',
      reqPath: '/api/support/control',
      headers: { 'Content-Type': 'application/json' },
      body: { sessionId: invite.sessionId, token: targetToken, remoteControlAllowed: true },
      expectedFingerprint: listener.tlsFingerprint,
    });
    assert.strictEqual(targetGrant.status, 200);
    assert.strictEqual(targetGrant.data.remoteControlAllowed, true);
    assert.strictEqual(targetGrant.data.controlEpoch, 1);
    assert.strictEqual(support.canInjectInput({ sessionId: invite.sessionId, targetToken }).allowed, false);
    assert.strictEqual(support.canInjectInput({ sessionId: invite.sessionId, targetToken, controlEpoch: targetGrant.data.controlEpoch }).allowed, true);

    // Stop session -> instant kill-switch disables input control immediately
    const stopped = support.stopSession({ sessionId: invite.sessionId, token: targetToken, reason: 'User pressed Stop' });
    assert.strictEqual(stopped.ok, true);
    assert.strictEqual(support.canInjectInput({ sessionId: invite.sessionId, targetToken, controlEpoch: targetGrant.data.controlEpoch }).allowed, false);

    // 5. Real 50 MB chunked transfer framing, resume check, SHA-256 verification & dangerous file detection
    assert.strictEqual(isDangerousFilename('installer.exe'), true);
    assert.strictEqual(isDangerousFilename('script.ps1'), true);
    assert.strictEqual(isDangerousFilename('report.pdf'), false);

    const fiftyMbBytes = 50 * 1024 * 1024;
    const sourceBuf = crypto.randomBytes(fiftyMbBytes);
    const expectedSha256 = sha256HexBuffer(sourceBuf);
    const totalChunks = Math.ceil(fiftyMbBytes / CHUNK_SIZE);
    assert.strictEqual(totalChunks, 3200, 'Expected 3200 chunks of 16 KB for 50 MB');

    const assembler = new ChunkedFileAssembler({
      transferId: 'tx-50mb-test',
      fileName: 'support-bundle.zip',
      totalSize: fiftyMbBytes,
      totalChunks,
      expectedSha256,
    });

    for (let i = 0; i < totalChunks; i += 1) {
      const slice = sourceBuf.subarray(i * CHUNK_SIZE, Math.min(fiftyMbBytes, (i + 1) * CHUNK_SIZE));
      const frame = encodeChunkFrame('tx-50mb-test', i, slice);
      const decoded = decodeChunkFrame(frame);
      assert.strictEqual(decoded.transferId, 'tx-50mb-test');
      assert.strictEqual(decoded.chunkIndex, i);
      const res = assembler.addChunk(decoded.chunkIndex, decoded.payload);
      assert.strictEqual(res.ok, true);
      if (i === 10) {
        assert.strictEqual(assembler.getNextExpectedIndex(), 11, 'Resume pointer should report next missing chunk');
      }
    }

    const verified = assembler.finalizeAndVerify();
    assert.strictEqual(verified.ok, true, '50 MB chunked assembly + SHA-256 verification must succeed');
    assert.strictEqual(verified.actualSha256, expectedSha256);
    assert.strictEqual(verified.dangerousExtension, false);

    // Single-byte tamper test must fail SHA-256 verification
    const tamperedAssembler = new ChunkedFileAssembler({
      transferId: 'tx-tamper',
      fileName: 'payload.exe',
      totalSize: 32,
      totalChunks: 1,
      expectedSha256: sha256HexBuffer(Buffer.alloc(32, 0x41)),
    });
    const tamperedBuf = Buffer.alloc(32, 0x41);
    tamperedBuf[15] = 0x42;
    tamperedAssembler.addChunk(0, tamperedBuf);
    const tamperResult = tamperedAssembler.finalizeAndVerify();
    assert.strictEqual(tamperResult.ok, false, 'Tampered chunk MUST fail SHA-256 verification');

    console.log('ALL PROMPT 2 REMOTE SUPPORT & TLS TESTS PASSED (5/5)');
  } finally {
    if (fleet) {
      await fleet.stopListener();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('PROMPT 2 TEST FAILED:', err);
  process.exit(1);
});
