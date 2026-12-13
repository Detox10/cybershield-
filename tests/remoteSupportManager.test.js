const assert = require('assert');
const https = require('https');
const { FleetManager } = require('../backend/fleetManager');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');

function httpRequest(urlString, { method = 'POST', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlString);
    const payload = body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const req = https.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method,
        rejectUnauthorized: false,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk.toString(); });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('--- CyberShield Consent-Based Remote Support Test Suite ---');

  const supportMgr = new RemoteSupportManager();
  const fleetMgr = new FleetManager({
    port: 0,
    host: '127.0.0.1',
    getPrisma: () => null,
    remoteSupportManager: supportMgr
  });

  const startRes = await fleetMgr.startListener({ port: 0, host: '127.0.0.1' });
  assert.strictEqual(startRes.success, true);
  const baseUrl = `https://127.0.0.1:${startRes.port}`;

  try {
    // 1. Create invite and verify AWAITING_APPROVAL consent gate blocks all signaling
    const invite = supportMgr.createInvite({
      operatorName: 'Alice (SecOps)',
      expiresInMs: 60000,
      scamWarningAcknowledged: true,
    });
    assert.strictEqual(invite.ok, true);
    assert.strictEqual(invite.helperIdentityVerified, false);
    assert.ok(invite.code.startsWith('SUP-'));
    assert.strictEqual(invite.state, 'AWAITING_APPROVAL');
    assert.strictEqual(invite.viewOnly, true);
    assert.strictEqual(invite.remoteControlAllowed, false);
    assert.ok(invite.hostToken && invite.hostToken.length === 64);

    const preOffer = supportMgr.postSignal({
      sessionId: invite.sessionId,
      token: invite.hostToken,
      type: 'offer',
      payload: { type: 'offer', sdp: 'v=0...' }
    });
    assert.strictEqual(preOffer.ok, false);
    assert.strictEqual(preOffer.status, 403);

    const prePoll = await httpRequest(`${baseUrl}/api/support/poll`, {
      body: { sessionId: invite.sessionId, sinceIndex: 0 },
      headers: { Authorization: `Bearer ${invite.hostToken}` }
    });
    assert.strictEqual(prePoll.status, 403);
    console.log('✓ Test 1 Passed: Pre-approval signaling (postSignal & pollSignals) strictly blocked with HTTP 403');

    // 2. Inspect invite reveals helper metadata without consuming code or leaking hostToken
    const inspected = await httpRequest(`${baseUrl}/api/support/inspect`, {
      body: { code: invite.code }
    });
    assert.strictEqual(inspected.status, 200);
    assert.strictEqual(inspected.body.operatorName, 'Alice (SecOps)');
    assert.strictEqual(inspected.body.sessionId, invite.sessionId);
    assert.strictEqual(JSON.stringify(inspected.body).includes(invite.hostToken), false);

    // Approve session consumes single-use invite code and issues targetToken
    const approved = await httpRequest(`${baseUrl}/api/support/approve`, {
      body: { code: invite.code, targetName: 'Bob-Workstation', scamWarningAcknowledged: true }
    });
    assert.strictEqual(approved.status, 200);
    assert.strictEqual(approved.body.state, 'ACTIVE_VIEW_ONLY');
    assert.strictEqual(approved.body.helperIdentityVerified, false);
    assert.strictEqual(approved.body.viewOnly, true);
    assert.strictEqual(approved.body.remoteControlAllowed, false);
    assert.ok(approved.body.targetToken && approved.body.targetToken.length === 64);

    // Reusing consumed invite code fails with 401
    const reuse = await httpRequest(`${baseUrl}/api/support/approve`, {
      body: { code: invite.code, targetName: 'Intruder', scamWarningAcknowledged: true }
    });
    assert.strictEqual(reuse.status, 401);
    console.log('✓ Test 2 Passed: Inspect does not consume invite; approval consumes SUP code once and blocks reuse (401)');

    // 3. Authenticated signaling exchange (offer, answer, ice-candidate) & invalid token rejection
    const badSig = await httpRequest(`${baseUrl}/api/support/signal`, {
      body: { sessionId: invite.sessionId, type: 'offer', payload: { sdp: 'fake' } },
      headers: { Authorization: `Bearer ${'f'.repeat(64)}` }
    });
    assert.strictEqual(badSig.status, 401);

    const offerRes = await httpRequest(`${baseUrl}/api/support/signal`, {
      body: { sessionId: invite.sessionId, type: 'offer', payload: { type: 'offer', sdp: 'host-offer-sdp' } },
      headers: { Authorization: `Bearer ${invite.hostToken}` }
    });
    assert.strictEqual(offerRes.status, 200);

    const targetPolled = await httpRequest(`${baseUrl}/api/support/poll`, {
      body: { sessionId: invite.sessionId, sinceIndex: 0 },
      headers: { Authorization: `Bearer ${approved.body.targetToken}` }
    });
    assert.strictEqual(targetPolled.status, 200);
    assert.strictEqual(targetPolled.body.messages.length, 1);
    assert.strictEqual(targetPolled.body.messages[0].type, 'offer');
    assert.strictEqual(targetPolled.body.messages[0].payload.sdp, 'host-offer-sdp');

    const answerRes = await httpRequest(`${baseUrl}/api/support/signal`, {
      body: { sessionId: invite.sessionId, type: 'answer', payload: { type: 'answer', sdp: 'target-answer-sdp' } },
      headers: { Authorization: `Bearer ${approved.body.targetToken}` }
    });
    assert.strictEqual(answerRes.status, 200);

    const iceRes = await httpRequest(`${baseUrl}/api/support/signal`, {
      body: { sessionId: invite.sessionId, type: 'ice-candidate', payload: { candidate: 'candidate:1 1 UDP ...' } },
      headers: { Authorization: `Bearer ${approved.body.targetToken}` }
    });
    assert.strictEqual(iceRes.status, 200);

    const hostPolled = await httpRequest(`${baseUrl}/api/support/poll`, {
      body: { sessionId: invite.sessionId, sinceIndex: 0 },
      headers: { Authorization: `Bearer ${invite.hostToken}` }
    });
    assert.strictEqual(hostPolled.status, 200);
    assert.strictEqual(hostPolled.body.messages.length, 2);
    assert.strictEqual(hostPolled.body.messages[0].type, 'answer');
    assert.strictEqual(hostPolled.body.messages[1].type, 'ice-candidate');

    // Payload >32 KB signal rejected (413)
    const oversizedSig = await httpRequest(`${baseUrl}/api/support/signal`, {
      body: { sessionId: invite.sessionId, type: 'offer', payload: { sdp: 'x'.repeat(40 * 1024) } },
      headers: { Authorization: `Bearer ${invite.hostToken}` }
    });
    assert.strictEqual(oversizedSig.status, 413);
    console.log('✓ Test 3 Passed: Active WebRTC offer/answer/ICE relay succeeded; invalid token rejected (401) and >32 KB signal capped (413)');

    // 4. CORS verification for /api/support/* (app://- allowed, external evil origin 403, no wildcard *)
    const allowedPreflight = await httpRequest(`${baseUrl}/api/support/inspect`, {
      method: 'OPTIONS',
      headers: { Origin: 'app://-' }
    });
    assert.strictEqual(allowedPreflight.status, 204);
    assert.strictEqual(allowedPreflight.headers['access-control-allow-origin'], 'app://-');

    const blockedPreflight = await httpRequest(`${baseUrl}/api/support/inspect`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' }
    });
    assert.strictEqual(blockedPreflight.status, 403);
    assert.strictEqual(blockedPreflight.headers['access-control-allow-origin'], undefined);
    console.log('✓ Test 4 Passed: Support bridge CORS allows app://- cleanly and blocks untrusted origins (403)');

    // 5. Stop session terminates state, blocks further signaling, and emits sanitized audit log
    const stopped = await httpRequest(`${baseUrl}/api/support/stop`, {
      body: { sessionId: invite.sessionId, reason: 'Completed troubleshooting' },
      headers: { Authorization: `Bearer ${approved.body.targetToken}` }
    });
    assert.strictEqual(stopped.status, 200);
    assert.strictEqual(stopped.body.state, 'ENDED');

    const postAfterStop = supportMgr.postSignal({
      sessionId: invite.sessionId,
      token: invite.hostToken,
      type: 'ice-candidate',
      payload: { candidate: 'late' }
    });
    assert.strictEqual(postAfterStop.ok, false);
    assert.ok(postAfterStop.status === 401 || postAfterStop.status === 403);

    const history = supportMgr.getAuditHistory();
    assert.strictEqual(history.length, 3);
    assert.deepStrictEqual(
      history.map((h) => h.event),
      ['SESSION_ENDED', 'SESSION_APPROVED', 'INVITE_CREATED']
    );
    const serializedAudit = JSON.stringify(history);
    assert.strictEqual(serializedAudit.includes(invite.hostToken), false);
    assert.strictEqual(serializedAudit.includes(approved.body.targetToken), false);
    assert.strictEqual(serializedAudit.includes('host-offer-sdp'), false);
    console.log('✓ Test 5 Passed: Stop session invalidates signaling immediately and logs sanitized audit trail');

    console.log('\nALL 5 REMOTE SUPPORT MANAGER TESTS PASSED');
  } finally {
    await fleetMgr.stopListener();
  }
}

runTests().catch((err) => {
  console.error('❌ Remote Support test failed:', err);
  process.exit(1);
});
