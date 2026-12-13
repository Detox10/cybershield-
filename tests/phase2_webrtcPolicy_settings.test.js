const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { createRelayServer } = require('../relay/node-server');
const { buildInviteLink } = require('../backend/inviteToken');
const {
  SUPPORT_DATA_CHANNELS,
  createTransferChannelSpec,
  resolveWebRtcIpPolicy,
  applyWebRtcIpPolicy,
  validateRelayUrl,
  getSupportNetworkSettings,
  saveSupportNetworkSettings,
  testRelayHealth,
  buildRtcConfiguration,
  classifyIceConnectionPath,
} = require('../backend/supportNetworkPolicy');
const cowork = require('../backend/coworkProtocol');
const {
  supportNetworkSettingsSchema,
  supportWebRtcPolicySchema,
  supportTestRelaySchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');

async function main() {
  console.log('--- CyberShield Phase 2.4 WebRTC IP Policy, Relay Settings & DataChannel Tests ---');

  // 1. WebRTC IP Policy Resolution & Mock webContents Enforcement
  assert.strictEqual(resolveWebRtcIpPolicy({ mode: 'idle', privacyRelayOnly: false }), 'default_public_interface_only');
  assert.strictEqual(resolveWebRtcIpPolicy({ mode: 'internet', privacyRelayOnly: false }), 'default_public_interface_only');
  assert.strictEqual(resolveWebRtcIpPolicy({ mode: 'lan', privacyRelayOnly: false }), 'default');
  assert.strictEqual(resolveWebRtcIpPolicy({ mode: 'privacy_relay', privacyRelayOnly: false }), 'disable_non_proxied_udp');
  assert.strictEqual(resolveWebRtcIpPolicy({ mode: 'lan', privacyRelayOnly: true }), 'disable_non_proxied_udp');

  const appliedPolicies = [];
  const mockWebContents = {
    isDestroyed: () => false,
    setWebRTCIPHandlingPolicy: (policy) => appliedPolicies.push(policy),
  };
  const ap1 = applyWebRtcIpPolicy(mockWebContents, { mode: 'idle', privacyRelayOnly: false });
  const ap2 = applyWebRtcIpPolicy(mockWebContents, { mode: 'lan', privacyRelayOnly: false });
  const ap3 = applyWebRtcIpPolicy(mockWebContents, { mode: 'lan', privacyRelayOnly: true });
  assert.deepStrictEqual(appliedPolicies, [
    'default_public_interface_only',
    'default',
    'disable_non_proxied_udp',
  ]);
  assert.strictEqual(ap1.applied, true);
  assert.strictEqual(ap2.policy, 'default');
  assert.strictEqual(ap3.policy, 'disable_non_proxied_udp');
  console.log('✓ Test 1 Passed: WebRTC IP handling policy mapping & webContents enforcement');

  // 2. Settings Persistence, Anchored Audit, Relay Kill Switch & SSRF Protection
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p24-test-'));
  const dbPath = path.join(tmpDir, 'p24.db');
  const relay = createRelayServer({ host: '127.0.0.1', port: 0, roomTtlMs: 30000 });
  const relayInfo = await relay.start();

  const store = new PersistenceStore();
  let store2 = null;
  try {
    await store.init(dbPath);

    const saved = await saveSupportNetworkSettings(store, {
      relayEnabled: true,
      relayUrl: 'wss://relay.cybershield.example/v1',
      privacyRelayOnly: true,
    });
    assert.strictEqual(saved.ok, true);
    assert.strictEqual(saved.relayEnabled, true);
    assert.strictEqual(saved.relayUrl, 'wss://relay.cybershield.example/v1');
    assert.strictEqual(saved.privacyRelayOnly, true);
    assert.strictEqual(saved.effectiveIpPolicy, 'disable_non_proxied_udp');

    // Reload across fresh PersistenceStore instance on the same SQLite DB
    store2 = new PersistenceStore();
    await store2.init(dbPath);
    const loaded = await getSupportNetworkSettings(store2);
    assert.strictEqual(loaded.relayEnabled, true);
    assert.strictEqual(loaded.relayUrl, 'wss://relay.cybershield.example/v1');
    assert.strictEqual(loaded.privacyRelayOnly, true);
    assert.strictEqual(loaded.effectiveIpPolicy, 'disable_non_proxied_udp');

    const integrity = await store2.verifyAuditIntegrity();
    assert.strictEqual(integrity.valid, true);
    assert.strictEqual(integrity.policyAudit.anchorStatus, 'MATCHES_ANCHOR');
    const auditRes = await store2.listPolicyAuditMapAndHistory(10);
    assert(auditRes.history.some((r) => r.actionLabel === 'SUPPORT_NETWORK_SETTINGS_UPDATED'));

    // Relay Kill Switch enforcement in RemoteSupportManager
    await saveSupportNetworkSettings(store2, { relayEnabled: false, relayUrl: '', privacyRelayOnly: false });
    const mgr = new RemoteSupportManager({ persistence: store2 });

    const blockedInvite = await mgr.createCrossNetworkInvite({
      targetName: 'Host PC',
      relayUrl: relayInfo.url,
      allowInsecureLocalRelay: true,
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(blockedInvite.ok, false);
    assert.strictEqual(blockedInvite.code, 'RELAY_DISABLED_BY_SETTINGS');

    const blockedDictationJoin = await mgr.joinCrossNetworkInvite({
      inviteInput: '123 456 789',
      relayUrl: relayInfo.url,
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(blockedDictationJoin.ok, false);
    assert.strictEqual(blockedDictationJoin.code, 'RELAY_DISABLED_BY_SETTINGS');

    // Pure LAN invite STILL works when relayEnabled === false
    const pureLanInvite = await mgr.createCrossNetworkInvite({
      targetName: 'Host LAN PC',
      relayUrl: null,
      lanCandidates: [{ ip: '192.168.1.25', port: 18495 }],
      certFp: 'AA'.repeat(32),
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(pureLanInvite.ok, true);
    assert.strictEqual(pureLanInvite.transport, 'lan');
    assert.strictEqual(pureLanInvite.effectiveWebRtcPolicy, 'default');
    await mgr.stopSession({ sessionId: pureLanInvite.sessionId, allowLocalOwner: true });

    // SSRF & malformed Relay URL rejections in testRelayHealth / validateRelayUrl
    assert.strictEqual(validateRelayUrl('http://relay.example.com').ok, false);
    assert.strictEqual(validateRelayUrl('ws://evil.com').ok, false);
    assert.strictEqual(validateRelayUrl('wss://user:pass@relay.example.com').code, 'CREDENTIALS_IN_URL');
    assert.strictEqual(validateRelayUrl('wss://169.254.169.254/latest/meta-data').code, 'SSRF_BLOCKED_HOST');
    assert.strictEqual(validateRelayUrl('wss://127.0.0.1:8787').code, 'SSRF_BLOCKED_HOST');
    assert.strictEqual(validateRelayUrl('wss://10.0.0.5:8787').code, 'SSRF_BLOCKED_HOST');
    assert.strictEqual(validateRelayUrl('wss://localhost:8787').code, 'SSRF_BLOCKED_HOST');

    const probeBlockedKillSwitch = await testRelayHealth(relayInfo.wsUrl, {
      relayEnabled: false,
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(probeBlockedKillSwitch.ok, false);
    assert.strictEqual(probeBlockedKillSwitch.code, 'RELAY_DISABLED_BY_SETTINGS');

    const ssrfProbe = await testRelayHealth('wss://169.254.169.254');
    assert.strictEqual(ssrfProbe.ok, false);
    assert.strictEqual(ssrfProbe.code, 'SSRF_BLOCKED_HOST');

    const liveProbe = await testRelayHealth(relayInfo.wsUrl, {
      relayEnabled: true,
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(liveProbe.ok, true);
    assert.strictEqual(liveProbe.status, 200);
    assert.strictEqual(liveProbe.version, 'v1');
    mgr.clearInMemoryState();
    console.log('✓ Test 2 Passed: Settings persistence, Kill Switch, anchored audit & SSRF-safe relay probe');

    // 3. Negotiated DataChannel Topology & getStats() Plain-Language Classifier
    assert.strictEqual(cowork.SUPPORT_DATA_CHANNELS, SUPPORT_DATA_CHANNELS);
    assert.deepStrictEqual(SUPPORT_DATA_CHANNELS.ctl, { id: 0, label: 'ctl', negotiated: true, ordered: true });
    assert.deepStrictEqual(SUPPORT_DATA_CHANNELS.ptr, { id: 1, label: 'ptr', negotiated: true, ordered: false, maxRetransmits: 0 });
    assert.deepStrictEqual(SUPPORT_DATA_CHANNELS.inp, { id: 2, label: 'inp', negotiated: true, ordered: true });
    assert.deepStrictEqual(createTransferChannelSpec(0), { id: 3, label: 'xfer-0', negotiated: true, ordered: true });
    assert.deepStrictEqual(createTransferChannelSpec(1), { id: 4, label: 'xfer-1', negotiated: true, ordered: true });

    const tsRtcPath = path.join(__dirname, '..', 'src', 'lib', 'supportRtcConfig.ts');
    const tsRtcSrc = fs.readFileSync(tsRtcPath, 'utf8');
    assert(tsRtcSrc.includes('id: 0, label: "ctl", negotiated: true, ordered: true'));
    assert(tsRtcSrc.includes('id: 1, label: "ptr", negotiated: true, ordered: false, maxRetransmits: 0'));
    assert(tsRtcSrc.includes('id: 2, label: "inp", negotiated: true, ordered: true'));

    const rtcPrivacy = buildRtcConfiguration({
      iceServers: [
        { urls: 'stun:stun.example.net:3478' },
        { urls: 'turns:turn.example.net:5349', username: 'u', credential: 'p' },
      ],
      privacyRelayOnly: true,
    });
    assert.strictEqual(rtcPrivacy.iceTransportPolicy, 'relay');
    assert.strictEqual(rtcPrivacy.iceServers.length, 1);
    assert.strictEqual(rtcPrivacy.iceServers[0].urls, 'turns:turn.example.net:5349');

    const rtcNormal = buildRtcConfiguration({
      iceServers: [{ urls: 'stun:stun.example.net:3478' }],
      privacyRelayOnly: false,
    });
    assert.strictEqual(rtcNormal.iceTransportPolicy, 'all');

    // Classifier: (a) LAN host
    const statsLan = new Map([
      ['p1', { id: 'p1', type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l1', remoteCandidateId: 'r1' }],
      ['l1', { id: 'l1', type: 'local-candidate', candidateType: 'host', address: '192.168.1.10' }],
      ['r1', { id: 'r1', type: 'remote-candidate', candidateType: 'host', address: '192.168.1.20' }],
    ]);
    assert.strictEqual(classifyIceConnectionPath(statsLan).path, 'direct-lan');
    assert.strictEqual(classifyIceConnectionPath(statsLan).label, 'Direct (same network)');

    // Classifier: (b) internet srflx
    const statsInet = new Map([
      ['p2', { id: 'p2', type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l2', remoteCandidateId: 'r2' }],
      ['l2', { id: 'l2', type: 'local-candidate', candidateType: 'srflx', address: '203.0.113.5' }],
      ['r2', { id: 'r2', type: 'remote-candidate', candidateType: 'srflx', address: '198.51.100.8' }],
    ]);
    assert.strictEqual(classifyIceConnectionPath(statsInet).path, 'direct-internet');
    assert.strictEqual(classifyIceConnectionPath(statsInet).label, 'Direct (internet)');

    // Classifier: (c) TURN relay
    const statsRelay = new Map([
      ['p3', { id: 'p3', type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l3', remoteCandidateId: 'r3' }],
      ['l3', { id: 'l3', type: 'local-candidate', candidateType: 'relay', address: '198.51.100.250' }],
      ['r3', { id: 'r3', type: 'remote-candidate', candidateType: 'srflx', address: '203.0.113.9' }],
    ]);
    assert.strictEqual(classifyIceConnectionPath(statsRelay).path, 'relayed');
    assert.strictEqual(classifyIceConnectionPath(statsRelay).label, 'Relayed');

    // Classifier: (d) connecting / empty
    assert.strictEqual(classifyIceConnectionPath(new Map()).path, 'connecting');
    assert.strictEqual(classifyIceConnectionPath(new Map()).label, 'Connecting…');
    console.log('✓ Test 3 Passed: Negotiated DataChannels, RTC config & getStats() plain-language classifier');

    // 4. Zod Schemas & Static main.js Security Wiring Checks
    assert.strictEqual(validateIpcPayload(supportNetworkSettingsSchema, { relayEnabled: 'yes' }).ok, false);
    assert.strictEqual(validateIpcPayload(supportNetworkSettingsSchema, { relayEnabled: false, privacyRelayOnly: true }).ok, true);
    assert.strictEqual(validateIpcPayload(supportWebRtcPolicySchema, { mode: 'open' }).ok, false);
    assert.strictEqual(validateIpcPayload(supportWebRtcPolicySchema, { mode: 'privacy_relay' }).ok, true);
    assert.strictEqual(validateIpcPayload(supportTestRelaySchema, { relayUrl: 'x'.repeat(300) }).ok, false);
    assert.strictEqual(validateIpcPayload(supportTestRelaySchema, { relayUrl: 'wss://relay.example.com' }).ok, true);

    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert(mainSrc.includes('mainWindow.webContents.setWebRTCIPHandlingPolicy'));
    for (const ch of [
      'support:getNetworkSettings',
      'support:setNetworkSettings',
      'support:setWebRtcPolicy',
      'support:testRelayHealth',
    ]) {
      assert(mainSrc.includes(`ipcMain.handle('${ch}'`), `Missing IPC handler ${ch}`);
    }
    console.log('✓ Test 4 Passed: Zod schemas & static main.js WebRTC IP policy invariants verified');
    console.log('\nALL PHASE 2.4 WEBRTC POLICY, SETTINGS & DATACHANNEL TESTS PASSED!');
  } finally {
    await store.close().catch(() => {});
    if (store2) await store2.close().catch(() => {});
    await relay.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
