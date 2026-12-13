const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FleetManager } = require('../backend/fleetManager');

const AGENT_SCRIPT = path.resolve(__dirname, '..', 'agent', 'cybershield-agent.js');

function createInMemoryAgentStore() {
  const rows = new Map();
  return {
    rows,
    prismaMock: {
      agent: {
        create: async ({ data }) => {
          const row = {
            id: data.id,
            hostname: data.hostname,
            osBuild: data.osBuild || null,
            credentialSecret: data.credentialSecret,
            enrolledAt: new Date(),
            lastSeenAt: new Date(),
            isActive: data.isActive !== undefined ? data.isActive : true,
            hasAdminPrivileges: Boolean(data.hasAdminPrivileges),
            latestTelemetryData: data.latestTelemetryData || null
          };
          rows.set(row.id, row);
          return { ...row };
        },
        findUnique: async ({ where }) => {
          const found = rows.get(where.id);
          return found ? { ...found } : null;
        },
        findMany: async () => Array.from(rows.values()).map((r) => ({ ...r })),
        update: async ({ where, data }) => {
          const existing = rows.get(where.id);
          if (!existing) throw new Error('Not found');
          const updated = { ...existing, ...data };
          rows.set(where.id, updated);
          return { ...updated };
        }
      }
    }
  };
}

function runAgentCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [AGENT_SCRIPT, ...args], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

async function runTests() {
  console.log('--- CyberShield Companion Agent Live E2E Pairing & Revocation Test ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-fleet-e2e-'));
  const configPath = path.join(tmpDir, 'credentials.json');
  const store = createInMemoryAgentStore();
  const manager = new FleetManager({ port: 0, host: '127.0.0.1', getPrisma: () => store.prismaMock, onlineWindowMs: 60000 });

  const startRes = await manager.startListener({ port: 0, host: '127.0.0.1' });
  assert.strictEqual(startRes.success, true);
  assert.strictEqual(startRes.protocol, 'https');
  const serverUrl = `https://127.0.0.1:${startRes.port}`;

  try {
    // 1. Generate real one-time code and enroll via CLI with TLS fingerprint pinning
    const codePayload = manager.generateEnrollmentCode({ label: 'E2E-Companion', expiresInMs: 60000 });
    const enrollRun = await runAgentCli([
      'enroll',
      '--server', serverUrl,
      '--code', codePayload.code,
      '--fingerprint', startRes.tlsFingerprint,
      '--config', configPath
    ]);
    assert.strictEqual(enrollRun.code, 0, `Enroll failed: ${enrollRun.stderr}`);
    assert.ok(fs.existsSync(configPath), 'Expected credentials file to be saved');

    const savedCreds = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.strictEqual(savedCreds.serverUrl, serverUrl);
    assert.ok(savedCreds.deviceId);
    assert.ok(savedCreds.deviceToken && savedCreds.deviceToken.length === 64);

    // Ensure full deviceToken was never printed to stdout/stderr
    const enrollOut = `${enrollRun.stdout}\n${enrollRun.stderr}`;
    assert.strictEqual(enrollOut.includes(savedCreds.deviceToken), false, 'Raw deviceToken must never appear in CLI output');
    console.log(`✓ Step 1 Passed: Companion agent enrolled cleanly (deviceId: ${savedCreds.deviceId}) with redacted token output`);

    // 2. Reusing same code fails cleanly with non-zero exit
    const badConfig = path.join(tmpDir, 'bad-credentials.json');
    const reuseRun = await runAgentCli([
      'enroll',
      '--server', serverUrl,
      '--code', codePayload.code,
      '--fingerprint', startRes.tlsFingerprint,
      '--config', badConfig
    ]);
    assert.notStrictEqual(reuseRun.code, 0);
    assert.strictEqual(fs.existsSync(badConfig), false);
    console.log('✓ Step 2 Passed: Reusing consumed enrollment code rejected by server and exited non-zero');

    // 3. Single-shot heartbeat reports real host metrics and marks device ONLINE
    const hbRun = await runAgentCli([
      'run',
      '--config', configPath,
      '--once'
    ]);
    assert.strictEqual(hbRun.code, 0, `Heartbeat run failed: ${hbRun.stderr}`);

    const devices = await manager.listDevices();
    assert.strictEqual(devices.length, 1);
    assert.strictEqual(devices[0].id, savedCreds.deviceId);
    assert.strictEqual(devices[0].status, 'ONLINE');
    assert.ok(devices[0].telemetry, 'Expected telemetry snapshot');
    assert.ok(typeof devices[0].telemetry.cpuLoadPercent === 'number' && devices[0].telemetry.cpuLoadPercent >= 0);
    assert.ok(typeof devices[0].telemetry.memUsagePercent === 'number' && devices[0].telemetry.memUsagePercent > 0);
    assert.ok(typeof devices[0].telemetry.uptimeSeconds === 'number' && devices[0].telemetry.uptimeSeconds > 0);
    console.log(`✓ Step 3 Passed: Device ONLINE with real telemetry (CPU: ${devices[0].telemetry.cpuLoadPercent}%, RAM: ${devices[0].telemetry.memUsagePercent}%)`);

    // 4. Revoke device and verify agent stops cleanly on 401
    const revokeRes = await manager.revokeDevice(savedCreds.deviceId);
    assert.strictEqual(revokeRes.success, true);

    const revokedRun = await runAgentCli([
      'run',
      '--config', configPath,
      '--once'
    ]);
    assert.strictEqual(revokedRun.code, 1);
    const revokedOut = `${revokedRun.stdout}\n${revokedRun.stderr}`;
    assert.ok(
      revokedOut.includes('Device access revoked by CyberShield host. Stopping agent.'),
      `Expected revocation stop message, got: ${revokedOut}`
    );
    console.log('✓ Step 4 Passed: Revoked agent detected 401 and stopped cleanly');

    // 5. Offline server causes clean error exit on --once
    await manager.stopListener();
    const offlineRun = await runAgentCli([
      'run',
      '--config', configPath,
      '--once'
    ]);
    assert.strictEqual(offlineRun.code, 1);
    assert.ok(`${offlineRun.stdout}\n${offlineRun.stderr}`.includes('unreachable'));
    console.log('✓ Step 5 Passed: Unreachable server handled gracefully with offline notice');
  } finally {
    await manager.stopListener();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('All Fleet E2E Pairing & Revocation tests PASSED!');
}

runTests().catch((err) => {
  console.error('Fleet E2E test failed:', err);
  process.exit(1);
});
