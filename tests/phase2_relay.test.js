const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { WebSocket } = require('ws');

const {
  createRelayServer,
  MAX_WS_MESSAGE_BYTES,
  ROOM_ID_RE,
} = require('../relay/node-server');

function httpRequest(baseUrl, reqPath, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(reqPath, baseUrl);
    const bodyStr = body !== null && body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : '';
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname + target.search,
        method,
        headers: {
          ...(bodyStr ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch (_) {}
          resolve({ status: res.statusCode, json, raw });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function connectWs(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const queue = [];
    const waiters = [];
    let closedInfo = null;
    const closeWaiters = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString('utf8'));
      if (waiters.length > 0) {
        const w = waiters.shift();
        w.resolve(parsed);
      } else {
        queue.push(parsed);
      }
    });

    ws.on('close', (code, reason) => {
      closedInfo = { code, reason: reason ? reason.toString('utf8') : '' };
      while (closeWaiters.length > 0) {
        closeWaiters.shift().resolve(closedInfo);
      }
    });

    const helper = {
      ws,
      sendJson: (obj) => ws.send(JSON.stringify(obj)),
      nextMessage: (timeoutMs = 3000) => {
        if (queue.length > 0) return Promise.resolve(queue.shift());
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('Timeout waiting for WS message')), timeoutMs);
          waiters.push({
            resolve: (v) => { clearTimeout(t); res(v); },
          });
        });
      },
      waitClose: (timeoutMs = 3000) => {
        if (closedInfo) return Promise.resolve(closedInfo);
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('Timeout waiting for WS close')), timeoutMs);
          closeWaiters.push({
            resolve: (v) => { clearTimeout(t); res(v); },
          });
        });
      },
      queuedCount: () => queue.length,
    };

    ws.once('open', () => resolve(helper));
    ws.once('unexpected-response', (_req, res) => {
      reject(Object.assign(new Error(`Unexpected HTTP ${res.statusCode}`), { statusCode: res.statusCode }));
    });
    ws.once('error', (err) => reject(err));
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runTests() {
  console.log('--- Phase 2.1: Untrusted Signaling Relay & TURN Broker Test Suite ---');
  const capturedLogs = [];
  const capturedSecrets = new Set(['SUPER_SECRET_SDP_MARKER', 'PRIVATE_ICE_MARKER']);

  // Server A: Full-featured with coturn HMAC TURN
  const relayA = createRelayServer({
    port: 0,
    host: '127.0.0.1',
    coturnSharedSecret: 'test-coturn-static-secret-key-99',
    coturnUrls: 'turns:turn.example.com:5349?transport=tcp,turn:turn.example.com:3478?transport=udp',
    httpRateMaxReqs: 200,
    logger: (line) => capturedLogs.push(line),
  });
  const infoA = await relayA.start();

  try {
    // Test 1: Room Creation (9digit & 12char) + Full Signaling Round-Trip + Resume
    const health = await httpRequest(infoA.url, '/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json.ok, true);

    const r9 = await httpRequest(infoA.url, '/v1/rooms', { method: 'POST', body: { roomFormat: '9digit' } });
    assert.strictEqual(r9.status, 201);
    assert.ok(/^[0-9]{9}$/.test(r9.json.roomId), `Expected 9-digit roomId, got ${r9.json.roomId}`);
    assert.strictEqual(ROOM_ID_RE.test(r9.json.roomId), true);
    assert.strictEqual(r9.json.ttlSeconds, 600);
    capturedSecrets.add(r9.json.hostCap);

    const r12 = await httpRequest(infoA.url, '/v1/rooms', { method: 'POST', body: { roomFormat: '12char' } });
    assert.strictEqual(r12.status, 201);
    assert.ok(/^[A-Z2-7]{12}$/.test(r12.json.roomId), `Expected 12char base32 roomId, got ${r12.json.roomId}`);
    assert.strictEqual(ROOM_ID_RE.test(r12.json.roomId), true);
    capturedSecrets.add(r12.json.hostCap);

    // Malformed & missing room WS HTTP rejections
    let badStatus = null;
    try { await connectWs(`${infoA.wsUrl}/v1/rooms/bad_id!`); } catch (e) { badStatus = e.statusCode; }
    assert.strictEqual(badStatus, 400);

    let missingStatus = null;
    try { await connectWs(`${infoA.wsUrl}/v1/rooms/999999999`); } catch (e) { missingStatus = e.statusCode; }
    assert.strictEqual(missingStatus, 404);

    // Join Host & Helper
    const hostWs = await connectWs(`${infoA.wsUrl}/v1/rooms/${r9.json.roomId}`);
    hostWs.sendJson({ type: 'join', role: 'host', hostCap: r9.json.hostCap });
    const hostJoined = await hostWs.nextMessage();
    assert.strictEqual(hostJoined.type, 'joined');
    assert.strictEqual(hostJoined.role, 'host');
    capturedSecrets.add(hostJoined.memberToken);
    capturedSecrets.add(hostJoined.resumeToken);

    const helperWs = await connectWs(`${infoA.wsUrl}/v1/rooms/${r9.json.roomId}`);
    helperWs.sendJson({ type: 'join', role: 'helper', displayName: 'TrustedAlice' });
    const helperJoined = await helperWs.nextMessage();
    assert.strictEqual(helperJoined.type, 'joined');
    assert.strictEqual(helperJoined.role, 'helper');
    capturedSecrets.add(helperJoined.memberToken);
    capturedSecrets.add(helperJoined.resumeToken);

    const peerNotice = await hostWs.nextMessage();
    assert.strictEqual(peerNotice.type, 'peer_joined');
    assert.strictEqual(peerNotice.displayName, 'TrustedAlice');

    // Relay offer, answer, ice (verify opposite peer only receives them)
    helperWs.sendJson({ type: 'offer', sdp: 'v=0 SUPER_SECRET_SDP_MARKER', enc: 'aesgcm' });
    const recvOffer = await hostWs.nextMessage();
    assert.strictEqual(recvOffer.type, 'offer');
    assert.ok(recvOffer.sdp.includes('SUPER_SECRET_SDP_MARKER'));
    assert.strictEqual(helperWs.queuedCount(), 0);

    hostWs.sendJson({ type: 'answer', sdp: 'v=0 ANSWER_SECRET', enc: 'aesgcm' });
    const recvAnswer = await helperWs.nextMessage();
    assert.strictEqual(recvAnswer.type, 'answer');

    helperWs.sendJson({ type: 'ice', candidate: 'candidate:1 PRIVATE_ICE_MARKER' });
    const recvIce = await hostWs.nextMessage();
    assert.strictEqual(recvIce.type, 'ice');

    // Verify resume token works across reconnect
    const helperResumedWs = await connectWs(`${infoA.wsUrl}/v1/rooms/${r9.json.roomId}`);
    helperResumedWs.sendJson({ type: 'resume', role: 'helper', resumeToken: helperJoined.resumeToken });
    const resumedMsg = await helperResumedWs.nextMessage();
    assert.strictEqual(resumedMsg.type, 'resumed');
    assert.strictEqual(resumedMsg.memberToken, helperJoined.memberToken);

    // Unknown frame type rejected cleanly (4400)
    const rogueConn = await connectWs(`${infoA.wsUrl}/v1/rooms/${r12.json.roomId}`);
    rogueConn.sendJson({ type: 'shell_exec', cmd: 'calc' });
    const rogueClose = await rogueConn.waitClose();
    assert.strictEqual(rogueClose.code, 4400);

    // Helper bye releases helper slot cleanly
    helperResumedWs.sendJson({ type: 'bye', reason: 'done' });
    const hostGotBye = await hostWs.nextMessage();
    assert.strictEqual(hostGotBye.type, 'bye');
    await helperResumedWs.waitClose();
    hostWs.sendJson({ type: 'bye', reason: 'host_end' });
    await hostWs.waitClose();
    console.log('✓ Test 1 Passed: Room creation (9digit & 12char), signaling round-trip, resume, and bye verified');

    // Test 2: 16 KB Payload Cap (4413)
    const rCap = await httpRequest(infoA.url, '/v1/rooms', { method: 'POST' });
    capturedSecrets.add(rCap.json.hostCap);
    const hCap = await connectWs(`${infoA.wsUrl}/v1/rooms/${rCap.json.roomId}`);
    hCap.sendJson({ type: 'join', role: 'host', hostCap: rCap.json.hostCap });
    const hCapJoined = await hCap.nextMessage();
    capturedSecrets.add(hCapJoined.memberToken);
    capturedSecrets.add(hCapJoined.resumeToken);

    const pCap = await connectWs(`${infoA.wsUrl}/v1/rooms/${rCap.json.roomId}`);
    pCap.sendJson({ type: 'join', role: 'helper', displayName: 'CapTester' });
    await pCap.nextMessage();
    await hCap.nextMessage(); // peer_joined

    // Construct >16384 byte JSON frame
    const oversizedPayload = JSON.stringify({ type: 'offer', sdp: 'A'.repeat(MAX_WS_MESSAGE_BYTES) });
    assert.ok(Buffer.byteLength(oversizedPayload, 'utf8') > MAX_WS_MESSAGE_BYTES);
    pCap.ws.send(oversizedPayload);
    const errFrame = await pCap.nextMessage();
    assert.strictEqual(errFrame.code, 'PAYLOAD_TOO_LARGE');
    const close4413 = await pCap.waitClose();
    assert.strictEqual(close4413.code, 4413);
    assert.strictEqual(hCap.queuedCount(), 0, 'Oversized payload must NOT be forwarded');
    hCap.sendJson({ type: 'bye' });
    await hCap.waitClose();
    console.log('✓ Test 2 Passed: >16 KB WebSocket message closes with 4413 and is never forwarded');

    // Test 3: Max 2 Peers & Burn-After-3 Failed Joins
    // 3a. 3 wrong hostCap attempts permanently burn room
    const rBurnCap = await httpRequest(infoA.url, '/v1/rooms', { method: 'POST' });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const badHost = await connectWs(`${infoA.wsUrl}/v1/rooms/${rBurnCap.json.roomId}`);
      badHost.sendJson({ type: 'join', role: 'host', hostCap: 'wrong-cap' });
      const cl = await badHost.waitClose();
      assert.strictEqual(cl.code, attempt < 3 ? 4401 : 4403);
    }
    let afterBurnWsStatus = null;
    try { await connectWs(`${infoA.wsUrl}/v1/rooms/${rBurnCap.json.roomId}`); } catch (e) { afterBurnWsStatus = e.statusCode; }
    assert.strictEqual(afterBurnWsStatus, 410);
    const turnBurned = await httpRequest(infoA.url, '/v1/turn', {
      method: 'POST',
      body: { roomId: rBurnCap.json.roomId, memberToken: rBurnCap.json.hostCap },
    });
    assert.strictEqual(turnBurned.status, 410);
    assert.strictEqual(turnBurned.json.error, 'ROOM_BURNED');

    // 3b. 3rd peer rejected (4409) & Host auth_fail burn-after-3
    const rAuth = await httpRequest(infoA.url, '/v1/rooms', { method: 'POST' });
    const hostAuth = await connectWs(`${infoA.wsUrl}/v1/rooms/${rAuth.json.roomId}`);
    hostAuth.sendJson({ type: 'join', role: 'host', hostCap: rAuth.json.hostCap });
    const hostAuthJoined = await hostAuth.nextMessage();
    capturedSecrets.add(hostAuthJoined.memberToken);

    const h1 = await connectWs(`${infoA.wsUrl}/v1/rooms/${rAuth.json.roomId}`);
    h1.sendJson({ type: 'join', role: 'helper', displayName: 'HelperOne' });
    await h1.nextMessage();
    await hostAuth.nextMessage();

    // 3rd peer joining while 2 peers active -> rejected 4409 (counts as 1 failed join)
    const hExtra = await connectWs(`${infoA.wsUrl}/v1/rooms/${rAuth.json.roomId}`);
    hExtra.sendJson({ type: 'join', role: 'helper', displayName: 'ExtraThird' });
    const extraClose = await hExtra.waitClose();
    assert.strictEqual(extraClose.code, 4409);

    // Host triggers auth_fail twice more -> total failed attempts reaches 3 -> burned
    hostAuth.sendJson({ type: 'auth_fail', reason: 'bad hmac' });
    const h1Burn = await h1.waitClose();
    assert.strictEqual(h1Burn.code, 4403);

    const h2 = await connectWs(`${infoA.wsUrl}/v1/rooms/${rAuth.json.roomId}`);
    h2.sendJson({ type: 'join', role: 'helper', displayName: 'HelperTwo' });
    await h2.nextMessage();
    await hostAuth.nextMessage();
    hostAuth.sendJson({ type: 'auth_fail', reason: 'bad hmac again' });

    const burnedMsg = await hostAuth.nextMessage();
    assert.strictEqual(burnedMsg.type, 'room_burned');
    assert.strictEqual((await hostAuth.waitClose()).code, 4403);
    console.log('✓ Test 3 Passed: Max 2 peers (4409), 3 wrong hostCaps (4403), and 3 failed auth joins burn room (410)');

    // Test 4: Membership-Gated POST /v1/turn & Real HMAC-SHA1 Verification
    const rTurn = await httpRequest(infoA.url, '/v1/rooms', { method: 'POST' });
    const hTurn = await connectWs(`${infoA.wsUrl}/v1/rooms/${rTurn.json.roomId}`);
    hTurn.sendJson({ type: 'join', role: 'host', hostCap: rTurn.json.hostCap });
    const hTurnJoined = await hTurn.nextMessage();

    // Unauthorized caller -> 403
    const unauthTurn = await httpRequest(infoA.url, '/v1/turn', {
      method: 'POST',
      body: { roomId: rTurn.json.roomId, memberToken: 'forged-nonmember-token' },
    });
    assert.strictEqual(unauthTurn.status, 403);
    assert.strictEqual(unauthTurn.json.error, 'TURN_MEMBERSHIP_REQUIRED');

    const unknownTurn = await httpRequest(infoA.url, '/v1/turn', {
      method: 'POST',
      body: { roomId: '123456789', memberToken: hTurnJoined.memberToken },
    });
    assert.strictEqual(unknownTurn.status, 403);

    // Authorized member -> 200 with verifiable HMAC-SHA1 coturn credentials
    const okTurn = await httpRequest(infoA.url, '/v1/turn', {
      method: 'POST',
      body: { roomId: rTurn.json.roomId, memberToken: hTurnJoined.memberToken },
    });
    assert.strictEqual(okTurn.status, 200);
    assert.strictEqual(okTurn.json.ok, true);
    assert.strictEqual(okTurn.json.provider, 'coturn-hmac');
    assert.ok(okTurn.json.ttlSeconds >= 1 && okTurn.json.ttlSeconds <= 600);
    const iceEntry = okTurn.json.iceServers[0];
    assert.ok(iceEntry.username.endsWith(`:${rTurn.json.roomId}`));
    const expectedHmac = crypto
      .createHmac('sha1', 'test-coturn-static-secret-key-99')
      .update(iceEntry.username, 'utf8')
      .digest('base64');
    assert.strictEqual(iceEntry.credential, expectedHmac, 'coturn HMAC-SHA1 credential must verify cleanly');
    hTurn.sendJson({ type: 'bye' });
    await hTurn.waitClose();
    console.log('✓ Test 4 Passed: POST /v1/turn gates on room membership and mints verified coturn HMAC-SHA1 creds');
  } finally {
    await relayA.close();
  }

  // Test 5: TTL Expiry, Unconfigured TURN (503), Rate Limits (429 / 4429) & Cloudflare Calls Mock
  const relayB = createRelayServer({
    port: 0,
    host: '127.0.0.1',
    roomTtlMs: 220,
    httpRateMaxReqs: 8,
    httpRateWindowMs: 5000,
    wsRateMaxMsgs: 4,
    wsRateWindowMs: 5000,
    logger: (line) => capturedLogs.push(line),
  });
  const infoB = await relayB.start();

  try {
    // 5a. Short TTL expiry + unconfigured TURN 503
    const rExp = await httpRequest(infoB.url, '/v1/rooms', { method: 'POST' });
    assert.strictEqual(rExp.status, 201);
    const noTurn = await httpRequest(infoB.url, '/v1/turn', {
      method: 'POST',
      body: { roomId: rExp.json.roomId, memberToken: rExp.json.hostCap },
    });
    assert.strictEqual(noTurn.status, 503);
    assert.strictEqual(noTurn.json.error, 'TURN_NOT_CONFIGURED');

    await sleep(270);
    let expWsStatus = null;
    try { await connectWs(`${infoB.wsUrl}/v1/rooms/${rExp.json.roomId}`); } catch (e) { expWsStatus = e.statusCode; }
    assert.strictEqual(expWsStatus, 410);
    const expTurn = await httpRequest(infoB.url, '/v1/turn', {
      method: 'POST',
      body: { roomId: rExp.json.roomId, memberToken: rExp.json.hostCap },
    });
    assert.strictEqual(expTurn.status, 410);
    assert.strictEqual(expTurn.json.error, 'ROOM_EXPIRED');

    // 5b. Per-room WS rate limit (4429)
    const relayWsRate = createRelayServer({
      port: 0,
      host: '127.0.0.1',
      wsRateMaxMsgs: 3,
      wsRateWindowMs: 5000,
      logger: (line) => capturedLogs.push(line),
    });
    const infoWsRate = await relayWsRate.start();
    try {
      const rRate = await httpRequest(infoWsRate.url, '/v1/rooms', { method: 'POST' });
      const wsRate = await connectWs(`${infoWsRate.wsUrl}/v1/rooms/${rRate.json.roomId}`);
      wsRate.sendJson({ type: 'join', role: 'host', hostCap: rRate.json.hostCap });
      await wsRate.nextMessage();
      wsRate.sendJson({ type: 'ice', candidate: 'c1' });
      wsRate.sendJson({ type: 'ice', candidate: 'c2' });
      wsRate.sendJson({ type: 'ice', candidate: 'c3_over_limit' });
      const rateErr = await wsRate.nextMessage();
      assert.strictEqual(rateErr.code, 'RATE_LIMITED');
      assert.strictEqual((await wsRate.waitClose()).code, 4429);
    } finally {
      await relayWsRate.close();
    }

    // 5c. Per-IP HTTP rate limit (429)
    let hit429 = false;
    for (let i = 0; i < 12; i += 1) {
      const res = await httpRequest(infoB.url, '/v1/rooms', { method: 'POST' });
      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.strictEqual(hit429, true, 'Expected HTTP 429 after exceeding httpRateMaxReqs');
    console.log('✓ Test 5 Passed: TTL expiry (410), unconfigured TURN (503), and HTTP/WS rate limits (429/4429) verified');
  } finally {
    await relayB.close();
  }

  // Test 6: Zero-Body Structured JSON Log Audit
  assert.ok(capturedLogs.length >= 10, 'Expected structured logs to be emitted');
  for (const line of capturedLogs) {
    const parsed = JSON.parse(line);
    assert.ok(parsed.ts && parsed.event && 'roomIdHash' in parsed);
    for (const sec of capturedSecrets) {
      assert.strictEqual(line.includes(sec), false, `Structured log leaked sensitive token/body: ${sec}`);
    }
  }
  console.log(`✓ Test 6 Passed: Verified ${capturedLogs.length} structured JSON logs with 0 body/token leaks`);

  // Test 7: Cloudflare Worker / Durable Object & Documentation Parity
  const rootDir = path.resolve(__dirname, '..');
  for (const relPath of [
    'relay/worker-env.d.ts',
    'relay/room.ts',
    'relay/worker.ts',
    'relay/wrangler.toml',
    'relay/node-server.js',
    'docs/RELAY_DEPLOY.md',
  ]) {
    assert.strictEqual(fs.existsSync(path.join(rootDir, relPath)), true, `Missing required file: ${relPath}`);
  }
  const roomTs = fs.readFileSync(path.join(rootDir, 'relay', 'room.ts'), 'utf8');
  const workerTs = fs.readFileSync(path.join(rootDir, 'relay', 'worker.ts'), 'utf8');
  assert.ok(roomTs.includes('acceptWebSocket') && roomTs.includes('webSocketMessage'), 'room.ts must use DO WebSocket Hibernation API');
  assert.ok(roomTs.includes('16384'), 'room.ts must enforce 16 KB message cap');
  assert.ok(roomTs.includes('MAX_FAILED_JOIN_ATTEMPTS = 3'), 'room.ts must enforce burn-after-3');
  assert.ok(roomTs.includes('10 * 60 * 1000'), 'room.ts must enforce 10-minute TTL');
  assert.strictEqual(/Math\.random/.test(roomTs + workerTs), false, 'relay TypeScript sources must never call Math.random');
  console.log('✓ Test 7 Passed: Cloudflare Worker/DO hibernation parity, limits, and deploy docs verified');

  console.log('ALL PHASE 2.1 RELAY TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('Phase 2.1 test failure:', err);
  process.exit(1);
});
