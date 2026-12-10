const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { getPrisma } = require('./db');

const MAX_BODY_BYTES = 64 * 1024; // 64 KB strict limit

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function safeJsonParse(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    return JSON.parse(raw);
  } catch (_) {
    return {};
  }
}

function clampNumber(val, min, max) {
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.min(max, Math.max(min, Math.round(num * 10) / 10));
}

class FleetManager {
  constructor(options = {}) {
    this.port = Number(options.port) || 18495;
    this.getPrisma = options.getPrisma || getPrisma;
    this.onlineWindowMs = Number(options.onlineWindowMs) || 60000;
    this.server = null;
    this.isListening = false;
    this.lastListenerError = null;
    this.enrollmentCodes = new Map();
  }

  getLanAddresses() {
    const ifaces = os.networkInterfaces();
    const addresses = [];
    for (const ifaceList of Object.values(ifaces)) {
      if (!Array.isArray(ifaceList)) continue;
      for (const iface of ifaceList) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address) {
          addresses.push(iface.address);
        }
      }
    }
    if (addresses.length === 0) {
      addresses.push('127.0.0.1');
    }
    return addresses;
  }

  purgeExpiredCodes() {
    const now = Date.now();
    for (const [code, entry] of this.enrollmentCodes.entries()) {
      if (entry.used || now > entry.expiresAt) {
        this.enrollmentCodes.delete(code);
      }
    }
  }

  /**
   * Generate a cryptographically random, single-use, time-limited enrollment code.
   */
  generateEnrollmentCode({ label = '', expiresInMs = 600000 } = {}) {
    this.purgeExpiredCodes();
    const ttl = Math.max(1000, Math.min(3600000, Number(expiresInMs) || 600000));
    const part1 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const part2 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = `CS-${part1}-${part2}`;
    const now = Date.now();
    const expiresAt = now + ttl;

    this.enrollmentCodes.set(code, {
      code,
      label: String(label || '').trim().slice(0, 64),
      createdAt: now,
      expiresAt,
      used: false
    });

    return {
      code,
      label: String(label || '').trim().slice(0, 64),
      expiresAt: new Date(expiresAt).toISOString(),
      expiresInMs: ttl,
      listenPort: this.port,
      hostAddresses: this.getLanAddresses(),
      listenerRunning: this.isListening
    };
  }

  verifyTokenHash(rawToken, storedSecret) {
    if (
      typeof rawToken !== 'string' ||
      !rawToken ||
      typeof storedSecret !== 'string' ||
      !storedSecret.startsWith('sha256:')
    ) {
      return false;
    }
    const expectedHex = storedSecret.slice(7);
    if (expectedHex.length !== 64) return false;
    const actualHex = sha256Hex(rawToken);
    const a = Buffer.from(actualHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /**
   * Enroll a remote device using a single-use enrollment code.
   * Stores only SHA-256(deviceToken) in SQLite Agent.credentialSecret.
   */
  async enrollDevice({ code, hostname, os: osName, arch, agentVersion } = {}) {
    const normalizedCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!normalizedCode) {
      return { ok: false, status: 400, error: 'Enrollment code is required' };
    }

    const entry = this.enrollmentCodes.get(normalizedCode);
    if (!entry) {
      return { ok: false, status: 401, error: 'Invalid or already consumed enrollment code' };
    }
    if (entry.used) {
      this.enrollmentCodes.delete(normalizedCode);
      return { ok: false, status: 401, error: 'Enrollment code already used' };
    }
    if (Date.now() > entry.expiresAt) {
      this.enrollmentCodes.delete(normalizedCode);
      return { ok: false, status: 401, error: 'Enrollment code expired' };
    }

    // Consume single-use code immediately before async DB write
    entry.used = true;
    this.enrollmentCodes.delete(normalizedCode);

    const prisma = this.getPrisma();
    if (!prisma) {
      return { ok: false, status: 500, error: 'Local database unavailable' };
    }

    const cleanHostname = String(hostname || 'Unnamed-Device').trim().slice(0, 128) || 'Unnamed-Device';
    const cleanOs = String(osName || 'Unknown OS').trim().slice(0, 128);
    const cleanArch = String(arch || '').trim().slice(0, 32);
    const cleanVersion = String(agentVersion || '1.0.0').trim().slice(0, 32);
    const osBuild = cleanArch ? `${cleanOs} (${cleanArch})` : cleanOs;

    const deviceId = crypto.randomUUID();
    const deviceToken = crypto.randomBytes(32).toString('hex');
    const hashedSecret = `sha256:${sha256Hex(deviceToken)}`;

    const meta = {
      fleetEnrolled: true,
      label: entry.label || cleanHostname,
      os: cleanOs,
      arch: cleanArch,
      agentVersion: cleanVersion,
      revoked: false,
      telemetry: null
    };

    const created = await prisma.agent.create({
      data: {
        id: deviceId,
        hostname: cleanHostname,
        osBuild,
        credentialSecret: hashedSecret,
        isActive: true,
        hasAdminPrivileges: false,
        latestTelemetryData: JSON.stringify(meta)
      }
    });

    return {
      ok: true,
      status: 200,
      deviceId: created.id,
      deviceToken,
      hostname: created.hostname,
      enrolledAt: created.enrolledAt
    };
  }

  /**
   * Authenticate a remote device via SHA-256(deviceToken) and update latest telemetry.
   */
  async recordHeartbeat({ deviceId, deviceToken, telemetry = {} } = {}) {
    const cleanId = typeof deviceId === 'string' ? deviceId.trim() : '';
    const cleanToken = typeof deviceToken === 'string' ? deviceToken.trim() : '';
    if (!cleanId || !cleanToken) {
      return { ok: false, status: 401, error: 'Device credentials required' };
    }

    const prisma = this.getPrisma();
    if (!prisma) {
      return { ok: false, status: 500, error: 'Local database unavailable' };
    }

    const agent = await prisma.agent.findUnique({ where: { id: cleanId } });
    if (!agent || !agent.isActive || !this.verifyTokenHash(cleanToken, agent.credentialSecret)) {
      return { ok: false, status: 401, error: 'Unauthorized or revoked device' };
    }

    const existingMeta = safeJsonParse(agent.latestTelemetryData);
    const sanitizedTelemetry = {
      cpuLoadPercent: clampNumber(telemetry?.cpuLoadPercent ?? telemetry?.cpu, 0, 100),
      memUsagePercent: clampNumber(telemetry?.memUsagePercent ?? telemetry?.ram, 0, 100),
      diskUsagePercent: clampNumber(telemetry?.diskUsagePercent ?? telemetry?.disk, 0, 100),
      uptimeSeconds: clampNumber(telemetry?.uptimeSeconds ?? telemetry?.uptime, 0, 1e9),
      rxMbps: clampNumber(telemetry?.rxMbps, 0, 100000),
      txMbps: clampNumber(telemetry?.txMbps, 0, 100000),
      updatedAt: new Date().toISOString()
    };

    const nextMeta = {
      ...existingMeta,
      fleetEnrolled: true,
      telemetry: sanitizedTelemetry
    };

    const now = new Date();
    await prisma.agent.update({
      where: { id: cleanId },
      data: {
        lastSeenAt: now,
        latestTelemetryData: JSON.stringify(nextMeta)
      }
    });

    return {
      ok: true,
      status: 200,
      deviceId: cleanId,
      deviceStatus: 'ONLINE',
      lastSeenAt: now.toISOString()
    };
  }

  /**
   * List all remote fleet devices without exposing credential hashes.
   */
  async listDevices() {
    const prisma = this.getPrisma();
    if (!prisma) return [];

    const agents = await prisma.agent.findMany({
      orderBy: { enrolledAt: 'desc' }
    });

    const now = Date.now();
    const devices = [];

    for (const agent of agents) {
      const meta = safeJsonParse(agent.latestTelemetryData);
      const isRemoteFleet =
        meta.fleetEnrolled === true ||
        String(agent.credentialSecret || '').startsWith('sha256:') ||
        String(agent.credentialSecret || '').startsWith('REVOKED:');

      if (!isRemoteFleet) continue;

      const isRevoked =
        !agent.isActive ||
        meta.revoked === true ||
        String(agent.credentialSecret || '').startsWith('REVOKED:');

      const lastSeenMs = agent.lastSeenAt ? new Date(agent.lastSeenAt).getTime() : 0;
      let status = 'OFFLINE';
      if (isRevoked) {
        status = 'REVOKED';
      } else if (now - lastSeenMs <= this.onlineWindowMs) {
        status = 'ONLINE';
      }

      devices.push({
        id: agent.id,
        hostname: agent.hostname,
        label: meta.label || agent.hostname,
        osBuild: agent.osBuild || meta.os || 'Unknown OS',
        arch: meta.arch || '',
        agentVersion: meta.agentVersion || '',
        status,
        enrolledAt: agent.enrolledAt ? new Date(agent.enrolledAt).toISOString() : null,
        lastSeenAt: agent.lastSeenAt ? new Date(agent.lastSeenAt).toISOString() : null,
        telemetry: meta.telemetry || null
      });
    }

    return devices;
  }

  /**
   * Immediately revoke a device and invalidate its stored token hash.
   */
  async revokeDevice(deviceId) {
    const cleanId = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!cleanId) {
      return { success: false, error: 'Device ID required' };
    }

    const prisma = this.getPrisma();
    if (!prisma) {
      return { success: false, error: 'Local database unavailable' };
    }

    const existing = await prisma.agent.findUnique({ where: { id: cleanId } });
    if (!existing) {
      return { success: false, error: 'Device not found' };
    }

    const meta = safeJsonParse(existing.latestTelemetryData);
    meta.revoked = true;
    meta.revokedAt = new Date().toISOString();

    await prisma.agent.update({
      where: { id: cleanId },
      data: {
        isActive: false,
        credentialSecret: `REVOKED:${crypto.randomBytes(16).toString('hex')}`,
        latestTelemetryData: JSON.stringify(meta)
      }
    });

    return { success: true, deviceId: cleanId, status: 'REVOKED' };
  }

  readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let body = '';
      let byteLength = 0;
      let settled = false;

      req.on('data', (chunk) => {
        if (settled) return;
        byteLength += Buffer.byteLength(chunk);
        if (byteLength > MAX_BODY_BYTES) {
          settled = true;
          const err = new Error('Payload too large (limit 64 KB)');
          err.statusCode = 413;
          req.destroy();
          reject(err);
          return;
        }
        body += chunk.toString('utf8');
      });

      req.on('end', () => {
        if (settled) return;
        settled = true;
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch (_) {
          const err = new Error('Invalid JSON payload');
          err.statusCode = 400;
          reject(err);
        }
      });

      req.on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });
    });
  }

  async handleHttpRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);

    if (req.method === 'POST' && url.pathname === '/api/fleet/enroll') {
      try {
        const payload = await this.readJsonBody(req);
        const result = await this.enrollDevice(payload);
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        const status = err.statusCode || 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message || 'Enrollment error' }));
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/fleet/heartbeat') {
      try {
        const payload = await this.readJsonBody(req);
        const authHeader = req.headers['authorization'];
        const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';
        const deviceToken = payload.deviceToken || bearer;
        const result = await this.recordHeartbeat({
          deviceId: payload.deviceId,
          deviceToken,
          telemetry: payload.telemetry
        });
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        const status = err.statusCode || 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message || 'Heartbeat error' }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
  }

  /**
   * Start opt-in LAN HTTP receiver (0.0.0.0) on configured port.
   */
  startListener(port = this.port) {
    if (this.server && this.isListening) {
      return Promise.resolve({
        success: true,
        running: true,
        port: this.port,
        hostAddresses: this.getLanAddresses(),
        error: null
      });
    }

    this.port = Number(port) || this.port;
    this.lastListenerError = null;

    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        this.handleHttpRequest(req, res);
      });

      const onStartupError = (err) => {
        this.isListening = false;
        this.server = null;
        this.lastListenerError =
          err.code === 'EADDRINUSE'
            ? `Port ${this.port} is already in use by another process`
            : String(err.message || err);
        resolve({
          success: false,
          running: false,
          port: this.port,
          hostAddresses: this.getLanAddresses(),
          error: this.lastListenerError
        });
      };

      srv.once('error', onStartupError);
      srv.listen(this.port, '0.0.0.0', () => {
        srv.removeListener('error', onStartupError);
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        this.server = srv;
        this.isListening = true;
        this.lastListenerError = null;
        srv.on('error', (err) => {
          this.lastListenerError = String(err.message || err);
        });
        resolve({
          success: true,
          running: true,
          port: this.port,
          hostAddresses: this.getLanAddresses(),
          error: null
        });
      });
    });
  }

  stopListener() {
    if (!this.server) {
      this.isListening = false;
      return Promise.resolve({
        success: true,
        running: false,
        port: this.port,
        hostAddresses: this.getLanAddresses(),
        error: null
      });
    }

    return new Promise((resolve) => {
      const srv = this.server;
      this.server = null;
      this.isListening = false;
      srv.close(() => {
        resolve({
          success: true,
          running: false,
          port: this.port,
          hostAddresses: this.getLanAddresses(),
          error: null
        });
      });
    });
  }

  async getStatus() {
    let deviceCounts = { total: 0, online: 0, offline: 0, revoked: 0 };
    try {
      const devices = await this.listDevices();
      deviceCounts = {
        total: devices.length,
        online: devices.filter((d) => d.status === 'ONLINE').length,
        offline: devices.filter((d) => d.status === 'OFFLINE').length,
        revoked: devices.filter((d) => d.status === 'REVOKED').length
      };
    } catch (_) {}

    return {
      running: this.isListening,
      port: this.port,
      hostAddresses: this.getLanAddresses(),
      lastError: this.lastListenerError,
      deviceCounts
    };
  }
}

const fleetManager = new FleetManager();

module.exports = { FleetManager, fleetManager };
