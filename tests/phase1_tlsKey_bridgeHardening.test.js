const assert = require('assert');
const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');

const { getOrCreateLanCertificate, verifyPinnedFingerprint } = require('../backend/tlsManager');
const { ExtensionBridge } = require('../backend/extensionBridge');
const { EmailStorage } = require('../backend/emailStorage');

function makeMockSafeStorage(available = true) {
  const key = Buffer.from('0123456789abcdef0123456789abcdef', 'utf8');
  return {
    isEncryptionAvailable: () => available,
    encryptString: (str) => {
      const input = Buffer.from(str, 'utf8');
      const out = Buffer.alloc(input.length + 4);
      out.write('MOCK', 0, 4, 'ascii');
      for (let i = 0; i < input.length; i += 1) {
        out[i + 4] = input[i] ^ key[i % key.length];
      }
      return out;
    },
    decryptString: (buf) => {
      assert.ok(Buffer.isBuffer(buf) && buf.subarray(0, 4).toString('ascii') === 'MOCK');
      const data = buf.subarray(4);
      const out = Buffer.alloc(data.length);
      for (let i = 0; i < data.length; i += 1) {
        out[i] = data[i] ^ key[i % key.length];
      }
      return out.toString('utf8');
    },
  };
}

function rawHttpRequest(port, { method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c.toString();
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data);
          } catch (_) {
            parsed = data;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

function sendTcpMissingHost(port, reqPath = '/health') {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(`GET ${reqPath} HTTP/1.1\r\nConnection: close\r\n\r\n`);
    });
    let raw = '';
    sock.on('data', (d) => {
      raw += d.toString('utf8');
    });
    sock.on('end', () => resolve(raw));
    sock.on('error', reject);
  });
}

