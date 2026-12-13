const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');
const { WebSocket } = require('ws');
const { verifyPinnedFingerprint } = require('./tlsManager');
const { normalizeSha256Fingerprint } = require('./inviteToken');

const MAX_SIGNAL_FRAME_BYTES = 16384;
const DEFAULT_HTTP_TIMEOUT_MS = 5000;
const DEFAULT_LAN_TIMEOUT_MS = 2000;
const DEFAULT_LAN_POLL_INTERVAL_MS = 150;
const ALLOWED_OUTBOUND_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'bye', 'auth_fail']);
const FORBIDDEN_RELAY_KEYS = new Set([
  'k',
  'secretK',
  'inviteSecret',
  'inviteSecretK',
  'privateKey',
  'hostPrivateKey',
  'helperPrivateKey',
]);

function sdpContainsMedia(sdp) {
  if (typeof sdp !== 'string' || !sdp) return false;
  return /^m=(video|audio)\b/im.test(sdp);
}

function isLoopbackHost(hostname) {
  const lower = String(hostname || '').trim().toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1' || lower === '[::1]';
}

function normalizeRelayUrls(relayUrl, { allowInsecureLocalRelay = false } = {}) {
  if (typeof relayUrl !== 'string' || !relayUrl.trim()) {
    throw Object.assign(new Error('Relay URL is required'), { code: 'RELAY_URL_REQUIRED' });
  }
  let parsed;
  try {
    parsed = new URL(relayUrl.trim());
  } catch (_) {
    throw Object.assign(new Error('Invalid relay URL'), { code: 'INVALID_RELAY_URL' });
  }

  const proto = parsed.protocol.toLowerCase();
  const isSecure = proto === 'https:' || proto === 'wss:';
  const isPlain = proto === 'http:' || proto === 'ws:';

  if (!isSecure && !isPlain) {
    throw Object.assign(new Error(`Unsupported relay scheme: ${proto}`), { code: 'INVALID_RELAY_SCHEME' });
  }
  if (isPlain && !(allowInsecureLocalRelay === true && isLoopbackHost(parsed.hostname))) {
    throw Object.assign(new Error('Insecure HTTP/WS relay URLs are only permitted for local loopback testing'), {
      code: 'INSECURE_RELAY_URL',
    });
  }

  const httpProto = isSecure ? 'https:' : 'http:';
  const wsProto = isSecure ? 'wss:' : 'ws:';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const hostPart = parsed.host;

  return {
    httpBase: `${httpProto}//${hostPart}${cleanPath}`,
    wsBase: `${wsProto}//${hostPart}${cleanPath}`,
  };
}

function assertNoForbiddenRelaySecrets(obj, path = '') {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      assertNoForbiddenRelaySecrets(obj[i], `${path}[${i}]`);
    }
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (FORBIDDEN_RELAY_KEYS.has(key)) {
      throw Object.assign(new Error(`Forbidden secret field '${key}' cannot be transmitted over signaling`), {
        code: 'FORBIDDEN_SIGNAL_SECRET',
      });
    }
    if (value && typeof value === 'object') {
      assertNoForbiddenRelaySecrets(value, path ? `${path}.${key}` : key);
    }
  }
}

function validateAndSerializeSignalFrame(frame) {
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
    throw Object.assign(new Error('Signal frame must be an object'), { code: 'INVALID_SIGNAL_FRAME' });
  }
  const type = typeof frame.type === 'string' ? frame.type : '';
  if (!ALLOWED_OUTBOUND_SIGNAL_TYPES.has(type)) {
    throw Object.assign(new Error(`Unsupported signal frame type: ${type}`), { code: 'INVALID_SIGNAL_TYPE' });
  }
  assertNoForbiddenRelaySecrets(frame);
  const raw = JSON.stringify(frame);
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (bytes > MAX_SIGNAL_FRAME_BYTES) {
    throw Object.assign(
      new Error(`Signal frame exceeds ${MAX_SIGNAL_FRAME_BYTES} byte limit (${bytes} bytes)`),
      { code: 'SIGNAL_FRAME_TOO_LARGE' }
    );
  }
  return raw;
}

