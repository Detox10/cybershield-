const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { extractInlineScriptHashes } = require('../scripts/generate_csp_hashes');
const { SecurityStore } = require('../backend/securityStore');
const { UpdateManager } = require('../backend/updateManager');
const {
  filePathSchema,
  blockIpSchema,
  killProcessSchema,
  allowlistSchema,
  remoteSupportRequestSchema,
  backupPassphraseSchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');

async function runTests() {
  console.log('--- CyberShield Prompt 5 Security Hardening & CSP Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-prompt5-sec-'));

  try {
    // 1. Hash-based CSP generator & main.js strict script-src enforcement
    const sampleOut = path.join(tmpRoot, 'out');
    fs.mkdirSync(sampleOut, { recursive: true });
    fs.writeFileSync(
      path.join(sampleOut, 'index.html'),
      '<html><head><script src="/_next/static/chunk.js"></script><script>window.__BOOT=1;</script></head><body></body></html>',
      'utf8'
    );
    const extracted = extractInlineScriptHashes(sampleOut);
    assert.strictEqual(extracted.count, 1);
    assert.ok(/^'sha256-[A-Za-z0-9+/=]+'$/.test(extracted.hashes[0]));

    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(/sandbox:\s*true/.test(mainSrc), 'BrowserWindow MUST enforce sandbox: true');
    assert.ok(/webSecurity:\s*true/.test(mainSrc), 'BrowserWindow MUST enforce webSecurity: true');
    assert.ok(/contextIsolation:\s*true/.test(mainSrc), 'BrowserWindow MUST enforce contextIsolation: true');
    assert.ok(/nodeIntegration:\s*false/.test(mainSrc), 'BrowserWindow MUST enforce nodeIntegration: false');
    assert.ok(/setWindowOpenHandler/.test(mainSrc), 'main.js MUST deny popup windows');
    assert.ok(/will-navigate/.test(mainSrc), 'main.js MUST block unauthorized navigation');
    assert.ok(/csp-hashes\.json/.test(mainSrc), 'main.js MUST load build-generated CSP hashes');
    assert.strictEqual(
      /script-src[^;\n]*'unsafe-inline'/.test(mainSrc) || /script-src[^;\n]*'unsafe-eval'/.test(mainSrc),
      false,
      "script-src MUST NOT allow 'unsafe-inline' or 'unsafe-eval'"
    );

    const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
    assert.strictEqual(
      /require\(['"](fs|path|os|child_process|http|https|crypto)['"]\)/.test(preloadSrc),
      false,
      'Sandboxed preload.js MUST NOT require Node core modules'
    );
    console.log('✓ Test 1 Passed: Hash-based CSP, BrowserWindow sandbox:true, navigation guard, and preload verified');

    // 2. IPC Zod Schema Validation
    assert.strictEqual(validateIpcPayload(filePathSchema, '').ok, false);
    assert.strictEqual(validateIpcPayload(filePathSchema, 'C:\\temp\\sample.exe').ok, true);
    assert.strictEqual(validateIpcPayload(blockIpSchema, { ip: 'not-an-ip; calc' }).ok, false);
    assert.strictEqual(validateIpcPayload(blockIpSchema, { ip: '203.0.113.10' }).ok, true);
    assert.strictEqual(validateIpcPayload(killProcessSchema, { pid: 4 }).ok, false);
    assert.strictEqual(validateIpcPayload(killProcessSchema, { pid: 1234 }).ok, true);
    assert.strictEqual(validateIpcPayload(allowlistSchema, { kind: 'ARBITRARY', value: 'x' }).ok, false);
    assert.strictEqual(validateIpcPayload(allowlistSchema, { kind: 'HASH', value: 'abc123' }).ok, true);
    assert.strictEqual(
      validateIpcPayload(remoteSupportRequestSchema, { baseUrl: 'https://192.168.1.5:18495', endpoint: '/api/etc/passwd' }).ok,
      false
    );
    assert.strictEqual(
      validateIpcPayload(remoteSupportRequestSchema, { baseUrl: 'https://192.168.1.5:18495', endpoint: '/api/support/inspect' }).ok,
      true
    );
    assert.strictEqual(validateIpcPayload(backupPassphraseSchema, '123').ok, false);
    assert.strictEqual(validateIpcPayload(backupPassphraseSchema, 'strong-passphrase-99').ok, true);
    console.log('✓ Test 2 Passed: Zod IPC schema validators rejected malformed/unsafe payloads cleanly');

    // 3. API Keys Encrypted At Rest (VirusTotal, Gemini, OpenAI, HIBP, TURN)
    const secDir = path.join(tmpRoot, 'sec');
    const secStore = new SecurityStore(secDir);
    const secrets = {
      virustotal: 'vt_secret_key_99887766',
      gemini: 'gemini_secret_key_55443322',
      openai: 'sk-openai-secret-11223344',
      hibp: 'hibp_secret_key_776655',
      turn: 'turn_hmac_secret_889900',
    };

    for (const [provider, val] of Object.entries(secrets)) {
      const saved = secStore.saveApiKey(provider, val);
      assert.strictEqual(saved.ok, true, `Failed saving ${provider} key`);
    }

    const keystoreDiskRaw = fs.readFileSync(path.join(secDir, 'api_keystore.json'), 'utf8');
    for (const [provider, val] of Object.entries(secrets)) {
      assert.strictEqual(
        keystoreDiskRaw.includes(val),
        false,
        `Plaintext ${provider} secret MUST NOT appear on disk in api_keystore.json`
      );
      assert.strictEqual(secStore.getDecryptedApiKey(provider), val);
    }
    console.log('✓ Test 3 Passed: VirusTotal, Gemini, OpenAI, HIBP & TURN secrets encrypted cleanly on disk');

    // 4. Honest Unsigned Auto-Update Guard
    const upd = new UpdateManager({ isPackaged: false });
    const updStatus = await upd.getStatus();
    assert.strictEqual(updStatus.autoUpdateEnabled, false);
    assert.ok(/Auto-update disabled/i.test(updStatus.notice));
    console.log('✓ Test 4 Passed: UpdateManager disables auto-update cleanly on unsigned/dev builds');

    // 5. Dead Legacy & Fake RBAC Purge Verification
    const removedLegacyPaths = [
      'src/app/admin/page.tsx',
      'src/components/admin/RolePermissionsMatrix.tsx',
      'src/components/modals/SandboxDetonationModal.tsx',
      'src/components/modals/ControlPanelModal.tsx',
      'src/components/modals/ForensicsModal.tsx',
      'src/components/flows/ZeroTrustRulesFlow.tsx',
      'src/components/crm/LuxuryDarkDashboard.tsx',
    ];
    for (const rel of removedLegacyPaths) {
      assert.strictEqual(
        fs.existsSync(path.join(__dirname, '..', rel)),
        false,
        `Legacy dead file should be deleted: ${rel}`
      );
    }
    const pageSrc = fs.readFileSync(path.join(__dirname, '..', 'src/app/page.tsx'), 'utf8');
    assert.ok(
      pageSrc.includes('CyberShield needs the desktop app for system access'),
      'page.tsx MUST include the browser-only guard message'
    );
    console.log('✓ Test 5 Passed: Fake admin RBAC & dead legacy modules purged; browser-only guard verified');

    console.log('\nALL 5 PROMPT 5 SECURITY HARDENING TESTS PASSED');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('PROMPT 5 TEST FAILED:', err);
  process.exit(1);
});
