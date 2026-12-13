const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const DEFAULT_ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_HTTP_BODY_BYTES = 4096;
const MAX_WS_MESSAGE_BYTES = 16384; // 16 KB strict cap
const MAX_FAILED_JOIN_ATTEMPTS = 3;
const DEFAULT_HTTP_RATE_WINDOW_MS = 60 * 1000;
const DEFAULT_HTTP_RATE_MAX_REQS = 30;
const DEFAULT_WS_RATE_WINDOW_MS = 10 * 1000;
const DEFAULT_WS_RATE_MAX_MSGS = 60;

const ROOM_ID_RE = /^(?:[0-9]{9}|[A-Z2-7]{12})$/;
const CHARS_12 = 'ABCDEFGHJKLMNPQRSTUVWXYZ234567';
const ALLOWED_MESSAGE_TYPES = new Set([
  'join',
  'offer',
  'answer',
  'ice',
  'resume',
  'bye',
  'auth_fail',
]);

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Burn comparable time before returning false
    const pad = Buffer.alloc(Math.max(1, bufA.length));
    crypto.timingSafeEqual(pad, pad);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashRoomIdForLog(roomId) {
  if (!roomId) return 'none';
  return crypto.createHash('sha256').update(String(roomId), 'utf8').digest('hex').slice(0, 12);
}

function generateRoomId(format = '9digit') {
  if (format === '12char') {
    let out = '';
    for (let i = 0; i < 12; i += 1) {
      out += CHARS_12[crypto.randomInt(0, CHARS_12.length)];
    }
    return out;
  }
  return String(crypto.randomInt(100000000, 1000000000));
}

function sanitizeDisplayName(raw) {
  if (typeof raw !== 'string') return 'Remote Helper';
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 64);
  return cleaned || 'Remote Helper';
}

