const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { execFile } = require('child_process');

const {
  FleetManager,
  isPrivateIpv4Address,
  isAllowedBindAddress,
  listPrivateIpv4Interfaces,
  normalizeNetworkCategory,
  checkNetworkProfileSafety,
  encodeEnrollmentToken,
  decodeEnrollmentToken,
} = require('../backend/fleetManager');

const {
  decodeEnrollmentToken: agentDecodeEnrollmentToken,
  resolveReachableServerTarget,
  postWithDhcpFallback,
} = require('../agent/cybershield-agent');

const {
  fleetStartListenerSchema,
  fleetSetListenerSchema,
  fleetIdleConfigSchema,
  fleetGenerateCodeSchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');

function runAgentCli(args) {
  return new Promise((resolve) => {
    const agentPath = path.join(__dirname, '..', 'agent', 'cybershield-agent.js');
    execFile(process.execPath, [agentPath, ...args], { timeout: 15000 }, (err, stdout, stderr) => {
      resolve({
        code: err ? err.code || 1 : 0,
        stdout: stdout || '',
        stderr: stderr || '',
      });
    });
  });
}

function getUnusedLocalPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function createInMemoryAgentStore() {
  const agents = new Map();
  return {
    agents,
    prismaMock: {
      agent: {
        create: async ({ data }) => {
          agents.set(data.id, { ...data });
          return { ...data };
        },
        findMany: async () => Array.from(agents.values()),
        findUnique: async ({ where }) => {
          const item = agents.get(where.id);
          return item ? { ...item } : null;
        },
        update: async ({ where, data }) => {
          const cur = agents.get(where.id);
          if (!cur) throw new Error('Agent not found');
          const next = { ...cur, ...data };
          agents.set(where.id, next);
          return { ...next };
        },
      },
      agentCommand: {
        findMany: async () => [],
        update: async () => ({}),
      },
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTests() {
  console.log('--- Phase 1.9: Fleet Hardening Test Suite ---');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-phase19-'));

  try {
    // 1. Private IPv4 & bind-address validation + 0.0.0.0 rejection
    assert.strictEqual(isPrivateIpv4Address('10.0.0.5'), true);
    assert.strictEqual(isPrivateIpv4Address('172.16.0.1'), true);
    assert.strictEqual(isPrivateIpv4Address('172.31.255.4'), true);
    assert.strictEqual(isPrivateIpv4Address('192.168.1.42'), true);
    assert.strictEqual(isPrivateIpv4Address('172.32.0.1'), false);
    assert.strictEqual(isPrivateIpv4Address('169.254.10.20'), false);
    assert.strictEqual(isPrivateIpv4Address('8.8.8.8'), false);
    assert.strictEqual(isPrivateIpv4Address('0.0.0.0'), false);
    assert.strictEqual(isPrivateIpv4Address('::'), false);
    assert.strictEqual(isPrivateIpv4Address('127.0.0.1'), false);

    assert.strictEqual(isAllowedBindAddress('127.0.0.1'), true);
    assert.strictEqual(isAllowedBindAddress('192.168.1.25'), true);
    assert.strictEqual(isAllowedBindAddress('0.0.0.0'), false);
    assert.strictEqual(isAllowedBindAddress('::'), false);
    assert.strictEqual(isAllowedBindAddress('8.8.8.8'), false);

    const mockIfaces = () => ({
      Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1', netmask: '255.0.0.0' }],
      Apipa: [{ family: 'IPv4', internal: false, address: '169.254.9.8', netmask: '255.255.0.0' }],
      PublicMock: [{ family: 'IPv4', internal: false, address: '198.51.100.12', netmask: '255.255.255.0' }],
      WiFi: [{ family: 'IPv4', internal: false, address: '192.168.50.14', netmask: '255.255.255.0' }],
    });
    const privList = listPrivateIpv4Interfaces(mockIfaces);
    assert.strictEqual(privList.length, 1);
    assert.strictEqual(privList[0].address, '192.168.50.14');

    const auditEvents = [];
    const insecureMgr = new FleetManager({
      port: 0,
      tlsDir: path.join(tmpRoot, 'tls-insecure'),
      auditLogger: (e) => { auditEvents.push(e); },
      interfacesProvider: () => ({}),
    });

    for (const badHost of ['0.0.0.0', '::', '8.8.8.8', '169.254.1.2']) {
      const blocked = await insecureMgr.startListener({ port: 0, host: badHost });
      assert.strictEqual(blocked.success, false, `Expected ${badHost} to be rejected`);
      assert.strictEqual(blocked.code, 'INSECURE_BIND_ADDRESS');
      assert.strictEqual(blocked.running, false);
    }
    const noIface = await insecureMgr.startListener({ port: 0 });
    assert.strictEqual(noIface.success, false);
    assert.strictEqual(noIface.code, 'NO_PRIVATE_INTERFACE');
    assert(
      auditEvents.some((e) => e.actionLabel === 'FLEET_LISTENER_BLOCKED_INSECURE_BIND'),
      'Expected audit log for insecure bind attempt'
    );
    console.log('✓ Test 1 Passed: Private RFC 1918 & loopback-only bind validation blocks 0.0.0.0/::/APIPA/public IPs');

    // 2. Public Wi-Fi Guard (fail-closed)
    assert.strictEqual(normalizeNetworkCategory(0), 'Public');
    assert.strictEqual(normalizeNetworkCategory(1), 'Private');
    assert.strictEqual(normalizeNetworkCategory(2), 'DomainAuthenticated');
    assert.strictEqual(normalizeNetworkCategory('Public'), 'Public');

    const pubSafety = await checkNetworkProfileSafety(async () => ({
      ok: true,
      profiles: [{ Name: 'CoffeeShop_WiFi', InterfaceAlias: 'Wi-Fi', NetworkCategory: 0 }],
    }));
    assert.strictEqual(pubSafety.allowed, false);
    assert.strictEqual(pubSafety.status, 'PUBLIC');

    const failClosedSafety = await checkNetworkProfileSafety(async () => ({
      ok: false,
      error: 'powershell unavailable',
    }));
    assert.strictEqual(failClosedSafety.allowed, false);
    assert.strictEqual(failClosedSafety.status, 'UNKNOWN');

    const privSafety = await checkNetworkProfileSafety(async () => ({
      ok: true,
      profiles: [{ Name: 'Home_5G', InterfaceAlias: 'Wi-Fi', NetworkCategory: 1 }],
    }));
    assert.strictEqual(privSafety.allowed, true);
    assert.strictEqual(privSafety.status, 'PRIVATE');

    // Test FleetManager enforcement when profile is Public vs Private
    const pubAudit = [];
    const publicBlockedMgr = new FleetManager({
      port: 0,
      host: '127.0.0.1',
      enforceProfileOnLoopback: true,
      tlsDir: path.join(tmpRoot, 'tls-pub'),
      profileProvider: async () => ({
        ok: true,
        profiles: [{ Name: 'Airport_Free', InterfaceAlias: 'Wi-Fi', NetworkCategory: 0 }],
      }),
      auditLogger: (e) => { pubAudit.push(e); },
    });
    const pubRes = await publicBlockedMgr.startListener({ port: 0, host: '127.0.0.1' });
    assert.strictEqual(pubRes.success, false);
    assert.strictEqual(pubRes.code, 'PUBLIC_NETWORK_BLOCKED');
    assert.strictEqual(pubRes.running, false);
    assert(
      pubAudit.some((e) => e.actionLabel === 'FLEET_LISTENER_BLOCKED_PUBLIC_NETWORK'),
      'Expected FLEET_LISTENER_BLOCKED_PUBLIC_NETWORK audit event'
    );

    const domainAllowedMgr = new FleetManager({
      port: 0,
      host: '127.0.0.1',
      enforceProfileOnLoopback: true,
      tlsDir: path.join(tmpRoot, 'tls-dom'),
      profileProvider: async () => ({
        ok: true,
        profiles: [{ Name: 'CorpNet', InterfaceAlias: 'Ethernet', NetworkCategory: 'DomainAuthenticated' }],
      }),
    });
    const domRes = await domainAllowedMgr.startListener({ port: 0, host: '127.0.0.1' });
    assert.strictEqual(domRes.success, true);
    assert.strictEqual(domRes.networkProfile.status, 'DOMAIN');
    await domainAllowedMgr.stopListener('test_done');
    console.log('✓ Test 2 Passed: Public Wi-Fi guard blocks startup, logs policy_audit, and allows Private/Domain');

    // 3. Configurable Idle Auto-Off & Active Remote Support Deferral
    let supportSessionActive = true;
    const idleAudits = [];
    const statusEvents = [];
    const idleMgr = new FleetManager({
      port: 0,
      host: '127.0.0.1',
      tlsDir: path.join(tmpRoot, 'tls-idle'),
      idleAutoOffMs: 140,
      idleCheckIntervalMs: 30,
      isSupportSessionActive: () => supportSessionActive,
      auditLogger: (e) => { idleAudits.push(e); },
      onStatusChanged: (st) => { statusEvents.push(st); },
    });

    // Validate minutes clamping [5, 240]
    assert.strictEqual(idleMgr.setIdleAutoOffMinutes(1).idleAutoOffMinutes, 5);
    assert.strictEqual(idleMgr.setIdleAutoOffMinutes(999).idleAutoOffMinutes, 240);
    assert.strictEqual(idleMgr.setIdleAutoOffMinutes(45).idleAutoOffMinutes, 45);

    const idleStart = await idleMgr.startListener({ port: 0, host: '127.0.0.1' });
    assert.strictEqual(idleStart.success, true);

    // Wait longer than 140ms while supportSessionActive=true -> must stay open!
    await sleep(220);
    assert.strictEqual(idleMgr.isListening, true, 'Idle auto-off must defer while remote support is active');

    // End support session -> listener should auto-stop cleanly
    supportSessionActive = false;
    await sleep(160);
    assert.strictEqual(idleMgr.isListening, false, 'Idle auto-off must stop listener once support session ends');
    assert(
      idleAudits.some((e) => e.actionLabel === 'FLEET_LISTENER_AUTO_OFF_IDLE'),
      'Expected FLEET_LISTENER_AUTO_OFF_IDLE audit event'
    );
    assert(
      statusEvents.some((e) => e.reason === 'idle_auto_off' && e.running === false),
      'Expected listener status notification on idle auto-off'
    );
    console.log('✓ Test 3 Passed: Idle auto-off defers during active Remote Support and stops with audit trail once idle');

    // 4. Single-Token Enrollment (CSENROLL1) + Agent CLI Enroll + DHCP Hostname Fallback
    const store = createInMemoryAgentStore();
    const liveMgr = new FleetManager({
      port: 0,
      host: '127.0.0.1',
      tlsDir: path.join(tmpRoot, 'tls-live'),
      getPrisma: () => store.prismaMock,
    });
    const liveStart = await liveMgr.startListener({ port: 0, host: '127.0.0.1' });
    assert.strictEqual(liveStart.success, true);

    try {
      const codePayload = liveMgr.generateEnrollmentCode({ label: 'SingleToken-Node' });
      assert.ok(codePayload.enrollmentToken && codePayload.enrollmentToken.startsWith('CSENROLL1.'));
      assert.ok(codePayload.enrollCommand.includes(codePayload.enrollmentToken));

      const decodedServer = decodeEnrollmentToken(codePayload.enrollmentToken);
      assert.strictEqual(decodedServer.ok, true);
      assert.strictEqual(decodedServer.data.code, codePayload.code);
      assert.strictEqual(decodedServer.data.port, liveStart.port);

      const decodedAgent = agentDecodeEnrollmentToken(codePayload.enrollmentToken);
      assert.strictEqual(decodedAgent.ok, true);
      assert.strictEqual(decodedAgent.data.code, codePayload.code);

      // Corrupt/invalid token check
      assert.strictEqual(agentDecodeEnrollmentToken('BADTOKEN.abc').ok, false);
      assert.strictEqual(
        agentDecodeEnrollmentToken(
          encodeEnrollmentToken({
            v: 1,
            code: 'CS-1111-2222',
            host: 'old',
            ip: '127.0.0.1',
            port: liveStart.port,
            certFp: decodedAgent.data.certFp,
            exp: Date.now() - 5000,
          })
        ).ok,
        false
      );

      // Enroll via CLI using single CSENROLL1 token!
      // Note: token encodes preferredIp (LAN or 127.0.0.1). Re-build a loopback CSENROLL1 token targeting 127.0.0.1 so CLI hits liveMgr on loopback deterministically.
      const loopbackToken = encodeEnrollmentToken({
        v: 1,
        code: codePayload.code,
        host: os.hostname(),
        ip: '127.0.0.1',
        port: liveStart.port,
        certFp: codePayload.tlsFingerprint,
        exp: Date.now() + 60000,
      });

      const credsPath = path.join(tmpRoot, 'agent-creds.json');
      const cliEnroll = await runAgentCli(['enroll', loopbackToken, '--config', credsPath]);
      assert.strictEqual(cliEnroll.code, 0, `CLI single-token enroll failed: ${cliEnroll.stderr}`);
      assert(!cliEnroll.stdout.includes('deviceToken'), 'Must never log raw token');

      const savedCreds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
      assert.strictEqual(savedCreds.serverPort, liveStart.port);
      assert.strictEqual(savedCreds.lastKnownIp, '127.0.0.1');
      assert.ok(savedCreds.deviceId && savedCreds.deviceToken);

      const cliRun = await runAgentCli(['run', '--config', credsPath, '--once']);
      assert.strictEqual(cliRun.code, 0, `CLI run failed: ${cliRun.stderr}`);

      // Test DHCP IP-change fallback with strict TLS pinning
      const closedPort = await getUnusedLocalPort();
      const candidates = await resolveReachableServerTarget(
        {
          serverUrl: `https://10.0.0.99:${liveStart.port}`,
          serverHost: 'DESKTOP-HOST',
          lastKnownIp: '10.0.0.99',
          serverPort: liveStart.port,
        },
        {
          lookupFn: async (name) => (name === 'DESKTOP-HOST.local' ? { address: '127.0.0.1' } : { address: '10.0.0.99' }),
        }
      );
      assert.strictEqual(candidates.length, 1);
      assert.strictEqual(candidates[0].ip, '127.0.0.1');
      assert.strictEqual(candidates[0].hostName, 'DESKTOP-HOST.local');

      const dhcpAttempt = await postWithDhcpFallback(
        {
          serverUrl: `https://127.0.0.1:${closedPort}`, // closed port triggers ECONNREFUSED; note port override below won't work unless port matches liveStart.port, so simulate ECONNREFUSED on dead host via lookup
          serverHost: 'DESKTOP-HOST',
          lastKnownIp: '10.0.0.99',
          serverPort: liveStart.port,
          tlsFingerprint: savedCreds.tlsFingerprint,
        },
        '/api/fleet/heartbeat',
        { deviceId: savedCreds.deviceId, telemetry: { cpuLoadPercent: 12 } },
        { Authorization: `Bearer ${savedCreds.deviceToken}` },
        5000,
        {
          lookupFn: async (name) => (name === 'DESKTOP-HOST' ? { address: '127.0.0.1' } : null),
          postFn: async (url, reqPath, payload, headers, timeoutMs, fp) => {
            if (url === `https://127.0.0.1:${closedPort}`) {
              const err = new Error('connect ECONNREFUSED');
              err.code = 'ECONNREFUSED';
              throw err;
            }
            const { postJson } = require('../agent/cybershield-agent');
            return await postJson(url, reqPath, payload, headers, timeoutMs, fp);
          },
        }
      );
      assert.strictEqual(dhcpAttempt.res.status, 200);
      assert.strictEqual(dhcpAttempt.updatedIp, '127.0.0.1');
      assert.strictEqual(dhcpAttempt.resolvedUrl, `https://127.0.0.1:${liveStart.port}`);

      // Verify TLS pin mismatch is NEVER bypassed during DHCP fallback
      let pinRejected = false;
      try {
        await postWithDhcpFallback(
          {
            serverUrl: `https://127.0.0.1:${closedPort}`,
            serverHost: 'DESKTOP-HOST',
            lastKnownIp: '10.0.0.99',
            serverPort: liveStart.port,
            tlsFingerprint: 'A'.repeat(64),
          },
          '/api/fleet/heartbeat',
          { deviceId: savedCreds.deviceId, telemetry: {} },
          { Authorization: `Bearer ${savedCreds.deviceToken}` },
          5000,
          {
            lookupFn: async () => ({ address: '127.0.0.1' }),
            postFn: async (url, reqPath, payload, headers, timeoutMs, fp) => {
              if (url === `https://127.0.0.1:${closedPort}`) {
                const err = new Error('connect ECONNREFUSED');
                err.code = 'ECONNREFUSED';
                throw err;
              }
              const { postJson } = require('../agent/cybershield-agent');
              return await postJson(url, reqPath, payload, headers, timeoutMs, fp);
            },
          }
        );
      } catch (err) {
        pinRejected = err.code === 'TLS_PIN_MISMATCH' || String(err.message).includes('TLS_PIN_MISMATCH');
      }
      assert.strictEqual(pinRejected, true, 'Wrong TLS fingerprint must still be rejected on DHCP fallback');
      console.log('✓ Test 4 Passed: Single-token CSENROLL1 enroll + DHCP hostname fallback with strict TLS pinning');
    } finally {
      await liveMgr.stopListener('test_cleanup');
    }

    // 5. IPC Schema Validation checks
    assert.strictEqual(validateIpcPayload(fleetStartListenerSchema, { port: 18495, host: '192.168.1.5' }).ok, true);
    assert.strictEqual(validateIpcPayload(fleetStartListenerSchema, { port: 80 }).ok, false);
    assert.strictEqual(validateIpcPayload(fleetSetListenerSchema, { enabled: true }).ok, true);
    assert.strictEqual(validateIpcPayload(fleetIdleConfigSchema, { minutes: 30 }).ok, true);
    assert.strictEqual(validateIpcPayload(fleetIdleConfigSchema, { minutes: 2 }).ok, false);
    assert.strictEqual(validateIpcPayload(fleetIdleConfigSchema, { minutes: 500 }).ok, false);
    assert.strictEqual(validateIpcPayload(fleetGenerateCodeSchema, { label: 'Laptop' }).ok, true);
    console.log('✓ Test 5 Passed: Fleet IPC Zod validation schemas');

    console.log('ALL PHASE 1.9 FLEET HARDENING TESTS PASSED!');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Phase 1.9 test failure:', err);
  process.exit(1);
});