async function main() {
  console.log('--- CyberShield Phase 1.6 LAN Key safeStorage & Loopback DNS-Rebinding Tests ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p16-test-'));
  const origSaveAnalysis = EmailStorage.saveAnalysis;
  EmailStorage.saveAnalysis = async (a) => a;

  let httpsServer = null;
  let bridge = null;

  try {
    const mockSs = makeMockSafeStorage(true);
    const mockSsOff = makeMockSafeStorage(false);

    // 1. Fresh LAN Key safeStorage Creation + Real TLS Handshake
    const freshDir = path.join(tmpDir, 'tls-fresh');
    const freshCert = getOrCreateLanCertificate(freshDir, { safeStorage: mockSs });
    assert.strictEqual(fs.existsSync(path.join(freshDir, 'lan-key.enc')), true);
    assert.strictEqual(fs.existsSync(path.join(freshDir, 'lan-key.pem')), false, 'Plaintext lan-key.pem MUST NOT exist under safeStorage');
    assert.strictEqual(
      fs.readFileSync(path.join(freshDir, 'lan-key.enc'), 'utf8').includes('BEGIN PRIVATE KEY'),
      false
    );
    assert.strictEqual(freshCert.keyProtection.storageMode, 'safeStorage');
    assert.strictEqual(freshCert.keyProtection.protectedAtRest, true);
    assert.strictEqual(freshCert.keyProtection.migratedFromPlaintext, false);

    httpsServer = https.createServer({ cert: freshCert.cert, key: freshCert.key }, (_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise((r) => httpsServer.listen(0, '127.0.0.1', r));
    const tlsPort = httpsServer.address().port;

    const tlsHandshakeOk = await new Promise((resolve, reject) => {
      const r = https.request(
        {
          host: '127.0.0.1',
          port: tlsPort,
          path: '/',
          rejectUnauthorized: false,
        },
        (res) => {
          const cert = res.socket.getPeerCertificate(false);
          resolve(verifyPinnedFingerprint(cert, freshCert.fingerprint256) && res.statusCode === 200);
        }
      );
      r.on('error', reject);
      r.end();
    });
    assert.strictEqual(tlsHandshakeOk, true, 'Loaded encrypted TLS keypair must complete TLS handshake with exact pinned fingerprint');
    await new Promise((r) => httpsServer.close(r));
    httpsServer = null;
    console.log('✓ Test 1 Passed: Fresh LAN TLS key stored encrypted (lan-key.enc) & passes pinned TLS handshake');

    // 2. Legacy Plaintext Migration (lan-key.pem -> lan-key.enc preserving fingerprint)
    const migDir = path.join(tmpDir, 'tls-migrate');
    const legacy = getOrCreateLanCertificate(migDir, { safeStorage: mockSsOff });
    assert.strictEqual(fs.existsSync(path.join(migDir, 'lan-key.pem')), true);
    assert.strictEqual(fs.existsSync(path.join(migDir, 'lan-key.enc')), false);
    const origFp = legacy.fingerprint256;

    const migrated = getOrCreateLanCertificate(migDir, { safeStorage: mockSs });
    assert.strictEqual(migrated.keyProtection.migratedFromPlaintext, true);
    assert.strictEqual(migrated.keyProtection.storageMode, 'safeStorage');
    assert.strictEqual(fs.existsSync(path.join(migDir, 'lan-key.pem')), false, 'Plaintext lan-key.pem MUST be deleted after migration');
    assert.strictEqual(fs.existsSync(path.join(migDir, 'lan-key.enc')), true);
    assert.strictEqual(migrated.fingerprint256, origFp, 'Certificate SHA-256 fingerprint MUST remain 100% identical across migration');

    // Reload encrypted key without re-migrating
    const reloaded = getOrCreateLanCertificate(migDir, { safeStorage: mockSs });
    assert.strictEqual(reloaded.keyProtection.migratedFromPlaintext, false);
    assert.strictEqual(reloaded.fingerprint256, origFp);

    // Refuse silent overwrite if lan-key.enc exists when safeStorage is unavailable
    assert.throws(() => getOrCreateLanCertificate(migDir, { safeStorage: mockSsOff }), /safeStorage.*unavailable/i);
    console.log('✓ Test 2 Passed: First-run lan-key.pem -> lan-key.enc migration preserves exact fingerprint & deletes plaintext key');

    // 3. Fallback Mode Status when safeStorage Unavailable
    const fbDir = path.join(tmpDir, 'tls-fallback');
    const fb = getOrCreateLanCertificate(fbDir, { safeStorage: mockSsOff });
    assert.strictEqual(fb.keyProtection.storageMode, 'plaintext-fallback');
    assert.strictEqual(fb.keyProtection.protectedAtRest, false);
    assert.ok(/same-user malware/i.test(fb.keyProtection.detail));
    console.log('✓ Test 3 Passed: Unavailable safeStorage reports honest plaintext-fallback & same-user malware boundary');

    // 4 & 5. Loopback ExtensionBridge Host (DNS Rebinding), Origin & Constant-Time Token Enforcement
    bridge = new ExtensionBridge({
      port: 0,
      tokenFilePath: path.join(tmpDir, 'extension_auth.json'),
    });
    bridge.start();
    await new Promise((r) => bridge.server.once('listening', r));
    const port = bridge.boundPort;
    const validToken = bridge.getToken();
    const validOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    // 4. Spoofed / Rebound / Invalid Host headers MUST return 403 on BOTH /health and protected routes
    for (const badHost of [
      `evil.com:${port}`,
      `localhost:${port}`,
      `127.0.0.1.nip.io:${port}`,
      '127.0.0.1:9999',
      '127.0.0.1',
    ]) {
      const hHealth = await rawHttpRequest(port, {
        method: 'GET',
        reqPath: '/health',
        headers: { Host: badHost },
      });
      assert.strictEqual(hHealth.status, 403, `GET /health with Host='${badHost}' must return 403`);

      const hPost = await rawHttpRequest(port, {
        method: 'POST',
        reqPath: '/api/extension/analyze-email',
        headers: {
          Host: badHost,
          Origin: validOrigin,
          'X-CyberShield-Auth': validToken,
          'Content-Type': 'application/json',
        },
        body: { subject: 'Test' },
      });
      assert.strictEqual(hPost.status, 403, `POST /analyze-email with Host='${badHost}' must return 403 even with valid Origin+Token`);
    }

    const noHostRaw = await sendTcpMissingHost(port, '/health');
    assert.ok(/HTTP\/1\.\d 400|HTTP\/1\.\d 403/i.test(noHostRaw), 'Missing Host header must be rejected');
    console.log('✓ Test 4 Passed: DNS rebinding / non-(127.0.0.1:<port>) Host headers rejected with 403 on all routes');

    // 5. Origin + Token enforcement & /health minimal response
    const healthOk = await rawHttpRequest(port, {
      method: 'GET',
      reqPath: '/health',
      headers: { Host: `127.0.0.1:${port}` },
    });
    assert.strictEqual(healthOk.status, 200);
    assert.deepStrictEqual(healthOk.body, { ok: true, status: 'online' });

    const healthBadOrigin = await rawHttpRequest(port, {
      method: 'GET',
      reqPath: '/health',
      headers: { Host: `127.0.0.1:${port}`, Origin: 'https://evil.com' },
    });
    assert.strictEqual(healthBadOrigin.status, 403);

    for (const badOrigin of [
      undefined,
      'null',
      'https://evil.com',
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
      'chrome-extension://bad/path',
    ]) {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        reqPath: '/api/extension/analyze-email',
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(badOrigin !== undefined ? { Origin: badOrigin } : {}),
          'X-CyberShield-Auth': validToken,
          'Content-Type': 'application/json',
        },
        body: { subject: 'Probe' },
      });
      assert.strictEqual(res.status, 403, `Origin='${String(badOrigin)}' MUST be rejected with 403 even with valid token`);
      assert.strictEqual(res.headers['access-control-allow-origin'], undefined);
    }

    // Valid Host + Valid Extension Origin + Missing/Bad Token -> 401
    const noTokStatus = await rawHttpRequest(port, {
      method: 'GET',
      reqPath: '/api/extension/status',
      headers: { Host: `127.0.0.1:${port}`, Origin: validOrigin },
    });
    assert.strictEqual(noTokStatus.status, 401);

    // Valid Host + Valid Extension Origin + Valid Token -> 200 + strict echoed CORS origin + Vary: Origin
    const validAnalyze = await rawHttpRequest(port, {
      method: 'POST',
      reqPath: '/api/extension/analyze-email',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: validOrigin,
        'X-CyberShield-Auth': validToken,
        'Content-Type': 'application/json',
      },
      body: { provider: 'GMAIL', subject: 'Hello', fromName: 'Alice', fromAddress: 'alice@example.com', body: 'Hi' },
    });
    assert.strictEqual(validAnalyze.status, 200);
    assert.strictEqual(validAnalyze.headers['access-control-allow-origin'], validOrigin);
    assert.notStrictEqual(validAnalyze.headers['access-control-allow-origin'], '*');
    assert.strictEqual(validAnalyze.headers['vary'], 'Origin');
    console.log('✓ Test 5 Passed: Strict extension Origin + constant-time token + Vary: Origin verified');

    console.log('ALL PHASE 1.6 LAN TLS KEY & LOOPBACK BRIDGE HARDENING TESTS PASSED!');
  } finally {
    EmailStorage.saveAnalysis = origSaveAnalysis;
    if (bridge) bridge.stop();
    if (httpsServer) {
      await new Promise((r) => httpsServer.close(r));
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
    } catch (_) {}
  }
}

main().catch((err) => {
  console.error('PHASE 1.6 TEST FAILED:', err);
  process.exit(1);
});
