const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { EmailThreatEngine } = require('../backend/emailThreatEngine');
const { EmailStorage } = require('../backend/emailStorage');
const { ExtensionBridge } = require('../backend/extensionBridge');

function requestJson(port, { method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch (_) { parsed = data; }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    if (body !== null) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('--- Testing CyberShield Extension Bridge Security & Structured Email Contract ---');

  // 1. Verify no innerHTML remains in extension/content.js or extension/popup.js
  {
    const contentJs = fs.readFileSync(path.join(__dirname, '..', 'extension', 'content.js'), 'utf8');
    const popupJs = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup.js'), 'utf8');
    assert.strictEqual(/\.innerHTML\s*=/.test(contentJs), false, 'extension/content.js must not assign innerHTML');
    assert.strictEqual(/\.innerHTML\s*=/.test(popupJs), false, 'extension/popup.js must not assign innerHTML');
    console.log('✓ Test 1 Passed: Zero innerHTML assignments in extension/content.js and extension/popup.js');
  }

  // 2. Structured webmail payload (clean, minimal fields, missing links/attachments/headers)
  {
    const res = await EmailThreatEngine.analyzeEmail({
      provider: 'GMAIL',
      subject: 'Weekly Project Sync',
      fromName: 'Alex Rivera',
      fromAddress: 'alex@acme-corp.com',
      body: 'Agenda attached for tomorrow.'
    });
    assert.strictEqual(res.verdict, 'NO_INDICATORS');
    assert.strictEqual(res.riskLevel, 'CLEAN');
    assert.strictEqual(res.score, 0);
    assert.ok(Array.isArray(res.evidence));
    assert.strictEqual(typeof res.disclaimer, 'string');
    console.log('✓ Test 2 Passed: Structured clean webmail payload handled without headers TypeError');
  }

  // 3. Structured webmail payload with brand spoof, deceptive link, and double-extension attachment
  {
    const res = await EmailThreatEngine.analyzeEmail({
      provider: 'OUTLOOK',
      subject: 'Urgent Account Verification <img src=x onerror=alert(1)>',
      fromName: 'PayPal Support <img src=x onerror=alert(1)>',
      fromAddress: 'support@evil-phish-domain.xyz',
      body: 'Please verify immediately.',
      links: [{ text: 'https://paypal.com/login', href: 'https://evil-phish-domain.xyz/harvest' }],
      attachments: [{ name: 'statement.pdf.exe' }]
    });
    assert.strictEqual(res.verdict, 'HIGH_RISK');
    assert.strictEqual(res.riskLevel, 'HIGH_RISK');
    assert.ok(res.score >= 50);
    assert.ok(Array.isArray(res.evidence) && res.evidence.length >= 3);
    assert.strictEqual(typeof res.disclaimer, 'string');
    console.log('✓ Test 3 Passed: Structured phishing payload detected with HIGH_RISK verdict & evidence array');
  }

  // 4. ExtensionBridge CORS, Auth Token, and Response Contract (isolated temp token + mocked DB write)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bridge-test-'));
  const tokenFilePath = path.join(tmpDir, 'extension_auth.json');
  const origSaveAnalysis = EmailStorage.saveAnalysis;
  EmailStorage.saveAnalysis = async (analysis) => analysis; // Read-only mock: never touch AppData SQLite

  const bridge = new ExtensionBridge({ port: 0, tokenFilePath });
  bridge.start();
  await new Promise(resolve => bridge.server.once('listening', resolve));
  const { port } = bridge.server.address();

  try {
    const runtimeToken = bridge.getToken();
    assert.ok(runtimeToken && runtimeToken.length >= 24);
    assert.notStrictEqual(runtimeToken, 'cybershield-dev-token');
    assert.notStrictEqual(runtimeToken, 'cybershield-local-extension-token');

    // 4a. Disallowed origin -> 403 and no wildcard CORS header
    const badOriginRes = await requestJson(port, {
      method: 'GET',
      reqPath: '/api/extension/status',
      headers: { Origin: 'https://evil.example' }
    });
    assert.strictEqual(badOriginRes.status, 403);
    assert.strictEqual(badOriginRes.headers['access-control-allow-origin'], undefined);
    console.log('✓ Test 4a Passed: Disallowed origin rejected with 403 and no wildcard CORS');

    // 4b. Disallowed origin on OPTIONS preflight -> 403
    const badPreflightRes = await requestJson(port, {
      method: 'OPTIONS',
      reqPath: '/api/extension/analyze-email',
      headers: { Origin: 'http://localhost.evil.com' }
    });
    assert.strictEqual(badPreflightRes.status, 403);
    console.log('✓ Test 4b Passed: Spoofed localhost subdomain rejected on preflight with 403');

    // 4c. Hardcoded legacy dev tokens rejected with 401
    for (const badTok of ['', 'cybershield-dev-token', 'cybershield-local-extension-token']) {
      const unauthRes = await requestJson(port, {
        method: 'POST',
        reqPath: '/api/extension/analyze-email',
        headers: {
          Origin: 'chrome-extension://abcdefghijklmnop',
          'Content-Type': 'application/json',
          ...(badTok ? { 'X-CyberShield-Auth': badTok } : {})
        },
        body: { subject: 'Test' }
      });
      assert.strictEqual(unauthRes.status, 401, `Expected 401 for token '${badTok}'`);
    }
    console.log('✓ Test 4c Passed: Missing and hardcoded dev/fallback tokens rejected with 401');

    // 4d. Valid extension origin + runtime token returns expected contract
    const validRes = await requestJson(port, {
      method: 'POST',
      reqPath: '/api/extension/analyze-email',
      headers: {
        Origin: 'chrome-extension://abcdefghijklmnop',
        'Content-Type': 'application/json',
        'X-CyberShield-Auth': runtimeToken
      },
      body: {
        provider: 'GMAIL',
        subject: 'Invoice <img src=x onerror=alert(1)>',
        fromName: 'Microsoft <img src=x onerror=alert(1)>',
        fromAddress: 'billing@suspicious-mail.ru',
        body: 'Urgent payment required.',
        links: [{ text: 'https://microsoft.com', href: 'https://suspicious-mail.ru/pay' }],
        attachments: [{ name: 'doc.pdf.exe' }]
      }
    });
    assert.strictEqual(validRes.status, 200);
    assert.strictEqual(validRes.headers['access-control-allow-origin'], 'chrome-extension://abcdefghijklmnop');
    assert.strictEqual(validRes.body.success, true);
    assert.strictEqual(validRes.body.analysis.verdict, 'HIGH_RISK');
    assert.strictEqual(validRes.body.analysis.riskLevel, 'HIGH_RISK');
    assert.ok(typeof validRes.body.analysis.score === 'number');
    assert.ok(Array.isArray(validRes.body.analysis.evidence) && validRes.body.analysis.evidence.length > 0);
    assert.ok(typeof validRes.body.analysis.disclaimer === 'string');
    console.log('✓ Test 4d Passed: Valid extension request succeeded with complete analysis contract');
  } finally {
    EmailStorage.saveAnalysis = origSaveAnalysis;
    bridge.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('All extension bridge security & contract tests PASSED!');
}

runTests().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
