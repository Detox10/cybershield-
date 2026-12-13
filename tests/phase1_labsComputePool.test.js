const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { ComputePoolManager } = require('../backend/computePoolManager');
const { labsFlagsUpdateSchema, validateIpcPayload } = require('../backend/ipcValidation');
const {
  LABS_COMPUTE_POOL_KEY,
  isLabsComputeEnabled,
  evaluateComputePolicyLabsGate,
  evaluateComputeJobLabsGate,
  applyLabsComputeToggle,
} = require('../backend/labsGate');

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
  console.log('--- Phase 1.11: Labs Gate for Compute Pool Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-phase111-'));
  const dbPath = path.join(tmpRoot, 'labs.db');
  const ss = createMockSafeStorage();
  const stores = [];

  try {
    // 1. Zod Schema Test
    assert.strictEqual(validateIpcPayload(labsFlagsUpdateSchema, { computePoolEnabled: true }).ok, true);
    assert.strictEqual(validateIpcPayload(labsFlagsUpdateSchema, { computePoolEnabled: false }).ok, true);
    assert.strictEqual(validateIpcPayload(labsFlagsUpdateSchema, { computePoolEnabled: 'true' }).ok, false);
    assert.strictEqual(validateIpcPayload(labsFlagsUpdateSchema, { computePoolEnabled: 1 }).ok, false);
    assert.strictEqual(validateIpcPayload(labsFlagsUpdateSchema, {}).ok, false);
    console.log('✓ Test 1 Passed: labsFlagsUpdateSchema enforces strict boolean payload');

    // 2. Default-Off Persistence, Toggle ON/OFF Across Reopen & Anchored Policy Audit
    const s1 = new PersistenceStore({ safeStorage: ss });
    stores.push(s1);
    await s1.init(dbPath);

    const initialRaw = await s1.getSetting(LABS_COMPUTE_POOL_KEY, '0');
    assert.strictEqual(isLabsComputeEnabled(initialRaw), false, 'Labs Compute Pool must default OFF');

    const cp = new ComputePoolManager({ persistence: s1, governor: { isThrottled: false, mode: 'NORMAL' } });

    // Gate rejects enabling & job submit while Labs is OFF
    const gatePolBlocked = evaluateComputePolicyLabsGate({ labsEnabled: false, payload: { enabled: true } });
    assert.strictEqual(gatePolBlocked.allowed, false);
    assert.strictEqual(gatePolBlocked.response.status, 403);

    const gateJobBlocked = evaluateComputeJobLabsGate({ labsEnabled: false });
    assert.strictEqual(gateJobBlocked.allowed, false);
    assert.strictEqual(gateJobBlocked.response.status, 403);

    // Toggle Labs ON -> persists '1', audits LABS_COMPUTE_POOL_TOGGLED, allows Compute Pool
    let changedEvents = [];
    const onRes = await applyLabsComputeToggle({
      persistenceStore: s1,
      computePoolManager: cp,
      enabled: true,
      onChanged: (f) => changedEvents.push(f),
    });
    assert.strictEqual(onRes.ok, true);
    assert.strictEqual(onRes.computePoolEnabled, true);
    assert.strictEqual(changedEvents[0].computePoolEnabled, true);

    assert.strictEqual(evaluateComputePolicyLabsGate({ labsEnabled: true, payload: { enabled: true } }).allowed, true);
    assert.strictEqual(evaluateComputeJobLabsGate({ labsEnabled: true }).allowed, true);

    const cpEnable = cp.setPolicy({ enabled: true, paused: false });
    assert.strictEqual(cpEnable.ok, true);
    assert.strictEqual(cp.getState().policy.enabled, true);

    // Verify persistence across DB reopen
    await s1.close();
    const s2 = new PersistenceStore({ safeStorage: ss });
    stores.push(s2);
    await s2.init(dbPath);
    assert.strictEqual(isLabsComputeEnabled(await s2.getSetting(LABS_COMPUTE_POOL_KEY, '0')), true);

    // Toggle Labs back OFF -> persists '0', forces ComputePoolManager enabled=false & terminates workers, audits toggle
    const offRes = await applyLabsComputeToggle({
      persistenceStore: s2,
      computePoolManager: cp,
      enabled: false,
      onChanged: (f) => changedEvents.push(f),
    });
    assert.strictEqual(offRes.ok, true);
    assert.strictEqual(offRes.computePoolEnabled, false);
    assert.strictEqual(cp.getState().policy.enabled, false);
    assert.strictEqual(cp.getState().poolStatus, 'DISABLED');
    assert.strictEqual(isLabsComputeEnabled(await s2.getSetting(LABS_COMPUTE_POOL_KEY, '0')), false);

    const { history } = await s2.listPolicyAuditMapAndHistory(20);
    const toggleEntries = history.filter((h) => h.actionLabel === 'LABS_COMPUTE_POOL_TOGGLED');
    assert.strictEqual(toggleEntries.length, 2, 'Expected 2 LABS_COMPUTE_POOL_TOGGLED entries');
    assert.strictEqual((await s2.verifyAuditIntegrity()).ok, true, 'Anchored policy_audit must verify cleanly');
    console.log('✓ Test 2 Passed: Backend Labs gate blocks when OFF, persists across restarts, disables Compute Pool on OFF, and anchors audit logs');

    // 3. Static Wiring Invariants across main.js, preload.js, AppShell.tsx, SettingsFlow.tsx, ComputePoolView.tsx
    const root = path.join(__dirname, '..');
    const appShellSrc = fs.readFileSync(path.join(root, 'src', 'components', 'cs2', 'AppShell.tsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.join(root, 'src', 'components', 'flows', 'SettingsFlow.tsx'), 'utf8');
    const computeViewSrc = fs.readFileSync(path.join(root, 'src', 'components', 'cs2', 'ComputePoolView.tsx'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

    assert.ok(appShellSrc.includes('labsFlags.computePoolEnabled'), 'AppShell must gate Compute Pool nav/palette by labsFlags.computePoolEnabled');
    assert.ok(appShellSrc.includes('onLabsFlagsChanged'), 'AppShell must subscribe to onLabsFlagsChanged');
    assert.ok(settingsSrc.includes('labs-compute-pool-toggle'), 'SettingsFlow must expose labs-compute-pool-toggle');
    assert.ok(settingsSrc.includes('Labs (Experimental)'), 'SettingsFlow must label Labs (Experimental) honestly');
    assert.ok(computeViewSrc.includes('Labs / Experimental'), 'ComputePoolView must render Labs banner');
    assert.ok(mainSrc.includes("ipcMain.handle('settings:getLabsFlags'") && mainSrc.includes("ipcMain.handle('settings:setLabsFlags'"), 'main.js must expose settings:getLabsFlags and settings:setLabsFlags');
    console.log('✓ Test 3 Passed: Static UI and IPC wiring invariants verified');

    console.log('ALL PHASE 1.11 LABS COMPUTE POOL TESTS PASSED!');
  } finally {
    for (const st of stores) {
      await st.close().catch(() => {});
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Phase 1.11 test failure:', err);
  process.exit(1);
});
