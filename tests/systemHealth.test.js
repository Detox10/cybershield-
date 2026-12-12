const assert = require('assert');
const { getSystemHealthMap, sanitizeErrorMessage } = require('../backend/systemHealth');

async function runTests() {
  console.log('--- Testing CyberShield System Health Map Collector ---');

  const healthyPrismaMock = {
    $queryRawUnsafe: async () => [{ '1': 1 }],
    scannedFileRecord: { count: async () => 3 },
    incident: { count: async () => 1 },
    emailAnalysis: { count: async () => 2 }
  };

  const healthyGovernorMock = {
    getStatus: () => ({
      mode: 'NORMAL',
      isThrottled: false,
      isProcessThrottled: false,
      systemLoadWarning: false,
      throttleReason: '',
      cpuThreshold: 70,
      systemCpuPercent: 18,
      processCpuPercent: 1.5,
      activeScans: 0,
      maxConcurrentScans: 2
    })
  };

  const healthyDiagnosticsMock = () => ({
    score: 100,
    defender: { status: 'ENABLED', enabled: true, realTime: true },
    firewall: { status: 'ENABLED', profiles: [] },
    secureBoot: { status: 'ENABLED', enabled: true },
    findings: [],
    timestamp: new Date().toISOString()
  });

  const healthyStatsMock = async () => ({
    telemetryStatus: 'LIVE',
    cpu: { loadPercent: 18, cores: 8 },
    memory: { usagePercent: 45 }
  });

  // Test 1: Healthy state across all 8 subsystems
  {
    const map = await getSystemHealthMap({
      getStats: healthyStatsMock,
      resourceGovernor: healthyGovernorMock,
      getLastDiagnostics: healthyDiagnosticsMock,
      getPrisma: () => healthyPrismaMock,
      extensionBridge: {
        port: 18492,
        authToken: 'a'.repeat(48),
        server: { listening: true }
      },
      checkMailparser: () => true
    });

    assert.strictEqual(map.nodes.length, 8, 'Must report 8 subsystem nodes');
    assert.strictEqual(map.edges.length, 8, 'Must report 8 dependency edges');
    assert.strictEqual(map.summary.total, 8);
    assert.strictEqual(map.summary.healthy, 8);
    assert.ok(map.edges.every(e => e.status === 'HEALTHY'));
    const bridgeNode = map.nodes.find(n => n.id === 'extension-bridge');
    assert.strictEqual(bridgeNode.metrics.tokenPaired, true);
    assert.strictEqual(JSON.stringify(map).includes('a'.repeat(48)), false, 'Raw auth token must never appear in health map');
    console.log('✓ Test 1 Passed: All 8 nodes and 8 edges reported HEALTHY without exposing secrets');
  }

  // Test 2: Disconnected Extension Bridge & Unrun Diagnostics never report HEALTHY
  {
    const map = await getSystemHealthMap({
      getStats: healthyStatsMock,
      resourceGovernor: healthyGovernorMock,
      getLastDiagnostics: () => null,
      getPrisma: () => healthyPrismaMock,
      extensionBridge: {
        port: 18492,
        authToken: '',
        server: null
      },
      checkMailparser: () => true
    });

    const bridge = map.nodes.find(n => n.id === 'extension-bridge');
    const diag = map.nodes.find(n => n.id === 'diagnostics-engine');
    const extEdge = map.edges.find(e => e.id === 'e-ext-email');

    assert.strictEqual(bridge.status, 'DISCONNECTED');
    assert.strictEqual(diag.status, 'NOT_CONFIGURED');
    assert.strictEqual(extEdge.status, 'FAILED');
    assert.strictEqual(map.summary.disconnected, 1);
    assert.strictEqual(map.summary.notConfigured, 1);
    console.log('✓ Test 2 Passed: Disconnected bridge -> DISCONNECTED and unrun diagnostics -> NOT_CONFIGURED');
  }

  // Test 3: Failing SQLite DB propagates FAILED/DEGRADED & sanitizes local file paths
  {
    const map = await getSystemHealthMap({
      getStats: healthyStatsMock,
      resourceGovernor: healthyGovernorMock,
      getLastDiagnostics: healthyDiagnosticsMock,
      getPrisma: () => ({
        $queryRawUnsafe: async () => {
          throw new Error('SQLITE_CANTOPEN: C:\\Users\\bawan\\AppData\\Roaming\\cybershield\\cybershield.db');
        }
      }),
      extensionBridge: {
        port: 18492,
        authToken: 'b'.repeat(48),
        server: { listening: true }
      },
      checkMailparser: () => true
    });

    const dbNode = map.nodes.find(n => n.id === 'sqlite-db');
    const emailNode = map.nodes.find(n => n.id === 'email-engine');
    const ipcNode = map.nodes.find(n => n.id === 'electron-ipc');
    const dbEdge = map.edges.find(e => e.id === 'e-ipc-db');

    assert.strictEqual(dbNode.status, 'FAILED');
    assert.strictEqual(dbNode.lastError.includes('C:\\Users'), false, 'File path must be sanitized from lastError');
    assert.strictEqual(dbNode.lastError.includes('[LOCAL_PATH]'), true);
    assert.strictEqual(emailNode.status, 'DEGRADED');
    assert.strictEqual(ipcNode.status, 'DEGRADED');
    assert.strictEqual(dbEdge.status, 'FAILED');
    assert.strictEqual(map.summary.failed, 1);
    console.log('✓ Test 3 Passed: SQLite failure marks sqlite-db FAILED, degrades dependents, and sanitizes paths');
  }

  // Test 4: Error sanitizer redacts Bearer tokens
  {
    const sanitized = sanitizeErrorMessage(new Error('Auth failed for Bearer secret_token_123 at D:\\secret\\path.db'));
    assert.strictEqual(sanitized.includes('secret_token_123'), false);
    assert.strictEqual(sanitized.includes('D:\\secret'), false);
    console.log('✓ Test 4 Passed: sanitizeErrorMessage redacts tokens and local paths');
  }

  console.log('All system health map tests PASSED!');
}

runTests().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