function httpJsonRequest(method, urlStr, body = null, options = {}) {
  const {
    headers = {},
    timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    pinnedCertFp = null,
  } = options;

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch (_) {
    return Promise.reject(Object.assign(new Error('Invalid request URL'), { code: 'INVALID_URL' }));
  }

  const isHttps = parsed.protocol === 'https:';
  const transport = isHttps ? https : http;
  const payload = body !== null && body !== undefined ? JSON.stringify(body) : null;
  const expectedFp = pinnedCertFp ? normalizeSha256Fingerprint(pinnedCertFp) : null;

  if (isHttps && pinnedCertFp && !expectedFp) {
    return Promise.reject(Object.assign(new Error('Invalid pinned certificate SHA-256 fingerprint'), { code: 'INVALID_TLS_PIN' }));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const finishOk = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const reqOpts = {
      method,
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      headers: {
        Accept: 'application/json',
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...headers,
      },
      timeout: timeoutMs,
      ...(isHttps && expectedFp ? { rejectUnauthorized: false } : {}),
    };

    const req = transport.request(reqOpts, (res) => {
      if (isHttps && expectedFp) {
        const peerCert = typeof res.socket?.getPeerCertificate === 'function'
          ? res.socket.getPeerCertificate(true)
          : null;
        if (!verifyPinnedFingerprint(peerCert, expectedFp)) {
          req.destroy();
          finishErr(
            Object.assign(new Error('LAN peer TLS certificate fingerprint does not match invite pin'), {
              code: 'TLS_PIN_MISMATCH',
              abortNoFallback: true,
            })
          );
          return;
        }
      }

      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > 256 * 1024) {
          req.destroy();
          finishErr(Object.assign(new Error('Response body too large'), { code: 'RESPONSE_TOO_LARGE' }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsedBody = null;
        try {
          parsedBody = text ? JSON.parse(text) : {};
        } catch (_) {
          parsedBody = { raw: text };
        }
        finishOk({ status: res.statusCode || 0, data: parsedBody });
      });
    });

    if (isHttps && expectedFp) {
      req.on('socket', (sock) => {
        sock.once('secureConnect', () => {
          const peerCert = typeof sock.getPeerCertificate === 'function'
            ? sock.getPeerCertificate(true)
            : null;
          if (!verifyPinnedFingerprint(peerCert, expectedFp)) {
            sock.destroy();
            finishErr(
              Object.assign(new Error('LAN peer TLS certificate fingerprint does not match invite pin'), {
                code: 'TLS_PIN_MISMATCH',
                abortNoFallback: true,
              })
            );
          }
        });
      });
    }

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('Request timed out'), { code: 'ETIMEDOUT' }));
    });
    req.on('error', (err) => {
      finishErr(err);
    });

    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

function isReachabilityFailure(err) {
  const code = err && err.code ? String(err.code) : '';
  return (
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'ECONNRESET' ||
    code === 'LAN_UNREACHABLE' ||
    code === 'LAN_TIMEOUT'
  );
}

class SupportSignalingClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.role = options.role === 'host' ? 'host' : 'helper';
    this.transport = null; // 'relay' | 'lan'
    this.roomId = options.roomId || null;
    this.relayUrl = options.relayUrl || null;
    this.allowInsecureLocalRelay = Boolean(options.allowInsecureLocalRelay);
    this.lanCandidates = Array.isArray(options.lanCandidates) ? options.lanCandidates : [];
    this.certFp = options.certFp || null;
    this.displayName = options.displayName || 'Remote Helper';
    this.hostCap = options.hostCap || null;
    this.memberToken = null;
    this.resumeToken = null;
    this.lanToken = null;
    this.activeLanEndpoint = null;
    this.expiresAt = null;
    this.ws = null;
    this._lanPollTimer = null;
    this._lanSinceIndex = 0;
    this._lanPollInFlight = false;
    this.pollIntervalMs = Number(options.pollIntervalMs) > 20 ? Number(options.pollIntervalMs) : DEFAULT_LAN_POLL_INTERVAL_MS;
    this.closed = false;
  }

  static async createRelayRoom({ relayUrl, roomFormat = '9digit', allowInsecureLocalRelay = false, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
    const { httpBase } = normalizeRelayUrls(relayUrl, { allowInsecureLocalRelay });
    const res = await httpJsonRequest('POST', `${httpBase}/v1/rooms`, { roomFormat }, { timeoutMs });
    if (res.status < 200 || res.status >= 300 || !res.data?.ok) {
      const code = res.data?.error || `HTTP_${res.status}`;
      throw Object.assign(new Error(`Failed to create relay room (${code})`), { code, status: res.status });
    }
    return {
      ok: true,
      roomId: res.data.roomId,
      hostCap: res.data.hostCap,
      expiresAt: res.data.expiresAt,
      ttlSeconds: res.data.ttlSeconds,
    };
  }

  async connectRelay({ relayUrl, roomId, role, hostCap = null, displayName = 'Remote Helper', allowInsecureLocalRelay = false, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
    const targetRelay = relayUrl || this.relayUrl;
    const allowInsecure = allowInsecureLocalRelay || this.allowInsecureLocalRelay;
    const { wsBase } = normalizeRelayUrls(targetRelay, { allowInsecureLocalRelay: allowInsecure });
    const targetRoom = String(roomId || this.roomId || '').trim().toUpperCase();
    const effectiveRole = role || this.role;

    this.relayUrl = targetRelay;
    this.allowInsecureLocalRelay = allowInsecure;
    this.roomId = targetRoom;
    this.role = effectiveRole;
    if (hostCap) this.hostCap = hostCap;
    if (displayName) this.displayName = displayName;
    this.closed = false;

    const wsEndpoint = `${wsBase}/v1/rooms/${encodeURIComponent(targetRoom)}`;

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsEndpoint);
      this.ws = ws;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.terminate(); } catch (_) {}
          reject(Object.assign(new Error('Relay WebSocket join timed out'), { code: 'RELAY_JOIN_TIMEOUT' }));
        }
      }, timeoutMs);

      const failJoin = (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      ws.on('open', () => {
        const joinFrame = effectiveRole === 'host'
          ? { type: 'join', role: 'host', hostCap: this.hostCap }
          : { type: 'join', role: 'helper', displayName: this.displayName };
        ws.send(JSON.stringify(joinFrame));
      });

      ws.on('message', (data) => {
        let msg;
        try {
          msg = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : String(data));
        } catch (_) {
          return;
        }
        if (!msg || typeof msg !== 'object') return;

        if (!settled) {
          if (msg.type === 'joined') {
            clearTimeout(timer);
            settled = true;
            this.transport = 'relay';
            this.memberToken = msg.memberToken || null;
            this.resumeToken = msg.resumeToken || null;
            this.expiresAt = msg.expiresAt || null;
            resolve({
              ok: true,
              transport: 'relay',
              roomId: targetRoom,
              role: effectiveRole,
              memberToken: this.memberToken,
              expiresAt: this.expiresAt,
            });
            return;
          }
          if (msg.type === 'error') {
            failJoin(Object.assign(new Error(msg.code || 'Relay join rejected'), { code: msg.code || 'RELAY_JOIN_REJECTED' }));
            return;
          }
        }

        this._handleIncomingFrame(msg);
      });

      ws.on('close', (code, reasonBuf) => {
        const reason = reasonBuf ? reasonBuf.toString('utf8') : '';
        if (!settled) {
          const errCode = reason || `WS_${code}`;
          failJoin(Object.assign(new Error(`Relay connection closed during join (${errCode})`), {
            code: errCode,
            wsCode: code,
          }));
          return;
        }
        this.emit('close', { code, reason, transport: 'relay' });
      });

      ws.on('error', (err) => {
        if (!settled) {
          failJoin(err);
          return;
        }
        this.emit('error', err);
      });
    });
  }

  async connectLan({ lanCandidates, certFp, roomId, role, hostCap = null, displayName = 'Remote Helper', timeoutMs = DEFAULT_LAN_TIMEOUT_MS } = {}) {
    const candidates = Array.isArray(lanCandidates) ? lanCandidates : this.lanCandidates;
    const expectedFp = normalizeSha256Fingerprint(certFp || this.certFp);
    const targetRoom = String(roomId || this.roomId || '').trim().toUpperCase();
    const effectiveRole = role || this.role;

    if (!expectedFp) {
      throw Object.assign(new Error('LAN TLS certificate fingerprint is required'), {
        code: 'TLS_PIN_REQUIRED',
        abortNoFallback: false,
      });
    }
    if (!candidates.length) {
      throw Object.assign(new Error('No LAN candidates available'), { code: 'LAN_UNREACHABLE' });
    }

    this.lanCandidates = candidates;
    this.certFp = expectedFp;
    this.roomId = targetRoom;
    this.role = effectiveRole;
    if (hostCap) this.hostCap = hostCap;
    if (displayName) this.displayName = displayName;
    this.closed = false;

    let lastErr = Object.assign(new Error('No reachable LAN endpoints'), { code: 'LAN_UNREACHABLE' });

    for (const ep of candidates) {
      const host = typeof ep?.ip === 'string' && ep.ip.trim() ? ep.ip.trim() : typeof ep?.host === 'string' ? ep.host.trim() : '';
      const port = Number(ep?.port || 18495);
      if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) continue;
      const baseUrl = `https://${host}:${port}`;

      try {
        const res = await httpJsonRequest(
          'POST',
          `${baseUrl}/api/support/v2/rooms/${encodeURIComponent(targetRoom)}/join`,
          {
            role: effectiveRole,
            ...(effectiveRole === 'host' ? { hostCap: this.hostCap } : { displayName: this.displayName }),
          },
          { timeoutMs, pinnedCertFp: expectedFp }
        );

        if (res.status >= 200 && res.status < 300 && res.data?.ok) {
          this.transport = 'lan';
          this.activeLanEndpoint = baseUrl;
          this.lanToken = res.data.memberToken || null;
          this.memberToken = res.data.memberToken || null;
          this.resumeToken = res.data.resumeToken || null;
          this.expiresAt = res.data.expiresAt || null;
          this._lanSinceIndex = 0;
          this._startLanPolling();
          return {
            ok: true,
            transport: 'lan',
            endpoint: baseUrl,
            roomId: targetRoom,
            role: effectiveRole,
            expiresAt: this.expiresAt,
          };
        }

        const errCode = res.data?.code || res.data?.error || `HTTP_${res.status}`;
        if (res.status === 401 || res.status === 403 || res.status === 409 || res.status === 410) {
          throw Object.assign(new Error(errCode), { code: errCode, status: res.status, terminal: true });
        }
        lastErr = Object.assign(new Error(`LAN join failed (${errCode})`), { code: errCode, status: res.status });
      } catch (err) {
        if (err && (err.code === 'TLS_PIN_MISMATCH' || err.terminal)) {
          throw err;
        }
        lastErr = err;
      }
    }

    throw lastErr;
  }

  async connectDualTransport(options = {}) {
    const {
      forceRelay = false,
      privacyMode = false,
      lanCandidates = this.lanCandidates,
      certFp = this.certFp,
      relayUrl = this.relayUrl,
      allowInsecureLocalRelay = this.allowInsecureLocalRelay,
      roomId = this.roomId,
      role = this.role,
      hostCap = this.hostCap,
      displayName = this.displayName,
      lanTimeoutMs = DEFAULT_LAN_TIMEOUT_MS,
      timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    } = options;

    let fallbackOccurred = false;
    let fallbackReason = null;
    const hasLan = !forceRelay && !privacyMode && Array.isArray(lanCandidates) && lanCandidates.length > 0 && Boolean(certFp);

    if (hasLan) {
      try {
        const lanRes = await this.connectLan({
          lanCandidates,
          certFp,
          roomId,
          role,
          hostCap,
          displayName,
          timeoutMs: lanTimeoutMs,
        });
        return {
          ...lanRes,
          transportUsed: 'lan',
          fallbackOccurred: false,
          fallbackReason: null,
        };
      } catch (err) {
        // NEVER silently fall back on TLS pin mismatch or terminal auth rejection!
        if (err && (err.code === 'TLS_PIN_MISMATCH' || err.abortNoFallback || err.terminal)) {
          throw err;
        }
        if (!relayUrl || !isReachabilityFailure(err)) {
          if (!relayUrl) throw err;
        }
        fallbackOccurred = true;
        fallbackReason = err ? err.message || err.code || 'LAN unreachable' : 'LAN unreachable';
      }
    }

    if (!relayUrl) {
      throw Object.assign(new Error(fallbackReason || 'Neither LAN endpoint nor relay URL is reachable'), {
        code: 'NO_SIGNALING_TRANSPORT',
      });
    }

    const relayRes = await this.connectRelay({
      relayUrl,
      roomId,
      role,
      hostCap,
      displayName,
      allowInsecureLocalRelay,
      timeoutMs,
    });

    return {
      ...relayRes,
      transportUsed: 'relay',
      fallbackOccurred,
      fallbackReason,
    };
  }

  _startLanPolling() {
    this._stopLanPolling();
    const tick = async () => {
      if (this.closed || this.transport !== 'lan' || !this.activeLanEndpoint || !this.lanToken) return;
      if (this._lanPollInFlight) return;
      this._lanPollInFlight = true;
      try {
        const res = await httpJsonRequest(
          'POST',
          `${this.activeLanEndpoint}/api/support/v2/rooms/${encodeURIComponent(this.roomId)}/poll`,
          { sinceIndex: this._lanSinceIndex },
          {
            headers: { Authorization: `Bearer ${this.lanToken}` },
            pinnedCertFp: this.certFp,
            timeoutMs: DEFAULT_LAN_TIMEOUT_MS,
          }
        );
        if (res.status === 200 && res.data?.ok) {
          const msgs = Array.isArray(res.data.messages) ? res.data.messages : [];
          for (const msg of msgs) {
            this._handleIncomingFrame(msg);
          }
          if (Number.isInteger(res.data.nextIndex)) {
            this._lanSinceIndex = res.data.nextIndex;
          }
          if (res.data.burned) {
            this.emit('room_burned', { reason: 'MAX_FAILED_JOINS' });
          }
        }
      } catch (err) {
        if (err && err.code === 'TLS_PIN_MISMATCH') {
          this.emit('error', err);
          await this.close({ sendBye: false });
        }
      } finally {
        this._lanPollInFlight = false;
      }
    };
    this._lanPollTimer = setInterval(tick, this.pollIntervalMs);
    if (typeof this._lanPollTimer.unref === 'function') this._lanPollTimer.unref();
  }

  _stopLanPolling() {
    if (this._lanPollTimer) {
      clearInterval(this._lanPollTimer);
      this._lanPollTimer = null;
    }
  }

  _handleIncomingFrame(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'peer_joined') {
      this.emit('peer_joined', msg);
      return;
    }
    if (msg.type === 'peer_disconnected') {
      this.emit('peer_disconnected', msg);
      return;
    }
    if (msg.type === 'room_burned') {
      this.emit('room_burned', msg);
      return;
    }
    if (msg.type === 'error') {
      if (msg.code === 'AUTH_FAILED') {
        this.emit('auth_fail', msg);
      } else {
        this.emit('error', Object.assign(new Error(msg.code || 'Relay error'), { code: msg.code }));
      }
      return;
    }
    if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice' || msg.type === 'bye') {
      this.emit('signal', msg);
    }
  }

  async sendSignal(frame) {
    if (this.closed) {
      throw Object.assign(new Error('Signaling transport is closed'), { code: 'TRANSPORT_CLOSED' });
    }
    const serialized = validateAndSerializeSignalFrame(frame);

    if (this.transport === 'relay') {
      if (!this.ws || this.ws.readyState !== 1) {
        throw Object.assign(new Error('Relay WebSocket is not connected'), { code: 'WS_NOT_CONNECTED' });
      }
      this.ws.send(serialized);
      return { ok: true, transport: 'relay' };
    }

    if (this.transport === 'lan') {
      if (!this.activeLanEndpoint || !this.lanToken) {
        throw Object.assign(new Error('LAN endpoint is not connected'), { code: 'LAN_NOT_CONNECTED' });
      }
      const res = await httpJsonRequest(
        'POST',
        `${this.activeLanEndpoint}/api/support/v2/rooms/${encodeURIComponent(this.roomId)}/message`,
        frame,
        {
          headers: { Authorization: `Bearer ${this.lanToken}` },
          pinnedCertFp: this.certFp,
          timeoutMs: DEFAULT_LAN_TIMEOUT_MS,
        }
      );
      if (res.status < 200 || res.status >= 300 || !res.data?.ok) {
        const code = res.data?.code || res.data?.error || `HTTP_${res.status}`;
        throw Object.assign(new Error(`LAN signal rejected (${code})`), { code, status: res.status });
      }
      return { ok: true, transport: 'lan' };
    }

    throw Object.assign(new Error('No signaling transport active'), { code: 'NO_SIGNALING_TRANSPORT' });
  }

  async fetchTurnCredentials({ timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
    if (!this.relayUrl || !this.roomId || !this.memberToken) {
      throw Object.assign(new Error('Active relay membership is required to fetch TURN credentials'), {
        code: 'TURN_MEMBERSHIP_REQUIRED',
      });
    }
    const { httpBase } = normalizeRelayUrls(this.relayUrl, {
      allowInsecureLocalRelay: this.allowInsecureLocalRelay,
    });
    const res = await httpJsonRequest(
      'POST',
      `${httpBase}/v1/turn`,
      { roomId: this.roomId, memberToken: this.memberToken },
      { timeoutMs }
    );
    if (res.status < 200 || res.status >= 300 || !res.data?.ok) {
      const code = res.data?.error || `HTTP_${res.status}`;
      throw Object.assign(new Error(`TURN request failed (${code})`), { code, status: res.status });
    }
    return {
      ok: true,
      iceServers: Array.isArray(res.data.iceServers) ? res.data.iceServers : [],
      expiresAt: res.data.expiresAt || null,
      ttlSeconds: res.data.ttlSeconds || null,
    };
  }

  async close({ sendBye = true, sendAuthFail = false, reason = 'closed' } = {}) {
    if (this.closed) return;
    if (sendAuthFail && this.role === 'host') {
      try {
        await this.sendSignal({ type: 'auth_fail', reason });
      } catch (_) {}
    } else if (sendBye) {
      try {
        await this.sendSignal({ type: 'bye', reason });
      } catch (_) {}
    }
    this.closed = true;
    this._stopLanPolling();
    if (this.ws) {
      try {
        if (this.ws.readyState === 0 || this.ws.readyState === 1) {
          this.ws.close(1000, 'CLIENT_CLOSED');
        }
      } catch (_) {}
      this.ws = null;
    }
    this.memberToken = null;
    this.resumeToken = null;
    this.lanToken = null;
  }
}

module.exports = {
  SupportSignalingClient,
  sdpContainsMedia,
  normalizeRelayUrls,
  validateAndSerializeSignalFrame,
  assertNoForbiddenRelaySecrets,
  httpJsonRequest,
  MAX_SIGNAL_FRAME_BYTES,
};
