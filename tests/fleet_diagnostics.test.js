const assert = require('assert');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { FleetManager, ALLOWED_DIAGNOSTIC_ACTIONS } = require('../backend/fleetManager');

const AGENT_SCRIPT = path.resolve(__dirname, '..', 'agent', 'cybershield-agent.js');

function createInMemoryFleetStore() {
  const agents = new Map();
  const commands = new Map();

  return {
    agents,
    commands,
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
          agents.set(row.id, row);
          return { ...row };
        },
        findUnique: async ({ where }) => {
          const found = agents.get(where.id);
          return found ? { ...found } : null;
        },
        findMany: async () => Array.from(agents.values()).map((r) => ({ ...r })),
        update: async ({ where, data }) => {
          const existing = agents.get(where.id);
          if (!existing) throw new Error('Agent not found');
          const updated = { ...existing, ...data };
          agents.set(where.id, updated);
          return { ...updated };
        }
      },
      agentCommand: {
        create: async ({ data }) => {
          const row = {
            id: data.id || crypto.randomUUID(),
            agentId: data.agentId,
            command: data.command,
            status: data.status || 'PENDING',
            createdAt: new Date()
          };
          commands.set(row.id, row);
          return { ...row };
        },
        findUnique: async ({ where }) => {
          const found = commands.get(where.id);
          return found ? { ...found } : null;
        },
        findMany: async ({ where = {}, orderBy, take } = {}) => {
          let list = Array.from(commands.values()).filter((item) => {
            if (where.agentId && item.agentId !== where.agentId) return false;
            if (where.status && item.status !== where.status) return false;
            return true;
          });
          if (orderBy?.createdAt === 'asc') {
            list.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
          } else if (orderBy?.createdAt === 'desc') {
            list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
          }
          if (typeof take === 'number') list = list.slice(0, take);
          return list.map((r) => ({ ...r }));
        },
        update: async ({ where, data }) => {
          const existing = commands.get(where.id);
          if (!existing) throw new Error('Command not found');
          const updated = { ...existing, ...data };
          commands.set(where.id, updated);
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

function httpPostJson(urlString, body, token) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlString);
    const transport = target.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(body);
    const req = transport.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        ...(target.protocol === 'https:' ? { rejectUnauthorized: false } : {}),
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk.toString(); });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, body: parsed, raw });
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('--- CyberShield Allowlisted Remote Diagnostics Test Suite ---');

  assert.strictEqual(ALLOWED_DIAGNOSTIC_ACTIONS.has('COLLECT_SYSTEM_DIAGNOSTICS'), true);
  assert.strictEqual(ALLOWED_DIAGNOSTIC_ACTIONS.has('EXEC_SHELL'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-fleet-diag-'));
  const configA = path.join(tmpDir, 'device-a.json');
  const configB = path.join(tmpDir, 'device-b.json');

  const store = createInMemoryFleetStore();
  const manager = new FleetManager({ port: 0, host: '127.0.0.1', getPrisma: () => store.prismaMock, onlineWindowMs: 60000 });
  const startRes = await manager.startListener({ port: 0, host: '127.0.0.1' });
  assert.strictEqual(startRes.success, true);
  const serverUrl = `https://127.0.0.1:${startRes.port}`;

  try {
    // Enroll Device A and Device B
    const codeA = manager.generateEnrollmentCode({ label: 'Device-A' });
    const codeB = manager.generateEnrollmentCode({ label: 'Device-B' });

    const enrollA = await runAgentCli(['enroll', '--server', serverUrl, '--code', codeA.code, '--fingerprint', startRes.tlsFingerprint, '--config', configA]);
    assert.strictEqual(enrollA.code, 0, enrollA.stderr);
    const enrollB = await runAgentCli(['enroll', '--server', serverUrl, '--code', codeB.code, '--fingerprint', startRes.tlsFingerprint, '--config', configB]);
    assert.strictEqual(enrollB.code, 0, enrollB.stderr);

    const credsA = JSON.parse(fs.readFileSync(configA, 'utf8'));
    const credsB = JSON.parse(fs.readFileSync(configB, 'utf8'));

    // 1. Non-allowlisted actions rejected by FleetManager
    const badShell = await manager.requestRemoteDiagnostics({ deviceId: credsA.deviceId, action: 'EXEC_SHELL' });
    assert.strictEqual(badShell.success, false);
    assert.strictEqual(badShell.status, 400);

    const badRm = await manager.requestRemoteDiagnostics({ deviceId: credsA.deviceId, action: 'rm -rf /' });
    assert.strictEqual(badRm.success, false);
    assert.strictEqual(badRm.status, 400);
    assert.strictEqual(store.commands.size, 0);
    console.log('✓ Test 1 Passed: Non-allowlisted diagnostic actions rejected (400) with zero DB commands created');

    // 2. Queue COLLECT_SYSTEM_DIAGNOSTICS for Device A and execute via companion agent run --once
    const queueRes = await manager.requestRemoteDiagnostics({
      deviceId: credsA.deviceId,
      action: 'COLLECT_SYSTEM_DIAGNOSTICS'
    });
    assert.strictEqual(queueRes.success, true);
    assert.strictEqual(queueRes.jobStatus, 'PENDING');

    const agentRunA = await runAgentCli(['run', '--config', configA, '--once']);
    assert.strictEqual(agentRunA.code, 0, `Agent A run failed: ${agentRunA.stderr}`);

    const diagA = await manager.getDeviceDiagnostics(credsA.deviceId);
    assert.strictEqual(diagA.deviceId, credsA.deviceId);
    assert.strictEqual(diagA.latestJobStatus, 'COMPLETED');
    assert.ok(diagA.latestReport && diagA.latestReport.report, 'Expected latest completed report');
    assert.strictEqual(diagA.latestReport.commandId, queueRes.commandId);
    assert.ok(diagA.latestReport.report.cpu && diagA.latestReport.report.cpu.cores >= 1);
    assert.ok(diagA.latestReport.report.memory && diagA.latestReport.report.memory.totalBytes > 0);
    assert.ok(Array.isArray(diagA.latestReport.report.networkInterfaces));
    assert.strictEqual(diagA.history.length, 1);
    assert.strictEqual(diagA.history[0].status, 'COMPLETED');
    console.log('✓ Test 2 Passed: End-to-end queue -> heartbeat delivery -> agent collection -> COMPLETED report persisted');

    // 3. Cross-device commandId spoofing rejected (Device B trying to overwrite Device A's commandId)
    const spoofQueue = await manager.requestRemoteDiagnostics({
      deviceId: credsA.deviceId,
      action: 'COLLECT_SYSTEM_DIAGNOSTICS'
    });
    assert.strictEqual(spoofQueue.success, true);

    const spoofAttempt = await httpPostJson(
      `${serverUrl}/api/fleet/diagnostics-result`,
      {
        deviceId: credsB.deviceId,
        commandId: spoofQueue.commandId,
        status: 'COMPLETED',
        report: { hostname: 'spoofed' }
      },
      credsB.deviceToken
    );
    assert.strictEqual(spoofAttempt.status, 403);
    console.log('✓ Test 3 Passed: Cross-device commandId spoofing rejected with HTTP 403');

    // 4. Oversized >64 KB diagnostic report payload rejected with HTTP 413
    const hugeReport = { hostname: 'big', blob: 'x'.repeat(70 * 1024) };
    const oversizedAttempt = await httpPostJson(
      `${serverUrl}/api/fleet/diagnostics-result`,
      {
        deviceId: credsA.deviceId,
        commandId: spoofQueue.commandId,
        status: 'COMPLETED',
        report: hugeReport
      },
      credsA.deviceToken
    );
    assert.strictEqual(oversizedAttempt.status, 413);
    console.log('✓ Test 4 Passed: Oversized diagnostic payload (>64 KB) rejected with HTTP 413');

    // 5. Companion agent client-side defense-in-depth rejects tampered non-allowlisted commands
    const reportedResults = [];
    const rogueServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c.toString(); });
      req.on('end', () => {
        if (req.url === '/api/fleet/heartbeat') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: true,
            commands: [{ id: 'tampered-cmd-1', action: 'EXEC_SHELL' }]
          }));
          return;
        }
        if (req.url === '/api/fleet/diagnostics-result') {
          reportedResults.push(JSON.parse(raw));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise((resolve) => rogueServer.listen(0, '127.0.0.1', resolve));
    const roguePort = rogueServer.address().port;
    const rogueConfig = path.join(tmpDir, 'rogue-creds.json');
    fs.writeFileSync(
      rogueConfig,
      JSON.stringify({
        serverUrl: `http://127.0.0.1:${roguePort}`,
        deviceId: 'dev-rogue-test',
        deviceToken: 'a'.repeat(64)
      })
    );

    try {
      const rogueRun = await runAgentCli(['run', '--config', rogueConfig, '--once']);
      assert.strictEqual(rogueRun.code, 0);
      assert.strictEqual(reportedResults.length, 1);
      assert.strictEqual(reportedResults[0].commandId, 'tampered-cmd-1');
      assert.strictEqual(reportedResults[0].status, 'FAILED');
      console.log('✓ Test 5 Passed: Companion agent rejected non-allowlisted EXEC_SHELL command and reported FAILED');
    } finally {
      await new Promise((resolve) => rogueServer.close(resolve));
    }

    console.log('\nALL 5 ALLOWLISTED REMOTE DIAGNOSTIC TESTS PASSED');
  } finally {
    await manager.stopListener();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
