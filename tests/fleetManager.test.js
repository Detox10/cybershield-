const assert = require('assert');
const https = require('https');
const { FleetManager } = require('../backend/fleetManager');
const { verifyPinnedFingerprint } = require('../backend/tlsManager');

function createInMemoryAgentStore() {
  const rows = new Map();
  // Seed a local placeholder Agent row like main.js db:addTimelineEvent creates
  rows.set('local-placeholder', {
    id: 'local-placeholder',
    hostname: 'localhost',
    osBuild: 'Windows 11',
    credentialSecret: 'local',
    enrolledAt: new Date(),
    lastSeenAt: new Date(),
    isActive: true,
    hasAdminPrivileges: false,
    latestTelemetryData: null
  });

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
        findMany: async () => {
          return Array.from(rows.values()).map((r) => ({ ...r }));
        },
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

function postJson(port, reqPath, payload, headers = {}) {
  return new Promise((resolve, reject) => {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const req = https.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method: 'POST',
      rejectUnauthorized: false,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(raw),
        ...headers
      }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch (_) { parsed = data; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    req.write(raw);
    req.end();
  });
}

async function runTests() {
  console.log('--- Testing CyberShield Fleet Manager (CS-007) ---');

  const store = createInMemoryAgentStore();
  const manager = new FleetManager({ port: 0, host: '127.0.0.1', getPrisma: () => store.prismaMock, onlineWindowMs: 60000 });

  // Test 1: One-time enrollment code works once and fails on reuse
  const codeInfo = manager.generateEnrollmentCode({ label: 'Test-Laptop', expiresInMs: 60000 });
  assert.ok(/^CS-[0-9A-F]{4}-[0-9A-F]{4}$/.test(codeInfo.code), `Unexpected code format: ${codeInfo.code}`);

  const enrollRes = await manager.enrollDevice({
    code: codeInfo.code,
    hostname: 'workstation-02',
    os: 'Windows 11 Pro',
    arch: 'x64',
    agentVersion: '2.0.0'
  });
  assert.strictEqual(enrollRes.ok, true);
  assert.ok(enrollRes.deviceId);
  assert.ok(enrollRes.deviceToken && enrollRes.deviceToken.length === 64);

  const reuseRes = await manager.enrollDevice({
    code: codeInfo.code,
    hostname: 'rogue-device',
    os: 'Linux'
  });
  assert.strictEqual(reuseRes.ok, false);
  assert.strictEqual(reuseRes.status, 401);
  console.log('✓ Test 1 Passed: One-time enrollment code succeeded once and rejected reuse (401)');

  // Test 2: Device token is stored SHA-256 hashed (never plaintext)
  const storedAgent = store.rows.get(enrollRes.deviceId);
  assert.ok(storedAgent.credentialSecret.startsWith('sha256:'));
  assert.strictEqual(storedAgent.credentialSecret.includes(enrollRes.deviceToken), false);
  console.log('✓ Test 2 Passed: Device token stored strictly as SHA-256 hash');

  // Test 3: Expired enrollment code rejected
  const shortCode = manager.generateEnrollmentCode({ expiresInMs: 1000 });
  // Force expiry for deterministic test
  manager.enrollmentCodes.get(shortCode.code).expiresAt = Date.now() - 5000;
  const expiredRes = await manager.enrollDevice({ code: shortCode.code, hostname: 'late-device' });
  assert.strictEqual(expiredRes.ok, false);
  assert.strictEqual(expiredRes.status, 401);
  console.log('✓ Test 3 Passed: Expired enrollment code rejected (401)');

  // Test 4: Valid heartbeat accepted, invalid token rejected
  const hbOk = await manager.recordHeartbeat({
    deviceId: enrollRes.deviceId,
    deviceToken: enrollRes.deviceToken,
    telemetry: { cpuLoadPercent: 24.5, memUsagePercent: 52, diskUsagePercent: 41, uptimeSeconds: 3600 }
  });
  assert.strictEqual(hbOk.ok, true);
  assert.strictEqual(hbOk.status, 200);

  const hbBad = await manager.recordHeartbeat({
    deviceId: enrollRes.deviceId,
    deviceToken: '0'.repeat(64),
    telemetry: { cpuLoadPercent: 99 }
  });
  assert.strictEqual(hbBad.ok, false);
  assert.strictEqual(hbBad.status, 401);
  console.log('✓ Test 4 Passed: Authenticated heartbeat accepted and invalid token rejected (401)');

  // Test 5: listDevices() excludes local placeholder and never leaks credential hashes
  const devices = await manager.listDevices();
  assert.strictEqual(devices.length, 1);
  assert.strictEqual(devices[0].id, enrollRes.deviceId);
  assert.strictEqual(devices[0].status, 'ONLINE');
  assert.strictEqual(devices[0].telemetry.cpuLoadPercent, 24.5);
  const serialized = JSON.stringify(devices);
  assert.strictEqual(serialized.includes('credentialSecret'), false);
  assert.strictEqual(serialized.includes(storedAgent.credentialSecret), false);
  assert.strictEqual(serialized.includes(enrollRes.deviceToken), false);
  console.log('✓ Test 5 Passed: listDevices() filters local placeholder and exposes zero secrets/hashes');

  // Test 6: Revoked device immediately rejected on subsequent heartbeats
  const revRes = await manager.revokeDevice(enrollRes.deviceId);
  assert.strictEqual(revRes.success, true);
  assert.strictEqual(revRes.status, 'REVOKED');

  const hbAfterRevoke = await manager.recordHeartbeat({
    deviceId: enrollRes.deviceId,
    deviceToken: enrollRes.deviceToken,
    telemetry: { cpuLoadPercent: 10 }
  });
  assert.strictEqual(hbAfterRevoke.ok, false);
  assert.strictEqual(hbAfterRevoke.status, 401);

  const devicesAfterRevoke = await manager.listDevices();
  assert.strictEqual(devicesAfterRevoke[0].status, 'REVOKED');
  console.log('✓ Test 6 Passed: Revoked device immediately rejected (401)');

  // Test 7: Opt-in HTTP LAN receiver endpoints, 64KB body limit, and EADDRINUSE handling
  const startRes = await manager.startListener({ port: 0, host: '127.0.0.1' });
  assert.strictEqual(startRes.success, true);
  assert.strictEqual(startRes.running, true);
  assert.strictEqual(startRes.protocol, 'https');
  assert.ok(startRes.tlsFingerprint && startRes.tlsFingerprint.includes(':'));
  const listenPort = startRes.port;

  try {
    // EADDRINUSE conflict test on same port with second manager
    const conflictMgr = new FleetManager({ port: listenPort, host: '127.0.0.1', getPrisma: () => store.prismaMock });
    const conflictRes = await conflictMgr.startListener({ port: listenPort, host: '127.0.0.1' });
    assert.strictEqual(conflictRes.success, false);
    assert.ok(conflictRes.error.includes('already in use'));

    // Enroll + Heartbeat over HTTP
    const c2 = manager.generateEnrollmentCode({ label: 'HTTP-Client' });
    const httpEnroll = await postJson(listenPort, '/api/fleet/enroll', {
      code: c2.code,
      hostname: 'http-node-01',
      os: 'Ubuntu 24.04',
      arch: 'x64'
    });
    assert.strictEqual(httpEnroll.status, 200);
    assert.strictEqual(httpEnroll.body.ok, true);

    const httpHb = await postJson(listenPort, '/api/fleet/heartbeat', {
      deviceId: httpEnroll.body.deviceId,
      telemetry: { cpuLoadPercent: 12, memUsagePercent: 35, diskUsagePercent: 20 }
    }, {
      Authorization: `Bearer ${httpEnroll.body.deviceToken}`
    });
    assert.strictEqual(httpHb.status, 200);
    assert.strictEqual(httpHb.body.ok, true);

    // Oversized >64KB payload test
    const hugePayload = JSON.stringify({ pad: 'A'.repeat(70 * 1024) });
    const tooBig = await postJson(listenPort, '/api/fleet/heartbeat', hugePayload).catch((err) => ({ err }));
    if (!tooBig.err) {
      assert.strictEqual(tooBig.status, 413);
    }
    console.log('✓ Test 7 Passed: Opt-in HTTP receiver, EADDRINUSE handling, and 64 KB limit verified');
  } finally {
    await manager.stopListener();
  }

  console.log('All Fleet Manager tests PASSED!');
}

runTests().catch((err) => {
  console.error('Fleet Manager test failed:', err);
  process.exit(1);
});