function mintCoturnHmacCredential(secret, urlsCsv, roomId, ttlSeconds) {
  const expiryUnix = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expiryUnix}:${roomId}`;
  const credential = crypto.createHmac('sha1', secret).update(username, 'utf8').digest('base64');
  const urls = String(urlsCsv || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  return {
    ok: true,
    provider: 'coturn-hmac',
    ttlSeconds,
    iceServers: [{ urls, username, credential }],
  };
}

function readBoundedJson(req) {
  return new Promise((resolve) => {
    const contentLen = Number(req.headers['content-length'] || 0);
    if (contentLen > MAX_HTTP_BODY_BYTES) {
      resolve({ ok: false, status: 413, error: 'Payload too large (limit 4 KB)' });
      return;
    }
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_HTTP_BODY_BYTES) {
        settled = true;
        resolve({ ok: false, status: 413, error: 'Payload too large (limit 4 KB)' });
        try { req.destroy(); } catch (_) {}
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (size === 0) {
        resolve({ ok: true, data: {} });
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          resolve({ ok: false, status: 400, error: 'Invalid JSON body' });
          return;
        }
        resolve({ ok: true, data: parsed });
      } catch (_) {
        resolve({ ok: false, status: 400, error: 'Invalid JSON body' });
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status: 400, error: 'Request stream error' });
    });
  });
}

function createRelayServer(options = {}) {
  const port = options.port !== undefined ? Number(options.port) : 8787;
  const host = options.host || '127.0.0.1';
  const roomTtlMs = Math.max(100, Number(options.roomTtlMs) || DEFAULT_ROOM_TTL_MS);
  const httpRateWindowMs = Math.max(100, Number(options.httpRateWindowMs) || DEFAULT_HTTP_RATE_WINDOW_MS);
  const httpRateMaxReqs = Math.max(1, Number(options.httpRateMaxReqs) || DEFAULT_HTTP_RATE_MAX_REQS);
  const wsRateWindowMs = Math.max(100, Number(options.wsRateWindowMs) || DEFAULT_WS_RATE_WINDOW_MS);
  const wsRateMaxMsgs = Math.max(1, Number(options.wsRateMaxMsgs) || DEFAULT_WS_RATE_MAX_MSGS);
  const logger = typeof options.logger === 'function' ? options.logger : (line) => console.log(line);

  const coturnSharedSecret = options.coturnSharedSecret ?? process.env.COTURN_SHARED_SECRET ?? '';
  const coturnUrls = options.coturnUrls ?? process.env.COTURN_URLS ?? '';
  const cfTurnKeyId = options.cfTurnKeyId ?? process.env.CF_TURN_KEY_ID ?? '';
  const cfTurnApiToken = options.cfTurnApiToken ?? process.env.CF_TURN_API_TOKEN ?? '';
  const fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch : null);

  const rooms = new Map();
  const ipBuckets = new Map();
  let boundPort = port;

  function logEvent({
    level = 'info',
    event,
    roomIdHash = 'none',
    role = null,
    status = null,
    code = null,
    bytes = null,
  }) {
    logger(
      JSON.stringify({
        ts: new Date().toISOString(),
        level,
        event,
        roomIdHash,
        role,
        status,
        code,
        bytes,
      })
    );
  }

  function checkIpRateLimit(clientIp) {
    const ip = String(clientIp || 'unknown');
    const now = Date.now();
    let bucket = ipBuckets.get(ip);
    if (!bucket || now - bucket.windowStart > httpRateWindowMs) {
      bucket = { windowStart: now, count: 0 };
      ipBuckets.set(ip, bucket);
    }
    bucket.count += 1;
    if (ipBuckets.size > 1000) {
      for (const [k, v] of ipBuckets.entries()) {
        if (now - v.windowStart > httpRateWindowMs) ipBuckets.delete(k);
      }
    }
    return bucket.count <= httpRateMaxReqs;
  }

  function safeSend(ws, obj) {
    try {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(obj));
      }
    } catch (_) {}
  }

  function safeClose(ws, code, reason) {
    try {
      if (ws && ws.readyState !== 3) {
        ws.close(code, reason);
      }
    } catch (_) {}
  }

  function sendJson(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  function rejectUpgradeHttp(socket, status, statusText, payload) {
    const body = JSON.stringify(payload);
    const headers = [
      `HTTP/1.1 ${status} ${statusText}`,
      'Content-Type: application/json',
      `Content-Length: ${Buffer.byteLength(body)}`,
      'Connection: close',
      '',
      body,
    ].join('\r\n');
    try {
      socket.write(headers);
    } catch (_) {}
    try {
      socket.destroy();
    } catch (_) {}
  }

  function burnRoom(room, notifyHost = true) {
    room.burned = true;
    if (notifyHost && room.hostSocket) {
      safeSend(room.hostSocket, { type: 'room_burned', reason: 'MAX_FAILED_JOINS' });
    }
    if (room.hostSocket) {
      safeClose(room.hostSocket, 4403, 'ROOM_BURNED');
      room.hostSocket = null;
    }
    if (room.helperSocket) {
      safeClose(room.helperSocket, 4403, 'ROOM_BURNED');
      room.helperSocket = null;
    }
    for (const ps of Array.from(room.pendingSockets)) {
      safeClose(ps, 4403, 'ROOM_BURNED');
    }
    room.pendingSockets.clear();
    logEvent({ level: 'warn', event: 'room_burned', roomIdHash: room.roomIdHash, code: 4403 });
  }

  function sweepExpiredRooms() {
    const now = Date.now();
    for (const [id, room] of rooms.entries()) {
      if (now <= room.expiresAt) continue;
      if (room.hostSocket) {
        safeClose(room.hostSocket, 4410, 'ROOM_EXPIRED');
        room.hostSocket = null;
      }
      if (room.helperSocket) {
        safeClose(room.helperSocket, 4410, 'ROOM_EXPIRED');
        room.helperSocket = null;
      }
      for (const ps of Array.from(room.pendingSockets)) {
        safeClose(ps, 4410, 'ROOM_EXPIRED');
      }
      room.pendingSockets.clear();
      if (!room.burned && now - room.expiresAt > Math.max(roomTtlMs * 2, 60000)) {
        rooms.delete(id);
      }
    }
  }

  const cleanupTimer = setInterval(sweepExpiredRooms, Math.min(roomTtlMs, 5000));
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024, // Keep WS transport open up to 256 KB so >16384 triggers exact 4413 close code
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const clientIp = req.socket?.remoteAddress || 'unknown';

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      sendJson(res, 200, { ok: true, service: 'cybershield-relay', version: 'v1' });
      return;
    }

    if (!checkIpRateLimit(clientIp)) {
      logEvent({ level: 'warn', event: 'ip_rate_limited', status: 429 });
      sendJson(res, 429, { ok: false, error: 'RATE_LIMITED' });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/v1/rooms') {
      const bodyRes = await readBoundedJson(req);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.status, { ok: false, error: bodyRes.error });
        return;
      }
      const fmt = bodyRes.data.roomFormat === '12char' ? '12char' : '9digit';
      const roomId = generateRoomId(fmt);
      const hostCap = crypto.randomBytes(32).toString('base64url');
      const now = Date.now();
      const expiresAt = now + roomTtlMs;
      const roomIdHash = hashRoomIdForLog(roomId);

      rooms.set(roomId, {
        roomId,
        roomIdHash,
        hostCap,
        createdAt: now,
        expiresAt,
        burned: false,
        failedJoinAttempts: 0,
        hostJoined: false,
        hostMemberToken: null,
        hostResumeToken: null,
        helperMemberToken: null,
        helperResumeToken: null,
        hostSocket: null,
        helperSocket: null,
        pendingSockets: new Set(),
        msgWindowStart: now,
        msgCount: 0,
      });

      logEvent({ event: 'room_created', roomIdHash, status: 201 });
      sendJson(res, 201, {
        ok: true,
        roomId,
        hostCap,
        expiresAt: new Date(expiresAt).toISOString(),
        ttlSeconds: Math.floor(roomTtlMs / 1000),
      });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/v1/turn') {
      const bodyRes = await readBoundedJson(req);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.status, { ok: false, error: bodyRes.error });
        return;
      }
      const roomId = typeof bodyRes.data.roomId === 'string' ? bodyRes.data.roomId.trim().toUpperCase() : '';
      const memberToken = typeof bodyRes.data.memberToken === 'string' ? bodyRes.data.memberToken : '';

      if (!ROOM_ID_RE.test(roomId) || !memberToken) {
        sendJson(res, 403, { ok: false, error: 'TURN_MEMBERSHIP_REQUIRED' });
        return;
      }

      const room = rooms.get(roomId);
      if (!room) {
        sendJson(res, 403, { ok: false, error: 'TURN_MEMBERSHIP_REQUIRED' });
        return;
      }
      if (room.burned) {
        sendJson(res, 410, { ok: false, error: 'ROOM_BURNED' });
        return;
      }
      if (Date.now() > room.expiresAt) {
        sendJson(res, 410, { ok: false, error: 'ROOM_EXPIRED' });
        return;
      }

      const validMember =
        constantTimeEqual(memberToken, room.hostCap) ||
        (room.hostMemberToken !== null && constantTimeEqual(memberToken, room.hostMemberToken)) ||
        (room.helperMemberToken !== null && constantTimeEqual(memberToken, room.helperMemberToken));

      if (!validMember) {
        logEvent({ level: 'warn', event: 'turn_denied', roomIdHash: room.roomIdHash, status: 403 });
        sendJson(res, 403, { ok: false, error: 'TURN_MEMBERSHIP_REQUIRED' });
        return;
      }

      const remainingSeconds = Math.max(1, Math.floor((room.expiresAt - Date.now()) / 1000));
      const ttlSeconds = Math.min(600, remainingSeconds);

      if (coturnSharedSecret && coturnUrls) {
        const creds = mintCoturnHmacCredential(coturnSharedSecret, coturnUrls, roomId, ttlSeconds);
        logEvent({ event: 'turn_minted', roomIdHash: room.roomIdHash, status: 200 });
        sendJson(res, 200, creds);
        return;
      }

      if (cfTurnKeyId && cfTurnApiToken && fetchFn) {
        try {
          const cfUrl = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTurnKeyId)}/credentials/generate-ice-servers`;
          const cfRes = await fetchFn(cfUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfTurnApiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: ttlSeconds }),
          });
          if (!cfRes.ok) {
            sendJson(res, 502, { ok: false, error: 'TURN_PROVIDER_ERROR', iceServers: [] });
            return;
          }
          const cfJson = await cfRes.json();
          logEvent({ event: 'turn_minted', roomIdHash: room.roomIdHash, status: 200 });
          sendJson(res, 200, {
            ok: true,
            provider: 'cloudflare-calls',
            ttlSeconds,
            iceServers: Array.isArray(cfJson.iceServers) ? cfJson.iceServers : [cfJson.iceServers].filter(Boolean),
          });
          return;
        } catch (_) {
          sendJson(res, 502, { ok: false, error: 'TURN_PROVIDER_ERROR', iceServers: [] });
          return;
        }
      }

      sendJson(res, 503, { ok: false, error: 'TURN_NOT_CONFIGURED', iceServers: [] });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not Found' });
  });

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const clientIp = req.socket?.remoteAddress || 'unknown';

    if (!checkIpRateLimit(clientIp)) {
      logEvent({ level: 'warn', event: 'ip_rate_limited', status: 429 });
      rejectUpgradeHttp(socket, 429, 'Too Many Requests', { ok: false, error: 'RATE_LIMITED' });
      return;
    }

    const match = reqUrl.pathname.match(/^\/v1\/rooms\/([^/]+)$/);
    if (!match) {
      rejectUpgradeHttp(socket, 404, 'Not Found', { ok: false, error: 'Not Found' });
      return;
    }

    const roomId = decodeURIComponent(match[1]).toUpperCase();
    if (!ROOM_ID_RE.test(roomId)) {
      rejectUpgradeHttp(socket, 400, 'Bad Request', { ok: false, error: 'INVALID_ROOM_ID' });
      return;
    }

    const room = rooms.get(roomId);
    if (!room) {
      rejectUpgradeHttp(socket, 404, 'Not Found', { ok: false, error: 'ROOM_NOT_FOUND' });
      return;
    }
    if (room.burned) {
      rejectUpgradeHttp(socket, 410, 'Gone', { ok: false, error: 'ROOM_BURNED' });
      return;
    }
    if (Date.now() > room.expiresAt) {
      rejectUpgradeHttp(socket, 410, 'Gone', { ok: false, error: 'ROOM_EXPIRED' });
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const sockState = { role: 'pending' };
      room.pendingSockets.add(ws);
      logEvent({ event: 'ws_connected', roomIdHash: room.roomIdHash, status: 101 });

      ws.on('message', (data) => {
        const byteLength = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data), 'utf8');

        if (byteLength > MAX_WS_MESSAGE_BYTES) {
          logEvent({
            level: 'warn',
            event: 'ws_payload_too_large',
            roomIdHash: room.roomIdHash,
            code: 4413,
            bytes: byteLength,
          });
          safeSend(ws, { type: 'error', code: 'PAYLOAD_TOO_LARGE' });
          safeClose(ws, 4413, 'PAYLOAD_TOO_LARGE');
          return;
        }

        if (room.burned) {
          safeClose(ws, 4403, 'ROOM_BURNED');
          return;
        }
        const now = Date.now();
        if (now > room.expiresAt) {
          safeClose(ws, 4410, 'ROOM_EXPIRED');
          return;
        }

        // Per-room WebSocket rate limit
        if (now - room.msgWindowStart > wsRateWindowMs) {
          room.msgWindowStart = now;
          room.msgCount = 0;
        }
        room.msgCount += 1;
        if (room.msgCount > wsRateMaxMsgs) {
          logEvent({
            level: 'warn',
            event: 'ws_room_rate_limited',
            roomIdHash: room.roomIdHash,
            code: 4429,
            bytes: byteLength,
          });
          safeSend(ws, { type: 'error', code: 'RATE_LIMITED' });
          safeClose(ws, 4429, 'RATE_LIMITED');
          return;
        }

        let frame;
        try {
          const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
          frame = JSON.parse(text);
          if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
            throw new Error('Invalid frame object');
          }
        } catch (_) {
          safeSend(ws, { type: 'error', code: 'INVALID_JSON' });
          safeClose(ws, 4400, 'INVALID_JSON');
          return;
        }

        const msgType = typeof frame.type === 'string' ? frame.type : '';
        if (!ALLOWED_MESSAGE_TYPES.has(msgType)) {
          safeSend(ws, { type: 'error', code: 'UNKNOWN_MESSAGE_TYPE' });
          safeClose(ws, 4400, 'UNKNOWN_MESSAGE_TYPE');
          return;
        }

        if (sockState.role === 'pending') {
          if (msgType === 'join') {
            const reqRole = frame.role === 'host' ? 'host' : frame.role === 'helper' ? 'helper' : null;
            if (!reqRole) {
              safeClose(ws, 4400, 'INVALID_ROLE');
              return;
            }

            if (reqRole === 'host') {
              if (!constantTimeEqual(frame.hostCap, room.hostCap)) {
                room.failedJoinAttempts += 1;
                if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
                  safeSend(ws, { type: 'error', code: 'ROOM_BURNED' });
                  burnRoom(room, true);
                  return;
                }
                logEvent({ level: 'warn', event: 'host_cap_rejected', roomIdHash: room.roomIdHash, role: 'host', code: 4401 });
                safeSend(ws, { type: 'error', code: 'INVALID_HOST_CAP' });
                safeClose(ws, 4401, 'INVALID_HOST_CAP');
                return;
              }

              if (room.hostSocket && room.hostSocket !== ws) {
                safeClose(room.hostSocket, 4409, 'REPLACED_BY_HOST');
              }
              room.pendingSockets.delete(ws);
              sockState.role = 'host';
              room.hostSocket = ws;
              room.hostJoined = true;
              room.hostMemberToken = room.hostMemberToken || crypto.randomBytes(32).toString('base64url');
              room.hostResumeToken = room.hostResumeToken || crypto.randomBytes(32).toString('base64url');

              safeSend(ws, {
                type: 'joined',
                role: 'host',
                roomId: room.roomId,
                memberToken: room.hostMemberToken,
                resumeToken: room.hostResumeToken,
                expiresAt: new Date(room.expiresAt).toISOString(),
              });
              logEvent({ event: 'peer_joined', roomIdHash: room.roomIdHash, role: 'host' });
              return;
            }

            // Helper join
            if (!room.hostJoined || !room.hostSocket || room.hostSocket.readyState !== 1) {
              room.failedJoinAttempts += 1;
              if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
                burnRoom(room, true);
                return;
              }
              safeSend(ws, { type: 'error', code: 'HOST_NOT_CONNECTED' });
              safeClose(ws, 4404, 'HOST_NOT_CONNECTED');
              return;
            }

            if (room.helperSocket && room.helperSocket.readyState === 1) {
              room.failedJoinAttempts += 1;
              if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
                safeSend(ws, { type: 'error', code: 'ROOM_BURNED' });
                burnRoom(room, true);
                return;
              }
              logEvent({ level: 'warn', event: 'room_full_rejected', roomIdHash: room.roomIdHash, role: 'helper', code: 4409 });
              safeSend(ws, { type: 'error', code: 'ROOM_FULL' });
              safeClose(ws, 4409, 'ROOM_FULL');
              return;
            }

            room.pendingSockets.delete(ws);
            sockState.role = 'helper';
            room.helperSocket = ws;
            room.helperMemberToken = crypto.randomBytes(32).toString('base64url');
            room.helperResumeToken = crypto.randomBytes(32).toString('base64url');

            safeSend(ws, {
              type: 'joined',
              role: 'helper',
              roomId: room.roomId,
              memberToken: room.helperMemberToken,
              resumeToken: room.helperResumeToken,
              expiresAt: new Date(room.expiresAt).toISOString(),
            });

            safeSend(room.hostSocket, {
              type: 'peer_joined',
              role: 'helper',
              displayName: sanitizeDisplayName(frame.displayName),
            });
            logEvent({ event: 'peer_joined', roomIdHash: room.roomIdHash, role: 'helper' });
            return;
          }

          if (msgType === 'resume') {
            const reqRole = frame.role === 'host' ? 'host' : frame.role === 'helper' ? 'helper' : null;
            if (!reqRole) {
              safeClose(ws, 4400, 'INVALID_ROLE');
              return;
            }
            const expectedResume = reqRole === 'host' ? room.hostResumeToken : room.helperResumeToken;
            if (!expectedResume || !constantTimeEqual(frame.resumeToken, expectedResume)) {
              room.failedJoinAttempts += 1;
              if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
                safeSend(ws, { type: 'error', code: 'ROOM_BURNED' });
                burnRoom(room, true);
                return;
              }
              safeSend(ws, { type: 'error', code: 'INVALID_RESUME_TOKEN' });
              safeClose(ws, 4401, 'INVALID_RESUME_TOKEN');
              return;
            }

            const existingSock = reqRole === 'host' ? room.hostSocket : room.helperSocket;
            if (existingSock && existingSock !== ws) {
              safeClose(existingSock, 4409, 'RESUMED_ELSEWHERE');
            }
            room.pendingSockets.delete(ws);
            sockState.role = reqRole;
            if (reqRole === 'host') room.hostSocket = ws;
            else room.helperSocket = ws;

            const memberToken = reqRole === 'host' ? room.hostMemberToken : room.helperMemberToken;
            safeSend(ws, {
              type: 'resumed',
              role: reqRole,
              roomId: room.roomId,
              memberToken,
              expiresAt: new Date(room.expiresAt).toISOString(),
            });
            logEvent({ event: 'peer_resumed', roomIdHash: room.roomIdHash, role: reqRole });
            return;
          }

          safeSend(ws, { type: 'error', code: 'JOIN_REQUIRED_FIRST' });
          safeClose(ws, 4401, 'JOIN_REQUIRED_FIRST');
          return;
        }

        // Authenticated socket messages
        if (msgType === 'join' || msgType === 'resume') {
          safeSend(ws, { type: 'error', code: 'ALREADY_JOINED' });
          return;
        }

        if (msgType === 'auth_fail') {
          if (sockState.role !== 'host') {
            safeSend(ws, { type: 'error', code: 'FORBIDDEN' });
            return;
          }
          room.failedJoinAttempts += 1;
          if (room.helperSocket) {
            safeSend(room.helperSocket, { type: 'error', code: 'AUTH_FAILED' });
            safeClose(room.helperSocket, 4403, 'AUTH_FAILED');
            room.helperSocket = null;
          }
          room.helperMemberToken = null;
          room.helperResumeToken = null;
          if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
            burnRoom(room, true);
            return;
          }
          logEvent({ level: 'warn', event: 'host_reported_auth_fail', roomIdHash: room.roomIdHash, role: 'host' });
          return;
        }

        if (msgType === 'bye') {
          const peer = sockState.role === 'host' ? room.helperSocket : room.hostSocket;
          safeSend(peer, frame);
          if (sockState.role === 'host') {
            room.burned = true;
            if (room.helperSocket) safeClose(room.helperSocket, 1000, 'ROOM_CLOSED');
            safeClose(ws, 1000, 'ROOM_CLOSED');
            room.hostSocket = null;
            room.helperSocket = null;
          } else {
            room.helperMemberToken = null;
            room.helperResumeToken = null;
            room.helperSocket = null;
            safeClose(ws, 1000, 'HELPER_BYE');
          }
          logEvent({ event: 'peer_bye', roomIdHash: room.roomIdHash, role: sockState.role });
          return;
        }

        // Relay offer / answer / ice to opposite peer only
        const peer = sockState.role === 'host' ? room.helperSocket : room.hostSocket;
        safeSend(peer, frame);
        logEvent({ event: `relay_${msgType}`, roomIdHash: room.roomIdHash, role: sockState.role, bytes: byteLength });
      });

      ws.on('close', () => {
        room.pendingSockets.delete(ws);
        if (room.hostSocket === ws) room.hostSocket = null;
        if (room.helperSocket === ws) room.helperSocket = null;
        logEvent({ event: 'ws_closed', roomIdHash: room.roomIdHash, role: sockState.role });
      });
    });
  });

  async function start() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        const addr = server.address();
        boundPort = addr && typeof addr === 'object' ? addr.port : port;
        const bindHost = addr && typeof addr === 'object' ? addr.address : host;
        resolve({
          port: boundPort,
          host: bindHost,
          url: `http://${bindHost}:${boundPort}`,
          wsUrl: `ws://${bindHost}:${boundPort}`,
        });
      });
    });
  }

  async function close() {
    clearInterval(cleanupTimer);
    for (const room of rooms.values()) {
      safeClose(room.hostSocket, 1001, 'SERVER_SHUTDOWN');
      safeClose(room.helperSocket, 1001, 'SERVER_SHUTDOWN');
      for (const ps of Array.from(room.pendingSockets)) {
        safeClose(ps, 1001, 'SERVER_SHUTDOWN');
      }
      room.pendingSockets.clear();
    }
    rooms.clear();
    ipBuckets.clear();
    for (const client of wss.clients) {
      try { client.terminate(); } catch (_) {}
    }
    await new Promise((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  }

  return {
    start,
    close,
    rooms,
    server,
    wss,
    getPort: () => boundPort,
  };
}

if (require.main === module) {
  const srv = createRelayServer({
    port: Number(process.env.PORT || 8787),
    host: process.env.HOST || '0.0.0.0',
    roomTtlMs: Number(process.env.RELAY_ROOM_TTL_MS || DEFAULT_ROOM_TTL_MS),
    httpRateMaxReqs: Number(process.env.RELAY_HTTP_RATE_MAX || DEFAULT_HTTP_RATE_MAX_REQS),
    wsRateMaxMsgs: Number(process.env.RELAY_WS_RATE_MAX || DEFAULT_WS_RATE_MAX_MSGS),
  });
  srv.start().then((info) => {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'info',
        event: 'relay_listening',
        host: info.host,
        port: info.port,
      })
    );
  });
}

module.exports = {
  createRelayServer,
  DEFAULT_ROOM_TTL_MS,
  MAX_WS_MESSAGE_BYTES,
  MAX_FAILED_JOIN_ATTEMPTS,
  ROOM_ID_RE,
  hashRoomIdForLog,
};
