const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const ts = require('typescript');

const { createRelayServer } = require('../relay/node-server');
const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { SupportSignalingClient } = require('../backend/supportSignaling');
const { verifyDtlsFingerprintContinuity } = require('../backend/supportChannelBinding');
const { InputBridge, resolveInputHelperPaths } = require('../backend/inputBridge');

const HOST_DTLS =
  '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:01';
const HELPER_DTLS =
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:02';
const SWAPPED_HELPER_DTLS =
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:FF';

function makeDataOnlySdp(fp) {
  return [
    'v=0',
    'o=- 12345 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=fingerprint:sha-256 ${fp}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
  ].join('\r\n');
}

function makeMediaSdp(fp, ufrag = 'ufrag1') {
  return [
    'v=0',
    'o=- 12345 3 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=fingerprint:sha-256 ${fp}`,
    `a=ice-ufrag:${ufrag}`,
    'a=ice-pwd:supersecreticepassword1234',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'c=IN IP4 0.0.0.0',
  ].join('\r\n');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, timeoutMs = 4000, stepMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(stepMs);
  }
  return null;
}

function loadReconnectController() {
  const filePath = path.join(process.cwd(), 'src', 'lib', 'supportReconnectController.ts');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const m = new Module(filePath, module);
  m.filename = filePath;
  m.paths = Module._nodeModulePaths(path.dirname(filePath));
  m._compile(transpiled.outputText, filePath);
  return m.exports;
}

async function setupBoundApprovedRelaySession({ relayUrl, hostMgr, helperMgr, signalingOptions }) {
  const hostEvents = [];
  const helperEvents = [];
  const offH = hostMgr.onV2Event((e) => hostEvents.push(e));
  const offB = helperMgr.onV2Event((e) => helperEvents.push(e));

  const inv = await hostMgr.createCrossNetworkInvite({
    targetName: 'Host-PC',
    relayUrl,
    allowInsecureLocalRelay: true,
    scamWarningAcknowledged: true,
    signalingOptions,
  });
  assert.strictEqual(inv.ok, true);

  const join = await helperMgr.joinCrossNetworkInvite({
    inviteInput: inv.inviteLink,
    displayName: 'Helper-PC',
    allowInsecureLocalRelay: true,
    signalingOptions,
  });
  assert.strictEqual(join.ok, true);

  await waitFor(() => hostEvents.some((e) => e.event === 'peer_joined'));

  const hostSdp = makeDataOnlySdp(HOST_DTLS);
  const helperSdp = makeDataOnlySdp(HELPER_DTLS);

  await hostMgr.beginChannelBinding({ sessionId: inv.sessionId, localSdp: hostSdp });
  await helperMgr.beginChannelBinding({ sessionId: join.sessionId, localSdp: helperSdp });

  const hHelloEvt = await waitFor(() =>
    helperEvents.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
  );
  const rHelloEvt = await waitFor(() =>
    hostEvents.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
  );

  await hostMgr.processPeerHello({
    sessionId: inv.sessionId,
    remoteSdp: rHelloEvt.frame.sdp,
    hello: rHelloEvt.frame.payload.hello,
  });
  await helperMgr.processPeerHello({
    sessionId: join.sessionId,
    remoteSdp: hHelloEvt.frame.sdp,
    hello: hHelloEvt.frame.payload.hello,
  });

  const hAuthEvt = await waitFor(() =>
    helperEvents.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
  );
  const rAuthEvt = await waitFor(() =>
    hostEvents.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
  );

  const authHostRes = await hostMgr.processPeerHelloAuth({
    sessionId: inv.sessionId,
    auth: rAuthEvt.frame.payload.auth,
  });
  const authHelperRes = await helperMgr.processPeerHelloAuth({
    sessionId: join.sessionId,
    auth: hAuthEvt.frame.payload.auth,
  });
  assert.strictEqual(authHostRes.ok, true);
  assert.strictEqual(authHelperRes.ok, true);

  const appRes = await hostMgr.approveSession({
    sessionId: inv.sessionId,
    code: inv.roomId,
    targetName: 'Host-PC',
    scamWarningAcknowledged: true,
    grantedScopes: { viewOnly: true, remoteControl: true, fileTransfer: true, diagnostics: true },
  });
  assert.strictEqual(appRes.ok, true);

  await waitFor(() =>
    helperEvents.find((e) => e.event === 'signal' && e.frame?.kind === 'session_approved')
  );

  return {
    inv,
    join,
    appRes,
    hostEvents,
    helperEvents,
    cleanupListeners: () => {
      offH();
      offB();
    },
  };
}

