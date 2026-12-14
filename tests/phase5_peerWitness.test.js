const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createRelayServer } = require('../relay/node-server');
const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const {
  createEphemeralIdentity,
  buildAuditWitnessTranscript,
  createAuditWitnessMessage,
  verifyAuditWitnessMessage,
} = require('../backend/supportChannelBinding');
const { renderSupportSessionReportHtml } = require('../backend/reportGenerator');

const SAMPLE_DTLS_HOST =
  'v=0\r\no=- 1001 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' +
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' +
  'a=fingerprint:sha-256 11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00\r\n';

const SAMPLE_DTLS_HELPER =
  'v=0\r\no=- 2002 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' +
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' +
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

function collectV2Events(mgr) {
  const events = [];
  const off = mgr.onV2Event((evt) => events.push(evt));
  return { events, off };
}

async function runTests() {
  console.log('[TEST] 1. Ed25519 AUDIT_WITNESS sign & verify round-trip + tamper rejection...');
  const hostId = createEphemeralIdentity();
  const helperId = createEphemeralIdentity();
  const rogueId = createEphemeralIdentity();

  const sampleHash = 'a'.repeat(64);
  const ts = '2026-12-15T00:00:00.000Z';
  const transcript = buildAuditWitnessTranscript({
    sessionId: 'sess-unit-1',
    role: 'host',
    headSeq: 4,
    headHash: sampleHash,
    eventCount: 4,
    timestamp: ts,
    pub: hostId.publicKeyDerB64Url,
  });
  assert.ok(Buffer.isBuffer(transcript));
  assert.ok(transcript.toString('utf8').startsWith('cybershield-audit-witness-v1\nsess-unit-1\nhost\n4\n'));

  const receipt = createAuditWitnessMessage({
    sessionId: 'sess-unit-1',
    role: 'host',
    headSeq: 4,
    headHash: sampleHash,
    eventCount: 4,
    timestamp: ts,
    identity: hostId,
  });
  assert.strictEqual(receipt.type, 'AUDIT_WITNESS');
  assert.strictEqual(receipt.v, 1);

  const okRes = verifyAuditWitnessMessage({
    receipt,
    expectedPeerPub: hostId.publicKeyDerB64Url,
  });
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(okRes.verified, true);
  assert.strictEqual(okRes.headSeq, 4);
  assert.strictEqual(okRes.headHash, sampleHash);
  assert.strictEqual(okRes.peerPubFp, hostId.publicKeyFp);

  // Tamper headSeq
  const badSeq = verifyAuditWitnessMessage({
    receipt: { ...receipt, headSeq: 5 },
    expectedPeerPub: hostId.publicKeyDerB64Url,
  });
  assert.strictEqual(badSeq.ok, false);
  assert.strictEqual(badSeq.code, 'INVALID_WITNESS_SIGNATURE');

  // Tamper headHash
  const badHash = verifyAuditWitnessMessage({
    receipt: { ...receipt, headHash: 'b'.repeat(64) },
    expectedPeerPub: hostId.publicKeyDerB64Url,
  });
  assert.strictEqual(badHash.ok, false);
  assert.strictEqual(badHash.code, 'INVALID_WITNESS_SIGNATURE');

  // Tamper eventCount
  const badCount = verifyAuditWitnessMessage({
    receipt: { ...receipt, eventCount: 99 },
    expectedPeerPub: hostId.publicKeyDerB64Url,
  });
  assert.strictEqual(badCount.ok, false);
  assert.strictEqual(badCount.code, 'INVALID_WITNESS_SIGNATURE');

  // Signed by rogue key instead of channel-bound peerPub
  const rogueReceipt = createAuditWitnessMessage({
    sessionId: 'sess-unit-1',
    role: 'host',
    headSeq: 4,
    headHash: sampleHash,
    eventCount: 4,
    timestamp: ts,
    identity: rogueId,
  });
  const rogueCheck = verifyAuditWitnessMessage({
    receipt: rogueReceipt,
    expectedPeerPub: hostId.publicKeyDerB64Url,
  });
  assert.strictEqual(rogueCheck.ok, false);
  assert.strictEqual(rogueCheck.code, 'WITNESS_PEER_PUB_MISMATCH');

  // Valid signature by helperId checked against wrong expectedPeerPub fails
  const wrongKeyCheck = verifyAuditWitnessMessage({
    receipt,
    expectedPeerPub: helperId.publicKeyDerB64Url,
  });
  assert.strictEqual(wrongKeyCheck.ok, false);
  assert.strictEqual(wrongKeyCheck.code, 'WITNESS_PEER_PUB_MISMATCH');

  console.log('[TEST] 2. Two-peer RemoteSupportManager witness exchange, tamper reject & report export...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p51-witness-'));
  const hostDbPath = path.join(tmpDir, 'host', 'host.db');
  const helperDbPath = path.join(tmpDir, 'helper', 'helper.db');

  const relay = createRelayServer({
    host: '127.0.0.1',
    port: 0,
    roomTtlMs: 60000,
    logger: () => {},
  });
  const relayInfo = await relay.start();

  const hostStore = new PersistenceStore();
  const helperStore = new PersistenceStore();
  await hostStore.init(hostDbPath);
  await helperStore.init(helperDbPath);

  const hostMgr = new RemoteSupportManager({ persistence: hostStore });
  const helperMgr = new RemoteSupportManager({ persistence: helperStore });
  const hostEvts = collectV2Events(hostMgr);
  const helperEvts = collectV2Events(helperMgr);

  try {
    const inv = await hostMgr.createCrossNetworkInvite({
      targetName: 'Recipient PC',
      relayUrl: relayInfo.url,
      allowInsecureLocalRelay: true,
      forceRelay: true,
      scamWarningAcknowledged: true,
      pollIntervalMs: 40,
    });
    assert.strictEqual(inv.ok, true);

    const joinRes = await helperMgr.joinCrossNetworkInvite({
      inviteInput: inv.inviteLink,
      displayName: 'Trusted Helper',
      allowInsecureLocalRelay: true,
      forceRelay: true,
      pollIntervalMs: 40,
    });
    assert.strictEqual(joinRes.ok, true);

    await waitFor(() => hostEvts.events.some((e) => e.event === 'peer_joined'));

    // Channel binding exchange (HELLO + HELLO_AUTH)
    const hBegin = await helperMgr.beginChannelBinding({
      sessionId: joinRes.sessionId,
      localSdp: SAMPLE_DTLS_HELPER,
    });
    assert.strictEqual(hBegin.ok, true);

    const hostHelloEvt = await waitFor(() =>
      hostEvts.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );
    const rBegin = await hostMgr.beginChannelBinding({
      sessionId: inv.sessionId,
      localSdp: SAMPLE_DTLS_HOST,
    });
    assert.strictEqual(rBegin.ok, true);

    const helperHelloEvt = await waitFor(() =>
      helperEvts.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_hello')
    );

    const rProcHello = await hostMgr.processPeerHello({
      sessionId: inv.sessionId,
      hello: hostHelloEvt.frame.payload.hello,
      remoteSdp: hostHelloEvt.frame.sdp,
    });
    assert.strictEqual(rProcHello.ok, true);

    const hProcHello = await helperMgr.processPeerHello({
      sessionId: joinRes.sessionId,
      hello: helperHelloEvt.frame.payload.hello,
      remoteSdp: helperHelloEvt.frame.sdp,
    });
    assert.strictEqual(hProcHello.ok, true);

    const hostAuthEvt = await waitFor(() =>
      hostEvts.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );
    const helperAuthEvt = await waitFor(() =>
      helperEvts.events.find((e) => e.event === 'signal' && e.frame?.kind === 'channel_auth')
    );

    const rAuthRes = await hostMgr.processPeerHelloAuth({
      sessionId: inv.sessionId,
      auth: hostAuthEvt.frame.payload.auth,
    });
    assert.strictEqual(rAuthRes.ok, true);

    const hAuthRes = await helperMgr.processPeerHelloAuth({
      sessionId: joinRes.sessionId,
      auth: helperAuthEvt.frame.payload.auth,
    });
    assert.strictEqual(hAuthRes.ok, true);

    // Recipient approves session
    const approveRes = hostMgr.approveSession({
      sessionId: inv.sessionId,
      code: inv.roomId,
      targetName: 'Recipient PC',
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(approveRes.ok, true);

    // Both sides create and verify cross-witness audit digests
    const hostWitnessRes = await hostMgr.createAuditWitnessReceipt(inv.sessionId);
    assert.strictEqual(hostWitnessRes.ok, true);
    assert.strictEqual(hostWitnessRes.receipt.role, 'host');
    assert.ok(hostWitnessRes.receipt.headSeq >= 1);

    const helperWitnessRes = await helperMgr.createAuditWitnessReceipt(joinRes.sessionId);
    assert.strictEqual(helperWitnessRes.ok, true);
    assert.strictEqual(helperWitnessRes.receipt.role, 'helper');
    assert.ok(helperWitnessRes.receipt.headSeq >= 1);

    const hostVerifyPeer = await hostMgr.verifyAndRecordPeerWitness(inv.sessionId, helperWitnessRes.receipt);
    assert.strictEqual(hostVerifyPeer.ok, true);
    assert.strictEqual(hostVerifyPeer.peerWitness.verified, true);
    assert.strictEqual(hostVerifyPeer.peerWitness.headHash, helperWitnessRes.receipt.headHash);

    const helperVerifyPeer = await helperMgr.verifyAndRecordPeerWitness(joinRes.sessionId, hostWitnessRes.receipt);
    assert.strictEqual(helperVerifyPeer.ok, true);
    assert.strictEqual(helperVerifyPeer.peerWitness.verified, true);
    assert.strictEqual(helperVerifyPeer.peerWitness.headHash, hostWitnessRes.receipt.headHash);

    // Verify anchored SQLite audit logs contain PEER_AUDIT_WITNESS_VERIFIED & MATCHES_ANCHOR
    const hostAuditRows = await hostStore.listRemoteSupportAudit(50);
    const hostVerifiedRow = hostAuditRows.find((r) => r.event === 'PEER_AUDIT_WITNESS_VERIFIED');
    assert.ok(hostVerifiedRow, 'Host SQLite audit log must record PEER_AUDIT_WITNESS_VERIFIED');
    assert.ok(hostVerifiedRow.reason.includes(`headHash=${helperWitnessRes.receipt.headHash}`));

    const helperAuditRows = await helperStore.listRemoteSupportAudit(50);
    const helperVerifiedRow = helperAuditRows.find((r) => r.event === 'PEER_AUDIT_WITNESS_VERIFIED');
    assert.ok(helperVerifiedRow, 'Helper SQLite audit log must record PEER_AUDIT_WITNESS_VERIFIED');
    assert.ok(helperVerifiedRow.reason.includes(`headHash=${hostWitnessRes.receipt.headHash}`));

    const hostIntegrity = await hostStore.verifyAuditIntegrity();
    assert.strictEqual(hostIntegrity.valid, true);
    assert.strictEqual(hostIntegrity.anchorStatus, 'MATCHES_ANCHOR');

    const helperIntegrity = await helperStore.verifyAuditIntegrity();
    assert.strictEqual(helperIntegrity.valid, true);
    assert.strictEqual(helperIntegrity.anchorStatus, 'MATCHES_ANCHOR');

    // Verify exportSessionAudit and renderSupportSessionReportHtml include peerWitness
    const exportedHost = hostMgr.exportSessionAudit(inv.sessionId);
    assert.strictEqual(exportedHost.ok, true);
    assert.strictEqual(exportedHost.peerWitness.verified, true);
    assert.strictEqual(exportedHost.peerWitness.headHash, helperWitnessRes.receipt.headHash);

    const htmlReport = renderSupportSessionReportHtml({
      sessions: await hostStore.listRemoteSupportSessions(10),
      auditRows: hostAuditRows,
      integrity: hostIntegrity,
    });
    assert.ok(htmlReport.includes('Verified Peer Cross-Witness Digests'));
    assert.ok(htmlReport.includes('Cross-Witnessed'));
    assert.ok(htmlReport.includes(helperWitnessRes.receipt.headHash));

    // Tampered witness must fail cleanly and log PEER_AUDIT_WITNESS_INVALID
    const tamperedWitness = { ...helperWitnessRes.receipt, headSeq: 999999 };
    const tamperRes = await hostMgr.verifyAndRecordPeerWitness(inv.sessionId, tamperedWitness);
    assert.strictEqual(tamperRes.ok, false);
    assert.strictEqual(tamperRes.status, 403);
    assert.strictEqual(tamperRes.code, 'INVALID_WITNESS_SIGNATURE');

    const postTamperRows = await hostStore.listRemoteSupportAudit(50);
    assert.ok(
      postTamperRows.some((r) => r.event === 'PEER_AUDIT_WITNESS_INVALID'),
      'Tampered witness must be logged as PEER_AUDIT_WITNESS_INVALID'
    );
    const postTamperIntegrity = await hostStore.verifyAuditIntegrity();
    assert.strictEqual(postTamperIntegrity.valid, true);
    assert.strictEqual(postTamperIntegrity.anchorStatus, 'MATCHES_ANCHOR');

    await hostMgr.stopSession({ sessionId: inv.sessionId, allowLocalOwner: true });
    await helperMgr.stopSession({ sessionId: joinRes.sessionId, allowLocalOwner: true });
  } finally {
    hostEvts.off();
    helperEvts.off();
    await hostStore.close().catch(() => {});
    await helperStore.close().catch(() => {});
    if (typeof relay.close === 'function') await relay.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('[TEST] 3. Main-process IPC validation, RemoteSupportView exchange & THREAT_MODEL invariants...');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  for (const ch of ['support:createAuditWitness', 'support:recordPeerAuditWitness']) {
    const idx = mainSrc.indexOf(`'${ch}'`);
    assert.ok(idx !== -1, `main.js must register ${ch}`);
    const slice = mainSrc.slice(idx, idx + 450);
    assert.ok(slice.includes('validateSender(event)'), `${ch} must validateSender(event)`);
    assert.ok(slice.includes('validateIpcPayload('), `${ch} must validate payload with Zod`);
  }

  const viewSrc = fs.readFileSync(path.join(__dirname, '..', 'src/components/cs2/RemoteSupportView.tsx'), 'utf8');
  assert.ok(viewSrc.includes('sendLocalAuditWitness'), 'RemoteSupportView must exchange AUDIT_WITNESS');
  assert.ok(viewSrc.includes('AUDIT_WITNESS'), 'RemoteSupportView must handle inbound AUDIT_WITNESS');
  assert.ok(viewSrc.includes('Cross-Witnessed'), 'RemoteSupportView must display Cross-Witnessed badge');

  const threatSrc = fs.readFileSync(path.join(__dirname, '..', 'docs/THREAT_MODEL.md'), 'utf8');
  assert.ok(threatSrc.includes('AUDIT_WITNESS'), 'docs/THREAT_MODEL.md must document AUDIT_WITNESS cross-witnessing');

  console.log('ALL PHASE 5.1 PEER CROSS-WITNESS AUDIT TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
