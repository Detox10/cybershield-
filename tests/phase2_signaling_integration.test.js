const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocket } = require('ws');

const { createRelayServer } = require('../relay/node-server');
const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { FleetManager } = require('../backend/fleetManager');
const { decodeInviteToken, buildInviteLink } = require('../backend/inviteToken');
const { sdpContainsMedia } = require('../backend/supportSignaling');

const SAMPLE_DTLS_HOST =
  'v=0\r\no=- 1001 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' +
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' +
  'a=fingerprint:sha-256 11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00\r\n';

const SAMPLE_DTLS_HELPER =
  'v=0\r\no=- 2002 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' +
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' +
  'a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99\r\n';

const SAMPLE_VIDEO_SDP =
  'v=0\r\no=- 3003 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' +
  'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' +
  'a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99\r\n';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(predicate, timeoutMs = 4000, stepMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicate();
    if (val) return val;
    await sleep(stepMs);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function makeWireCollector(mgr) {
  const events = [];
  const off = mgr.onV2Event((evt) => events.push(evt));
  return { events, off };
}

async function main() {
  console.log('--- CyberShield Phase 2.3 Dual-Transport Signaling & MITM Integration Tests ---');
  assert.strictEqual(sdpContainsMedia(SAMPLE_DTLS_HOST), false);
  assert.strictEqual(sdpContainsMedia(SAMPLE_VIDEO_SDP), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p23-int-'));
  const hostDbPath = path.join(tmpDir, 'host.db');
  const helperDbPath = path.join(tmpDir, 'helper.db');
  const tlsDir = path.join(tmpDir, 'tls');
  fs.mkdirSync(tlsDir, { recursive: true });

  const relayLogs = [];
  const relay = createRelayServer({
    host: '127.0.0.1',
    port: 0,
    roomTtlMs: 60000,
    coturnSharedSecret: 'test-coturn-hmac-secret-0123456789',
    coturnUrls: 'turn:turn.example.test:3478?transport=udp',
    logger: (entry) => relayLogs.push(entry),
  });
  const relayInfo = await relay.start();
  const relayUrl = relayInfo.url;

  const hostStore = new PersistenceStore();
  const helperStore = new PersistenceStore();
  await hostStore.init(hostDbPath);
  await helperStore.init(helperDbPath);

  const hostMgr = new RemoteSupportManager({ persistence: hostStore });
  const helperMgr = new RemoteSupportManager({ persistence: helperStore });

  const fleet = new FleetManager({
    host: '127.0.0.1',
    port: 0,
    tlsDir,
    useTls: true,
    remoteSupportManager: hostMgr,
  });
  await fleet.startListener({ host: '127.0.0.1', port: 0 });
  const lanPort = fleet.server.address().port;
  const certFp = fleet.getTlsFingerprint();

  try {
    // =========================================================================
    // SCENARIO 1: Link flow through live Relay + zero `k` leakage + TURN
    //             + pre-approval video block + approval + post-approval video
    // =========================================================================
    const hostWire1 = makeWireCollector(hostMgr);
    const helperWire1 = makeWireCollector(helperMgr);

    const inv1 = await hostMgr.createCrossNetworkInvite({
      targetName: 'Alice Host PC',
      relayUrl,
      allowInsecureLocalRelay: true,
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(inv1.ok, true);
    assert(inv1.inviteLink.startsWith('cybershield://join#'));
    const decoded1 = decodeInviteToken(inv1.token, { allowInsecureLocalRelay: true });
    assert.strictEqual(decoded1.ok, true);
    const secretK1 = decoded1.payload.k;
    assert(secretK1 && secretK1.length >= 16);

    const join1 = await helperMgr.joinCrossNetworkInvite({
      inviteInput: inv1.inviteLink,
      displayName: 'Bob Helper',
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(join1.ok, true);
    assert.strictEqual(join1.transport, 'relay');
    assert.strictEqual(join1.mode, 'link');
    assert.strictEqual(join1.hasSecretK, true);

    await waitFor(() => hostWire1.events.some((e) => e.event === 'peer_joined'));

    // Host & Helper initiate channel binding (data-channel SDPs + HELLO)
    const hBegin1 = await hostMgr.beginChannelBinding({ sessionId: inv1.sessionId, localSdp: SAMPLE_DTLS_HOST });
    const bBegin1 = await helperMgr.beginChannelBinding({ sessionId: join1.sessionId, localSdp: SAMPLE_DTLS_HELPER });
    assert.strictEqual(hBegin1.ok, true);
    assert.strictEqual(bBegin1.ok, true);

    const hostGotHello = await waitFor(() =>
      hostWire1.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );
    const helperGotHello = await waitFor(() =>
      helperWire1.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );

    const hHelloRes = await hostMgr.processPeerHello({
      sessionId: inv1.sessionId,
      remoteSdp: hostGotHello.frame.sdp,
      hello: hostGotHello.frame.payload.hello,
    });
    const bHelloRes = await helperMgr.processPeerHello({
      sessionId: join1.sessionId,
      remoteSdp: helperGotHello.frame.sdp,
      hello: helperGotHello.frame.payload.hello,
    });
    assert.strictEqual(hHelloRes.ok, true);
    assert.strictEqual(bHelloRes.ok, true);

    const hostGotAuth = await waitFor(() =>
      hostWire1.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );
    const helperGotAuth = await waitFor(() =>
      helperWire1.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );

    const hAuthVerify = await hostMgr.processPeerHelloAuth({
      sessionId: inv1.sessionId,
      auth: hostGotAuth.frame.payload.auth,
    });
    const bAuthVerify = await helperMgr.processPeerHelloAuth({
      sessionId: join1.sessionId,
      auth: helperGotAuth.frame.payload.auth,
    });
    assert.strictEqual(hAuthVerify.ok, true);
    assert.strictEqual(hAuthVerify.mode, 'link');
    assert.strictEqual(hAuthVerify.autoVerified, true);
    assert.strictEqual(bAuthVerify.ok, true);
    assert.strictEqual(bAuthVerify.autoVerified, true);

    // Fetch TURN credentials gated by live relay room membership
    const turnRes = await helperMgr.fetchSessionTurnCredentials({ sessionId: join1.sessionId });
    assert.strictEqual(turnRes.ok, true);
    assert(Array.isArray(turnRes.iceServers) && turnRes.iceServers.length > 0);
    assert(turnRes.iceServers[0].username && turnRes.iceServers[0].credential);

    // Pre-approval video SDP barrier:
    // 1) Outbound blocked locally on helper before approval
    const blockedOutbound = await helperMgr.sendSignalingMessage({
      sessionId: join1.sessionId,
      type: 'offer',
      sdp: SAMPLE_VIDEO_SDP,
    });
    assert.strictEqual(blockedOutbound.ok, false);
    assert.strictEqual(blockedOutbound.code, 'PRE_APPROVAL_MEDIA_BLOCKED');

    // 2) Simulated bypass injection over raw helper WS MUST be dropped on Host before approval
    const helperClient1 = helperMgr.activeClients.get(join1.sessionId);
    await helperClient1.sendSignal({ type: 'offer', sdp: SAMPLE_VIDEO_SDP });
    await waitFor(() => hostWire1.events.some((e) => e.event === 'pre_approval_media_blocked'));
    assert.strictEqual(
      hostWire1.events.some((e) => e.event === 'signal' && sdpContainsMedia(e.frame?.sdp)),
      false,
      'Host must NEVER accept media SDP before Recipient approval'
    );

    // Verify ZERO leakage of secret `k` or Ed25519 private key in wire events or relay logs
    const serializedRelayActivity = JSON.stringify({
      hostEvents: hostWire1.events,
      helperEvents: helperWire1.events,
      relayLogs,
    });
    assert.strictEqual(serializedRelayActivity.includes(secretK1), false, 'Secret k MUST NEVER appear on relay wire/logs');

    // Host approves session -> now media SDP flows cleanly
    const app1 = hostMgr.approveSession({
      code: inv1.roomId,
      targetName: 'Alice Host PC',
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(app1.ok, true);
    assert.strictEqual(app1.state, 'ACTIVE_VIEW_ONLY');

    await waitFor(() => helperMgr.sessions.get(join1.sessionId)?.state === 'ACTIVE_VIEW_ONLY');

    const mediaOfferRes = await helperMgr.sendSignalingMessage({
      sessionId: join1.sessionId,
      type: 'offer',
      stage: 'media',
      sdp: SAMPLE_VIDEO_SDP,
    });
    assert.strictEqual(mediaOfferRes.ok, true);
    await waitFor(() =>
      hostWire1.events.some((e) => e.event === 'signal' && sdpContainsMedia(e.frame?.sdp))
    );

    const iceRes = hostMgr.updateIcePath({ sessionId: inv1.sessionId, icePath: 'srflx' });
    assert.strictEqual(iceRes.ok, true);

    await waitFor(async () => {
      const rows = await hostStore.listRemoteSupportSessions(10);
      const s = rows.find((r) => r.sessionId === inv1.sessionId);
      return Boolean(s && s.icePath === 'srflx' && s.transport === 'relay' && s.peerPub);
    });

    hostWire1.off();
    helperWire1.off();
    await hostMgr.stopSession({ sessionId: inv1.sessionId, allowLocalOwner: true, reason: 'Scenario 1 done' });
    await sleep(60);
    console.log('✓ Scenario 1 Passed: Relay Link flow, zero k leak, TURN creds, pre-approval media barrier, post-approval media');

    // =========================================================================
    // SCENARIO 2: Relay MITM SDP Tampering Detection -> Immediate Abort + auth_fail
    // =========================================================================
    const hostWire2 = makeWireCollector(hostMgr);
    const helperWire2 = makeWireCollector(helperMgr);

    const inv2 = await hostMgr.createCrossNetworkInvite({
      targetName: 'Victim PC',
      relayUrl,
      allowInsecureLocalRelay: true,
      scamWarningAcknowledged: true,
    });
    const join2 = await helperMgr.joinCrossNetworkInvite({
      inviteInput: inv2.inviteLink,
      displayName: 'Good Helper',
      allowInsecureLocalRelay: true,
    });
    await waitFor(() => hostWire2.events.some((e) => e.event === 'peer_joined'));

    await hostMgr.beginChannelBinding({ sessionId: inv2.sessionId, localSdp: SAMPLE_DTLS_HOST });
    await helperMgr.beginChannelBinding({ sessionId: join2.sessionId, localSdp: SAMPLE_DTLS_HELPER });

    const hostHello2 = await waitFor(() =>
      hostWire2.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );
    const helperHello2 = await waitFor(() =>
      helperWire2.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );

    // Relay MITM swaps Helper's DTLS fingerprint inside SDP before forwarding to Host!
    const tamperedSdp = hostHello2.frame.sdp.replace('AA:BB:CC:DD', 'FF:EE:DD:CC');
    await hostMgr.processPeerHello({
      sessionId: inv2.sessionId,
      remoteSdp: tamperedSdp,
      hello: hostHello2.frame.payload.hello,
    });
    // Helper sees genuine Host SDP
    await helperMgr.processPeerHello({
      sessionId: join2.sessionId,
      remoteSdp: helperHello2.frame.sdp,
      hello: helperHello2.frame.payload.hello,
    });

    const hostGotAuth2 = await waitFor(() =>
      hostWire2.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );
    const mitmCheck = await hostMgr.processPeerHelloAuth({
      sessionId: inv2.sessionId,
      auth: hostGotAuth2.frame.payload.auth,
    });
    assert.strictEqual(mitmCheck.ok, false);
    assert.strictEqual(mitmCheck.aborted, true);
    assert.strictEqual(mitmCheck.code, 'CHANNEL_BINDING_FAILED');
    assert.strictEqual(mitmCheck.authFailSent, true);

    await waitFor(() => helperWire2.events.some((e) => e.event === 'auth_fail'));
    const hostAudit2 = hostMgr.getAuditHistory();
    assert(hostAudit2.some((a) => a.sessionId === inv2.sessionId && a.event === 'CHANNEL_BINDING_FAILED'));
    assert.strictEqual(hostMgr.sessions.get(inv2.sessionId).state, 'ENDED');

    hostWire2.off();
    helperWire2.off();
    await sleep(60);
    console.log('✓ Scenario 2 Passed: MITM SDP fingerprint tampering triggers CHANNEL_BINDING_FAILED abort + auth_fail');

    // =========================================================================
    // SCENARIO 3: 9-Digit Dictation Flow -> Same 6-Digit SAS + SAS Confirmation Gate
    // =========================================================================
    const hostWire3 = makeWireCollector(hostMgr);
    const helperWire3 = makeWireCollector(helperMgr);

    const inv3 = await hostMgr.createCrossNetworkInvite({
      targetName: 'Dictation Host',
      relayUrl,
      allowInsecureLocalRelay: true,
      scamWarningAcknowledged: true,
    });
    // Helper receives ONLY 9-digit dictation code over voice (no secret k)
    const join3 = await helperMgr.joinCrossNetworkInvite({
      inviteInput: inv3.dictationCode,
      relayUrl,
      displayName: 'Voice Caller',
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(join3.ok, true);
    assert.strictEqual(join3.mode, 'dictation');
    assert.strictEqual(join3.hasSecretK, false);
    assert.strictEqual(join3.requiresSasConfirmation, true);

    await waitFor(() => hostWire3.events.some((e) => e.event === 'peer_joined'));

    await hostMgr.beginChannelBinding({ sessionId: inv3.sessionId, localSdp: SAMPLE_DTLS_HOST });
    await helperMgr.beginChannelBinding({ sessionId: join3.sessionId, localSdp: SAMPLE_DTLS_HELPER });

    const hostHello3 = await waitFor(() =>
      hostWire3.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );
    const helperHello3 = await waitFor(() =>
      helperWire3.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );

    await hostMgr.processPeerHello({
      sessionId: inv3.sessionId,
      remoteSdp: hostHello3.frame.sdp,
      hello: hostHello3.frame.payload.hello,
    });
    await helperMgr.processPeerHello({
      sessionId: join3.sessionId,
      remoteSdp: helperHello3.frame.sdp,
      hello: helperHello3.frame.payload.hello,
    });

    const hostGotAuth3 = await waitFor(() =>
      hostWire3.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );
    const helperGotAuth3 = await waitFor(() =>
      helperWire3.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );

    const hv3 = await hostMgr.processPeerHelloAuth({ sessionId: inv3.sessionId, auth: hostGotAuth3.frame.payload.auth });
    const bv3 = await helperMgr.processPeerHelloAuth({ sessionId: join3.sessionId, auth: helperGotAuth3.frame.payload.auth });
    assert.strictEqual(hv3.ok, true);
    assert.strictEqual(bv3.ok, true);
    assert.strictEqual(hv3.mode, 'dictation');
    assert.strictEqual(hv3.requiresSasConfirmation, true);
    assert.strictEqual(hv3.sas.raw, bv3.sas.raw, 'Both peers must derive the identical 6-digit SAS');
    assert(/^[0-9]{6}$/.test(hv3.sas.raw));

    // Must fail without sasConfirmed: true
    const blockedApprove3 = hostMgr.approveSession({
      code: inv3.dictationCode,
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(blockedApprove3.ok, false);
    assert.strictEqual(blockedApprove3.code, 'SAS_CONFIRMATION_REQUIRED');

    // Succeeds when Host confirms SAS matches
    const approved3 = hostMgr.approveSession({
      code: inv3.dictationCode,
      targetName: 'Dictation Host',
      scamWarningAcknowledged: true,
      sasConfirmed: true,
    });
    assert.strictEqual(approved3.ok, true);
    assert.strictEqual(approved3.sasVerified, true);
    assert(hostMgr.getAuditHistory().some((a) => a.sessionId === inv3.sessionId && a.event === 'SAS_CONFIRMED'));

    hostWire3.off();
    helperWire3.off();
    await hostMgr.stopSession({ sessionId: inv3.sessionId, allowLocalOwner: true });
    await sleep(60);
    console.log('✓ Scenario 3 Passed: 9-digit dictation derives identical 6-digit SAS and enforces SAS confirmation gate');

    // =========================================================================
    // SCENARIO 4: Burn-After-3 on Relay & Expired Token Rejection
    // =========================================================================
    const hostWire4 = makeWireCollector(hostMgr);
    const inv4 = await hostMgr.createCrossNetworkInvite({
      targetName: 'Burn Test Host',
      relayUrl,
      allowInsecureLocalRelay: true,
      scamWarningAcknowledged: true,
    });

    // 3 brute-force hostCap join failures burn the room cleanly
    for (let i = 0; i < 3; i += 1) {
      await new Promise((resolve) => {
        const ws = new WebSocket(`${relayInfo.wsUrl}/v1/rooms/${inv4.roomId}`);
        ws.on('open', () => ws.send(JSON.stringify({ type: 'join', role: 'host', hostCap: `wrong-cap-${i}` })));
        ws.on('close', () => resolve());
        ws.on('error', () => resolve());
      });
    }
    await waitFor(() => hostWire4.events.some((e) => e.event === 'room_burned'));
    assert(hostMgr.getAuditHistory().some((a) => a.sessionId === inv4.sessionId && a.event === 'ROOM_BURNED'));

    // Expired Base32 token rejected offline before network attempt
    const expiredUri = buildInviteLink(
      {
        v: 1,
        room: '123456789',
        k: crypto.randomBytes(16).toString('base64url'),
        relay: relayInfo.wsUrl,
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      { allowInsecureLocalRelay: true, nowSec: Math.floor(Date.now() / 1000) - 120 }
    );
    const expJoin = await helperMgr.joinCrossNetworkInvite({
      inviteInput: expiredUri,
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(expJoin.ok, false);
    assert.strictEqual(expJoin.code, 'TOKEN_EXPIRED');

    hostWire4.off();
    console.log('✓ Scenario 4 Passed: Burn-after-3 room termination & expired invite token rejection');

    // =========================================================================
    // SCENARIO 5: TLS-Pinned LAN Direct, TLS_PIN_MISMATCH No-Fallback & LAN->Relay Fallback
    // =========================================================================
    // 5a: Direct TLS-pinned LAN
    const hostWire5 = makeWireCollector(hostMgr);
    const helperWire5 = makeWireCollector(helperMgr);
    const inv5 = await hostMgr.createCrossNetworkInvite({
      targetName: 'LAN Host',
      relayUrl: null, // Pure LAN!
      lanCandidates: [{ ip: '127.0.0.1', port: lanPort }],
      certFp,
      scamWarningAcknowledged: true,
      pollIntervalMs: 50,
    });
    assert.strictEqual(inv5.ok, true);
    assert.strictEqual(inv5.transport, 'lan');

    const join5 = await helperMgr.joinCrossNetworkInvite({
      inviteInput: inv5.inviteLink,
      displayName: 'LAN Helper',
      pollIntervalMs: 50,
    });
    assert.strictEqual(join5.ok, true);
    assert.strictEqual(join5.transport, 'lan');
    assert.strictEqual(join5.fallbackOccurred, false);

    await waitFor(() => hostWire5.events.some((e) => e.event === 'peer_joined' && e.transport === 'lan'));

    await hostMgr.beginChannelBinding({ sessionId: inv5.sessionId, localSdp: SAMPLE_DTLS_HOST });
    await helperMgr.beginChannelBinding({ sessionId: join5.sessionId, localSdp: SAMPLE_DTLS_HELPER });

    const hostHello5 = await waitFor(() =>
      hostWire5.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );
    const helperHello5 = await waitFor(() =>
      helperWire5.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );

    await hostMgr.processPeerHello({ sessionId: inv5.sessionId, remoteSdp: hostHello5.frame.sdp, hello: hostHello5.frame.payload.hello });
    await helperMgr.processPeerHello({ sessionId: join5.sessionId, remoteSdp: helperHello5.frame.sdp, hello: helperHello5.frame.payload.hello });

    const hostAuth5 = await waitFor(() =>
      hostWire5.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );
    const helperAuth5 = await waitFor(() =>
      helperWire5.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );

    const hv5 = await hostMgr.processPeerHelloAuth({ sessionId: inv5.sessionId, auth: hostAuth5.frame.payload.auth });
    const bv5 = await helperMgr.processPeerHelloAuth({ sessionId: join5.sessionId, auth: helperAuth5.frame.payload.auth });
    assert.strictEqual(hv5.ok, true);
    assert.strictEqual(bv5.ok, true);

    const app5 = hostMgr.approveSession({ code: inv5.roomId, targetName: 'LAN Host', scamWarningAcknowledged: true });
    assert.strictEqual(app5.ok, true);

    await waitFor(() => helperMgr.sessions.get(join5.sessionId)?.state === 'ACTIVE_VIEW_ONLY');
    await helperMgr.sendSignalingMessage({ sessionId: join5.sessionId, type: 'offer', stage: 'media', sdp: SAMPLE_VIDEO_SDP });
    await waitFor(() => hostWire5.events.some((e) => e.event === 'signal' && sdpContainsMedia(e.frame?.sdp) && e.transport === 'lan'));

    hostWire5.off();
    helperWire5.off();
    await hostMgr.stopSession({ sessionId: inv5.sessionId, allowLocalOwner: true });

    // 5b: TLS_PIN_MISMATCH must ABORT immediately and NEVER fall back to relay!
    const badFpLink = buildInviteLink(
      {
        v: 1,
        room: '987654321',
        k: crypto.randomBytes(16).toString('base64url'),
        relay: relayInfo.wsUrl,
        lan: [{ ip: '127.0.0.1', port: lanPort }],
        certFp: 'FF'.repeat(32), // Wrong TLS fingerprint!
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      { allowInsecureLocalRelay: true }
    );
    const pinFail = await helperMgr.joinCrossNetworkInvite({
      inviteInput: badFpLink,
      displayName: 'Pinned Check',
      allowInsecureLocalRelay: true,
    });
    assert.strictEqual(pinFail.ok, false);
    assert.strictEqual(pinFail.code, 'TLS_PIN_MISMATCH');
    assert.strictEqual(pinFail.aborted, true);
    assert(helperMgr.getAuditHistory().some((a) => a.event === 'TLS_PIN_MISMATCH'));

    // 5c: Unreachable LAN endpoint falls back cleanly to Relay and audits TRANSPORT_FALLBACK
    const invFallback = await hostMgr.createCrossNetworkInvite({
      targetName: 'Fallback Host',
      relayUrl,
      lanCandidates: [{ ip: '127.0.0.1', port: 1 }], // Unreachable port
      certFp,
      allowInsecureLocalRelay: true,
      scamWarningAcknowledged: true,
    });
    const joinFallback = await helperMgr.joinCrossNetworkInvite({
      inviteInput: invFallback.inviteLink,
      displayName: 'Fallback Helper',
      allowInsecureLocalRelay: true,
      lanTimeoutMs: 400,
    });
    assert.strictEqual(joinFallback.ok, true);
    assert.strictEqual(joinFallback.transport, 'relay');
    assert.strictEqual(joinFallback.fallbackOccurred, true);
    assert(helperMgr.getAuditHistory().some((a) => a.sessionId === joinFallback.sessionId && a.event === 'TRANSPORT_FALLBACK'));
    await hostMgr.stopSession({ sessionId: invFallback.sessionId, allowLocalOwner: true });

    console.log('✓ Scenario 5 Passed: TLS-pinned LAN works end-to-end, TLS_PIN_MISMATCH blocks relay fallback, unreachable LAN audits TRANSPORT_FALLBACK');
    console.log('\nALL PHASE 2.3 SIGNALING & MITM INTEGRATION TESTS PASSED.');
  } finally {
    hostMgr.clearInMemoryState();
    helperMgr.clearInMemoryState();
    await fleet.stopListener();
    await relay.close();
    await hostStore.close();
    await helperStore.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