async function testRelayResumeAndIceRestartContinuity() {
  console.log('[TEST] 1 & 2. Live relay resumeToken recovery + DTLS continuity + MITM swap abort...');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p42-'));
  const hostDir = path.join(tmpDir, 'host');
  const helperDir = path.join(tmpDir, 'helper');
  fs.mkdirSync(hostDir, { recursive: true });
  fs.mkdirSync(helperDir, { recursive: true });
  const hostDbPath = path.join(hostDir, 'host.db');
  const helperDbPath = path.join(helperDir, 'helper.db');

  const relay = createRelayServer({
    host: '127.0.0.1',
    port: 0,
    roomTtlMs: 60000,
    coturnSharedSecret: 'test-coturn-secret-0123456789abcdef',
    coturnUrls: 'turn:turn.example.test:3478?transport=udp',
  });
  const relayInfo = await relay.start();
  const relayUrl = relayInfo.url;

  const hostStore = new PersistenceStore();
  const helperStore = new PersistenceStore();
  await hostStore.init(hostDbPath);
  await helperStore.init(helperDbPath);

  const hostMgr = new RemoteSupportManager({ persistence: hostStore });
  const helperMgr = new RemoteSupportManager({ persistence: helperStore });

  try {
    // Pure DTLS continuity helper checks
    assert.strictEqual(
      verifyDtlsFingerprintContinuity({
        expectedFingerprints: [HELPER_DTLS],
        nextSdp: makeMediaSdp(HELPER_DTLS, 'newUfrag'),
      }).ok,
      true
    );
    const swapRes = verifyDtlsFingerprintContinuity({
      expectedFingerprints: [HELPER_DTLS],
      nextSdp: makeMediaSdp(SWAPPED_HELPER_DTLS, 'newUfrag'),
    });
    assert.strictEqual(swapRes.ok, false);
    assert.strictEqual(swapRes.code, 'DTLS_FINGERPRINT_CHANGED');

    // Scenario 1: Drop Host WS -> auto resume via resumeToken -> valid ICE restart offer/answer passes
    const ctx1 = await setupBoundApprovedRelaySession({
      relayUrl,
      hostMgr,
      helperMgr,
      signalingOptions: { resumeBackoffMs: [40, 80, 120], maxResumeAttempts: 3 },
    });
    const hostClient = hostMgr.activeClients.get(ctx1.inv.sessionId);
    const savedResumeToken = hostClient.resumeToken;
    assert(savedResumeToken && savedResumeToken.length >= 16);

    // Simulate sudden Wi-Fi drop via abnormal WS termination (1006)
    hostClient.ws.terminate();

    const resumedEvt = await waitFor(
      () => ctx1.hostEvents.find((e) => e.event === 'signaling-resumed'),
      4000
    );
    assert.ok(resumedEvt, 'Host signaling client must emit signaling-resumed after WS drop');

    // Send ICE restart offer (Host -> Helper) & answer (Helper -> Host) with preserved DTLS fingerprints
    const sendRestartOffer = await hostMgr.sendSignalingMessage({
      sessionId: ctx1.inv.sessionId,
      type: 'offer',
      stage: 'media',
      sdp: makeMediaSdp(HOST_DTLS, 'restartUfrag1'),
    });
    assert.strictEqual(sendRestartOffer.ok, true);

    const helperGotRestartOffer = await waitFor(() =>
      ctx1.helperEvents.find(
        (e) => e.event === 'signal' && e.frame?.type === 'offer' && String(e.frame?.sdp || '').includes('restartUfrag1')
      )
    );
    assert.ok(helperGotRestartOffer, 'Helper should receive Host ICE restart offer after relay resume');

    const sendRestartAnswer = await helperMgr.sendSignalingMessage({
      sessionId: ctx1.join.sessionId,
      type: 'answer',
      stage: 'media',
      sdp: makeMediaSdp(HELPER_DTLS, 'restartUfragAns1'),
    });
    assert.strictEqual(sendRestartAnswer.ok, true);

    const hostGotRestartAnswer = await waitFor(() =>
      ctx1.hostEvents.find(
        (e) => e.event === 'signal' && e.frame?.type === 'answer' && String(e.frame?.sdp || '').includes('restartUfragAns1')
      )
    );
    assert.ok(hostGotRestartAnswer, 'Host should accept ICE restart answer when DTLS fingerprint matches');

    // Verify anchored SQLite audit chain & zero resumeToken leakage
    if (hostStore._auditQueue) await hostStore._auditQueue.catch(() => {});
    const audits = await waitFor(async () => {
      const list = await hostStore.listRemoteSupportAudit(50);
      return list.some((a) => a.event === 'SESSION_RECONNECT_ATTEMPT') &&
        list.some((a) => a.event === 'SESSION_RECONNECTED')
        ? list
        : null;
    }, 3000);
    assert.ok(audits, 'Expected SESSION_RECONNECT_ATTEMPT and SESSION_RECONNECTED in SQLite audit');
    const rawAuditText = JSON.stringify(audits);
    assert.strictEqual(rawAuditText.includes(savedResumeToken), false, 'resumeToken must NEVER be logged to SQLite');
    if (hostStore._auditQueue) await hostStore._auditQueue.catch(() => {});
    const integrity = await hostStore.verifyAuditIntegrity();
    assert.strictEqual(integrity.valid, true);

    ctx1.cleanupListeners();
    hostMgr.stopSession({ sessionId: ctx1.inv.sessionId, allowLocalOwner: true, reason: 'Scenario 1 done' });
    helperMgr.stopSession({ sessionId: ctx1.join.sessionId, allowLocalOwner: true, reason: 'Scenario 1 done' });
    await sleep(50);

    // Scenario 2: ICE-Restart DTLS Fingerprint Swap MITM Abort
    const ctx2 = await setupBoundApprovedRelaySession({
      relayUrl,
      hostMgr,
      helperMgr,
      signalingOptions: { resumeBackoffMs: [40, 80, 120], maxResumeAttempts: 3 },
    });

    const hostSession2 = hostMgr.sessions.get(ctx2.inv.sessionId);
    const mitmResult = hostMgr._handleIncomingV2Signal(
      hostSession2,
      {
        type: 'answer',
        stage: 'media',
        sdp: makeMediaSdp(SWAPPED_HELPER_DTLS, 'evilUfrag'),
      },
      'relay'
    );
    assert.strictEqual(mitmResult.ok, false);
    assert.strictEqual(mitmResult.code, 'CHANNEL_BINDING_FAILED');
    assert.strictEqual(mitmResult.reasonCode, 'DTLS_FINGERPRINT_CHANGED');
    assert.strictEqual(hostSession2.state, 'ENDED');

    const helperAuthFailEvt = await waitFor(
      () => ctx2.helperEvents.find((e) => e.event === 'auth_fail'),
      3000
    );
    assert.ok(helperAuthFailEvt, 'Helper should receive auth_fail when Host detects DTLS swap on ICE restart');

    if (hostStore._auditQueue) await hostStore._auditQueue.catch(() => {});
    const audits2 = await waitFor(async () => {
      const list = await hostStore.listRemoteSupportAudit(50);
      return list.some((a) => a.sessionId === ctx2.inv.sessionId && a.event === 'CHANNEL_BINDING_FAILED')
        ? list
        : null;
    }, 3000);
    assert.ok(audits2, 'Expected CHANNEL_BINDING_FAILED audit row for swapped DTLS certificate');
    if (hostStore._auditQueue) await hostStore._auditQueue.catch(() => {});
    const integrity2 = await hostStore.verifyAuditIntegrity();
    assert.strictEqual(integrity2.valid, true, `Expected valid audit chain: ${JSON.stringify(integrity2)}`);
    ctx2.cleanupListeners();
  } finally {
    await hostStore.close().catch(() => {});
    await helperStore.close().catch(() => {});
    await relay.close().catch(() => {});
    await sleep(100);
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

async function testTerminalRelayCloseDoesNotRetry() {
  console.log('[TEST] 3. Terminal relay close codes (4403 / 4410) must NOT retry...');

  const client4403 = new SupportSignalingClient({
    role: 'host',
    roomId: '123456789',
    relayUrl: 'ws://127.0.0.1:18999',
    allowInsecureLocalRelay: true,
    autoResume: true,
    maxResumeAttempts: 3,
    resumeBackoffMs: [20, 40, 80],
  });
  client4403.resumeToken = 'tok-123';
  let retriesTriggered = 0;
  client4403.on('signaling-reconnecting', () => {
    retriesTriggered += 1;
  });

  client4403._maybeStartAutoResume(4403, 'ROOM_BURNED');
  client4403._maybeStartAutoResume(4410, 'ROOM_EXPIRED');
  client4403._maybeStartAutoResume(4401, 'INVALID_HOST_CAP');
  await sleep(60);
  assert.strictEqual(retriesTriggered, 0, 'Terminal close codes must trigger 0 auto-resume retries');
  await client4403.close({ sendBye: false });
}

function testReconnectStateMachine() {
  console.log('[TEST] 4. Pure reconnect state machine transitions...');

  const rc = loadReconnectController();
  let state = rc.createInitialReconnectState();
  assert.strictEqual(state.status, 'idle');

  // Brief disconnected -> connected inside 3000ms grace window -> CANCEL_GRACE (0 ICE restarts)
  let tr = rc.evaluateIceStateTransition(state, { iceConnectionState: 'disconnected', nowMs: 1000 });
  assert.strictEqual(tr.action, 'SCHEDULE_GRACE');
  assert.strictEqual(tr.state.status, 'grace_wait');
  state = tr.state;

  tr = rc.evaluateIceStateTransition(state, { iceConnectionState: 'connected', nowMs: 2200 });
  assert.strictEqual(tr.action, 'CANCEL_GRACE');
  assert.strictEqual(tr.state.status, 'recovered');
  assert.strictEqual(tr.state.attempt, 0);
  state = tr.state;

  // Persistent disconnected past 3000ms grace -> attempts 1 -> 2 -> 3 -> exhausted TEARDOWN_SESSION
  tr = rc.evaluateIceStateTransition(state, { iceConnectionState: 'disconnected', nowMs: 10000 });
  assert.strictEqual(tr.action, 'SCHEDULE_GRACE');
  state = tr.state;

  tr = rc.advanceReconnectTimer(state, 13000);
  assert.strictEqual(tr.action, 'TRIGGER_ICE_RESTART');
  assert.strictEqual(tr.state.status, 'reconnecting');
  assert.strictEqual(tr.state.attempt, 1);
  assert.ok(rc.formatReconnectBanner(tr.state).includes('attempt 1 of 3'));
  state = tr.state;

  tr = rc.advanceReconnectTimer(state, 16000);
  assert.strictEqual(tr.action, 'TRIGGER_ICE_RESTART');
  assert.strictEqual(tr.state.attempt, 2);
  state = tr.state;

  tr = rc.advanceReconnectTimer(state, 20000);
  assert.strictEqual(tr.action, 'TRIGGER_ICE_RESTART');
  assert.strictEqual(tr.state.attempt, 3);
  state = tr.state;

  tr = rc.advanceReconnectTimer(state, 25000);
  assert.strictEqual(tr.action, 'TEARDOWN_SESSION');
  assert.strictEqual(tr.state.status, 'exhausted');

  // Direct 'failed' triggers attempt 1 immediately without waiting for grace window
  const fresh = rc.createInitialReconnectState();
  const failImm = rc.evaluateIceStateTransition(fresh, { iceConnectionState: 'failed', nowMs: 50000 });
  assert.strictEqual(failImm.action, 'TRIGGER_ICE_RESTART');
  assert.strictEqual(failImm.state.status, 'reconnecting');
  assert.strictEqual(failImm.state.attempt, 1);

  // Recovering resets attempt to 0 so a second independent outage later starts at attempt 1 again
  const recov = rc.evaluateIceStateTransition(failImm.state, { iceConnectionState: 'completed', nowMs: 51500 });
  assert.strictEqual(recov.action, 'RECOVERED');
  assert.strictEqual(recov.state.attempt, 0);
  assert.strictEqual(recov.state.status, 'recovered');
}

async function testInputBridgeReleaseAllAndStaticInvariants() {
  console.log('[TEST] 5. InputBridge.releaseAll, IPC validateSender & RemoteSupportView invariants...');

  const { helperPath, hashManifestPath } = resolveInputHelperPaths({ appRoot: process.cwd() });
  const bridge = new InputBridge({
    helperPath,
    hashManifestPath,
    dryRun: true,
    coalesceIntervalMs: 500,
    heartbeatIntervalMs: 250,
    watchdogMs: 4000,
  });

  const relallAcks = [];
  bridge.on('relall_ack', (m) => relallAcks.push(m));

  try {
    const startRes = await bridge.start();
    assert.strictEqual(startRes.ok, true);
    bridge.setEpoch(4);
    await sleep(60);

    // Queue a pending coalesced move (by dispatching two moves within 500ms)
    bridge.dispatchInput({ op: 'mv', px: 10, py: 20, e: 4, s: 1 });
    const queuedMove = bridge.dispatchInput({ op: 'mv', px: 30, py: 40, e: 4, s: 2 });
    assert.strictEqual(queuedMove.coalesced, true);

    const relRes = bridge.releaseAll('ICE_RECONNECTING');
    assert.strictEqual(relRes.ok, true);
    assert.strictEqual(relRes.droppedCoalesced, 1);
    assert.strictEqual(bridge.getState().currentEpoch, 4, 'releaseAll must preserve currentEpoch');

    await waitFor(() => relallAcks.length >= 2, 1500);
    assert.ok(relallAcks.length >= 2, 'Expected helper to acknowledge relall cleanly');
  } finally {
    await bridge.shutdown().catch(() => {});
  }

  // Verify IPC security + renderer integration
  const mainSrc = fs.readFileSync(path.join(process.cwd(), 'main.js'), 'utf8');
  for (const ch of ["'support:resumeV2Signaling'", "'support:releaseAllInput'", "'support:recordReconnectEvent'"]) {
    const idx = mainSrc.indexOf(ch);
    assert.ok(idx !== -1, `Missing IPC handler ${ch}`);
    const slice = mainSrc.slice(idx, idx + 350);
    assert.ok(slice.includes('validateSender(event)'), `${ch} missing validateSender(event)`);
    assert.ok(slice.includes('validateIpcPayload('), `${ch} missing validateIpcPayload(...)`);
  }

  const viewSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'cs2', 'RemoteSupportView.tsx'), 'utf8');
  assert.ok(viewSrc.includes('@/lib/supportReconnectController'));
  assert.ok(viewSrc.includes('"reconnect-in-progress"'));
  assert.ok(viewSrc.includes('releaseAllSupportInput'));
  assert.ok(viewSrc.includes('createOffer({ iceRestart: true })'));
  assert.ok(viewSrc.includes('support-reconnect-banner'));
}

async function main() {
  await testRelayResumeAndIceRestartContinuity();
  await testTerminalRelayCloseDoesNotRetry();
  testReconnectStateMachine();
  await testInputBridgeReleaseAllAndStaticInvariants();
  console.log('ALL PHASE 4.2 ICE RESTART & RECONNECT TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
