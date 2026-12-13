const http = require('http');
const https = require('https');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { getPrisma } = require('./db');
const { remoteSupportManager } = require('./remoteSupportManager');
const { getOrCreateLanCertificate } = require('./tlsManager');

const RATE_LIMIT_WINDOW_MS = 15000;
const RATE_LIMIT_MAX_REQS = 90;

const MAX_BODY_BYTES = 64 * 1024; // 64 KB strict limit
const ALLOWED_DIAGNOSTIC_ACTIONS = Object.freeze(new Set(['COLLECT_SYSTEM_DIAGNOSTICS']));
const DEFAULT_IDLE_AUTO_OFF_MINUTES = 30;
const MIN_IDLE_AUTO_OFF_MINUTES = 5;
const MAX_IDLE_AUTO_OFF_MINUTES = 240;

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

function clampIdleMinutes(val) {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num)) return DEFAULT_IDLE_AUTO_OFF_MINUTES;
  return Math.min(MAX_IDLE_AUTO_OFF_MINUTES, Math.max(MIN_IDLE_AUTO_OFF_MINUTES, num));
}

function isPrivateIpv4Address(ip) {
  if (typeof ip !== 'string') return false;
  const clean = ip.trim();
  if (!net.isIPv4(clean)) return false;
  const parts = clean.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isAllowedBindAddress(host) {
  if (typeof host !== 'string') return false;
  const clean = host.trim();
  if (!clean) return false;
  if (clean === '127.0.0.1') return true;
  return isPrivateIpv4Address(clean);
}

function listPrivateIpv4Interfaces(interfacesProvider = os.networkInterfaces) {
  let ifaces = {};
  try {
    ifaces = typeof interfacesProvider === 'function' ? interfacesProvider() : {};
  } catch (_) {
    ifaces = {};
  }
  const results = [];
  for (const [name, ifaceList] of Object.entries(ifaces || {})) {
    if (!Array.isArray(ifaceList)) continue;
    for (const iface of ifaceList) {
      if (iface && iface.family === 'IPv4' && !iface.internal && isPrivateIpv4Address(iface.address)) {
        results.push({
          name,
          address: iface.address,
          netmask: iface.netmask || null
        });
      }
    }
  }
  return results;
}

function normalizeNetworkCategory(rawCategory) {
  if (rawCategory === 0 || rawCategory === '0') return 'Public';
  if (rawCategory === 1 || rawCategory === '1') return 'Private';
  if (rawCategory === 2 || rawCategory === '2') return 'DomainAuthenticated';
  if (typeof rawCategory === 'string') {
    const clean = rawCategory.trim().toLowerCase();
    if (clean === 'public') return 'Public';
    if (clean === 'private') return 'Private';
    if (clean === 'domainauthenticated' || clean === 'domain') return 'DomainAuthenticated';
  }
  return 'Unknown';
}

function defaultWindowsProfileProvider() {
  if (process.platform !== 'win32') {
    return Promise.resolve({ ok: true, profiles: [] });
  }
  return new Promise((resolve) => {
    const psCmd = 'Get-NetConnectionProfile | Select-Object Name,InterfaceAlias,NetworkCategory,IPv4Connectivity | ConvertTo-Json -Compress';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { timeout: 5000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, error: err.message || 'Get-NetConnectionProfile failed', profiles: [] });
          return;
        }
        const raw = String(stdout || '').trim();
        if (!raw) {
          resolve({ ok: true, profiles: [] });
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolve({ ok: true, profiles: list });
        } catch (parseErr) {
          resolve({ ok: false, error: parseErr.message || 'Invalid network profile JSON', profiles: [] });
        }
      }
    );
  });
}

async function checkNetworkProfileSafety(profileProvider = defaultWindowsProfileProvider) {
  let result;
  try {
    result = await profileProvider();
  } catch (err) {
    return {
      allowed: false,
      status: 'UNKNOWN',
      profiles: [],
      reason: `Unable to verify Windows network profile (${err?.message || 'query error'}). Refusing LAN bind to stay safe.`
    };
  }

  if (!result || result.ok === false) {
    return {
      allowed: false,
      status: 'UNKNOWN',
      profiles: [],
      reason: `Cannot verify Windows network profile (${result?.error || 'unavailable'}). Switch to a verified Private network or use 127.0.0.1 loopback.`
    };
  }

  const rawProfiles = Array.isArray(result.profiles) ? result.profiles : [];
  const profiles = rawProfiles.map((p) => {
    const category = normalizeNetworkCategory(p?.NetworkCategory ?? p?.category ?? p?.rawCategory);
    return {
      name: String(p?.Name || p?.name || 'Network').trim(),
      interfaceAlias: String(p?.InterfaceAlias || p?.interfaceAlias || '').trim(),
      category
    };
  });

  const publicProfiles = profiles.filter((p) => p.category === 'Public');
  if (publicProfiles.length > 0) {
    const first = publicProfiles[0];
    const ifacePart = first.interfaceAlias ? ` (${first.interfaceAlias})` : '';
    return {
      allowed: false,
      status: 'PUBLIC',
      profiles,
      reason: `Blocked on Public Wi-Fi/Network: "${first.name}"${ifacePart} is marked Public. Switch Windows Network Profile to Private before enabling LAN access.`
    };
  }

  const hasDomain = profiles.some((p) => p.category === 'DomainAuthenticated');
  const hasPrivate = profiles.some((p) => p.category === 'Private');
  return {
    allowed: true,
    status: hasDomain ? 'DOMAIN' : hasPrivate ? 'PRIVATE' : 'NONE',
    profiles,
    reason: null
  };
}

function encodeEnrollmentToken(payload) {
  const json = JSON.stringify(payload);
  return `CSENROLL1.${Buffer.from(json, 'utf8').toString('base64url')}`;
}

function decodeEnrollmentToken(token) {
  if (typeof token !== 'string' || !token.startsWith('CSENROLL1.')) {
    return { ok: false, error: 'Token must start with CSENROLL1.' };
  }
  const b64 = token.slice('CSENROLL1.'.length).trim();
  if (!b64) {
    return { ok: false, error: 'Empty enrollment token payload' };
  }
  try {
    const decoded = Buffer.from(b64, 'base64url').toString('utf8');
    const data = JSON.parse(decoded);
    if (!data || typeof data !== 'object' || data.v !== 1) {
      return { ok: false, error: 'Unsupported enrollment token version' };
    }
    const cleanCode = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
    const port = Number(data.port);
    const certFp = typeof data.certFp === 'string' ? data.certFp.replace(/[:\s-]/g, '').toUpperCase() : '';
    if (!cleanCode || !Number.isInteger(port) || port < 1 || port > 65535 || !/^[0-9A-F]{64}$/.test(certFp)) {
      return { ok: false, error: 'Malformed enrollment token fields' };
    }
    return {
      ok: true,
      data: {
        v: 1,
        code: cleanCode,
        host: typeof data.host === 'string' ? data.host.trim() : '',
        ip: typeof data.ip === 'string' ? data.ip.trim() : '',
        port,
        certFp,
        exp: Number(data.exp) || 0
      }
    };
  } catch (err) {
    return { ok: false, error: `Failed to decode enrollment token: ${err.message}` };
  }
}

class FleetManager {
  constructor(options = {}) {
    this.port = options.port === 0 ? 0 : (Number(options.port) || 18495);
    this.defaultBindHost = options.host || options.defaultBindHost || null;
    this.getPrisma = options.getPrisma || getPrisma;
    this.onlineWindowMs = Number(options.onlineWindowMs) || 60000;
    this.remoteSupportManager = options.remoteSupportManager || remoteSupportManager;
    this.useTls = options.useTls !== false;
    this.tlsDir = options.tlsDir || null;
    this.safeStorage = options.safeStorage;
    this.profileProvider = options.profileProvider || defaultWindowsProfileProvider;
    this.interfacesProvider = options.interfacesProvider || os.networkInterfaces;
    this.enforceProfileOnLoopback = Boolean(options.enforceProfileOnLoopback);
    this.isSupportSessionActive =
      typeof options.isSupportSessionActive === 'function'
        ? options.isSupportSessionActive
        : () => Boolean(this.remoteSupportManager && typeof this.remoteSupportManager.hasActiveSession === 'function' && this.remoteSupportManager.hasActiveSession());
    this.auditLogger = typeof options.auditLogger === 'function' ? options.auditLogger : null;
    this.onStatusChanged = typeof options.onStatusChanged === 'function' ? options.onStatusChanged : null;
    this.idleAutoOffMinutes = clampIdleMinutes(options.idleAutoOffMinutes ?? DEFAULT_IDLE_AUTO_OFF_MINUTES);
    this.idleAutoOffMsOverride =
      Number.isFinite(Number(options.idleAutoOffMs)) && Number(options.idleAutoOffMs) > 0
        ? Number(options.idleAutoOffMs)
        : null;
    this.idleCheckIntervalMs =
      Number.isFinite(Number(options.idleCheckIntervalMs)) && Number(options.idleCheckIntervalMs) > 0
        ? Number(options.idleCheckIntervalMs)
        : 15000;
    this.tlsInfo = null;
    this.rateLimitBuckets = new Map();
    this.server = null;
    this.isListening = false;
    this.boundHost = null;
    this.lastListenerError = null;
    this.lastNetworkProfile = null;
    this.lastActivityAt = null;
    this.lastAutoOffAt = null;
    this.idleTimer = null;
    this.enrollmentCodes = new Map();
  }

  _ensureTlsInfo() {
    if (!this.useTls) return null;
    if (!this.tlsInfo) {
      const opts = this.safeStorage !== undefined ? { safeStorage: this.safeStorage } : {};
      this.tlsInfo = getOrCreateLanCertificate(this.tlsDir, opts);
    }
    return this.tlsInfo;
  }

  getTlsFingerprint() {
    const info = this._ensureTlsInfo();
    return info ? info.fingerprint256 : null;
  }

  getTlsKeyProtection() {
    if (!this.useTls) {
      return {
        storageMode: 'disabled',
        protectedAtRest: false,
        migratedFromPlaintext: false,
        detail: 'TLS disabled on this listener',
      };
    }
    const info = this._ensureTlsInfo();
    return info?.keyProtection || null;
  }

  _checkRateLimit(clientIp) {
    const ip = String(clientIp || 'unknown');
    const now = Date.now();
    let bucket = this.rateLimitBuckets.get(ip);
    if (!bucket || now - bucket.windowStart > RATE_LIMIT_WINDOW_MS) {
      bucket = { windowStart: now, count: 0 };
      this.rateLimitBuckets.set(ip, bucket);
    }
    bucket.count += 1;
    if (this.rateLimitBuckets.size > 500) {
      for (const [k, b] of this.rateLimitBuckets.entries()) {
        if (now - b.windowStart > RATE_LIMIT_WINDOW_MS) this.rateLimitBuckets.delete(k);
      }
    }
    return bucket.count <= RATE_LIMIT_MAX_REQS;
  }

  _recordAudit(actionLabel, details = {}) {
    if (typeof this.auditLogger !== 'function') return;
    try {
      Promise.resolve(
        this.auditLogger({
          itemId: 'fleet-listener',
          status: 'ACKNOWLEDGED',
          actionLabel,
          details,
        })
      ).catch(() => {});
    } catch (_) {}
  }

  _emitStatusChanged(reason = 'updated') {
    if (typeof this.onStatusChanged !== 'function') return;
    try {
      Promise.resolve(this.getStatus())
        .then((status) => {
          this.onStatusChanged({ ...status, reason });
        })
        .catch(() => {});
    } catch (_) {}
  }

  getEffectiveIdleMs() {
    return this.idleAutoOffMsOverride || this.idleAutoOffMinutes * 60 * 1000;
  }

  setIdleAutoOffMinutes(minutes) {
    this.idleAutoOffMinutes = clampIdleMinutes(minutes);
    if (this.isListening) {
      this._startIdleTimer();
    }
    this._emitStatusChanged('idle_config_updated');
    return {
      ok: true,
      idleAutoOffMinutes: this.idleAutoOffMinutes
    };
  }

  touchListenerActivity() {
    if (this.isListening) {
      this.lastActivityAt = Date.now();
    }
  }

  _clearIdleTimer() {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _startIdleTimer() {
    this._clearIdleTimer();
    this.idleTimer = setInterval(() => {
      this._checkIdleTimeout().catch(() => {});
    }, this.idleCheckIntervalMs);
    if (typeof this.idleTimer.unref === 'function') {
      this.idleTimer.unref();
    }
  }

  async _checkIdleTimeout() {
    if (!this.isListening || !this.server || !this.lastActivityAt) return;
    try {
      if (this.isSupportSessionActive()) {
        return;
      }
    } catch (_) {}
    const elapsed = Date.now() - this.lastActivityAt;
    if (elapsed < this.getEffectiveIdleMs()) return;

    const snapshotPort = this.port;
    const snapshotHost = this.boundHost;
    this.lastAutoOffAt = new Date().toISOString();
    this.lastListenerError = `Listener automatically stopped after ${this.idleAutoOffMinutes} min of inactivity.`;
    this._recordAudit('FLEET_LISTENER_AUTO_OFF_IDLE', {
      port: snapshotPort,
      boundHost: snapshotHost,
      idleAutoOffMinutes: this.idleAutoOffMinutes,
      elapsedMs: elapsed
    });
    await this.stopListener('idle_auto_off');
    this._emitStatusChanged('idle_auto_off');
  }

  getLanAddresses() {
    const priv = listPrivateIpv4Interfaces(this.interfacesProvider);
    if (priv.length > 0) {
      return priv.map((iface) => iface.address);
    }
    return ['127.0.0.1'];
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
   * Generate a cryptographically random, single-use, time-limited enrollment code
   * plus a single portable CSENROLL1.<base64url> enrollment token.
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

    const hostAddresses = this.getLanAddresses();
    const preferredIp =
      this.boundHost && isPrivateIpv4Address(this.boundHost)
        ? this.boundHost
        : hostAddresses[0] || '127.0.0.1';
    const tlsFingerprint = this.getTlsFingerprint();
    const hostName = os.hostname();
    const tokenPayload = {
      v: 1,
      code,
      host: hostName,
      ip: preferredIp,
      port: this.port,
      certFp: tlsFingerprint,
      exp: expiresAt
    };
    const enrollmentToken = tlsFingerprint ? encodeEnrollmentToken(tokenPayload) : null;
    const enrollCommand = enrollmentToken
      ? `node agent/cybershield-agent.js enroll ${enrollmentToken}`
      : null;

    return {
      code,
      label: String(label || '').trim().slice(0, 64),
      expiresAt: new Date(expiresAt).toISOString(),
      expiresInMs: ttl,
      listenPort: this.port,
      boundHost: this.boundHost,
      hostName,
      preferredIp,
      protocol: this.useTls ? 'https' : 'http',
      tlsFingerprint,
      hostAddresses,
      listenerRunning: this.isListening,
      enrollmentToken,
      enrollCommand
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

    // Fetch up to 3 pending allowlisted diagnostic commands for delivery
    const commands = [];
    if (prisma.agentCommand && typeof prisma.agentCommand.findMany === 'function') {
      const pendingRows = await prisma.agentCommand.findMany({
        where: { agentId: cleanId, status: 'PENDING' },
        orderBy: { createdAt: 'asc' },
        take: 3
      });

      for (const row of pendingRows) {
        const parsedCmd = safeJsonParse(row.command);
        if (!ALLOWED_DIAGNOSTIC_ACTIONS.has(parsedCmd.action)) {
          continue;
        }
        parsedCmd.deliveredAt = now.toISOString();
        await prisma.agentCommand.update({
          where: { id: row.id },
          data: {
            status: 'DELIVERED',
            command: JSON.stringify(parsedCmd)
          }
        });
        commands.push({
          id: row.id,
          action: parsedCmd.action,
          requestedAt: parsedCmd.requestedAt || null
        });
      }
    }

    return {
      ok: true,
      status: 200,
      deviceId: cleanId,
      deviceStatus: 'ONLINE',
      lastSeenAt: now.toISOString(),
      commands
    };
  }

  /**
   * Enqueue an allowlisted, read-only diagnostic job for a registered active device.
   */
  async requestRemoteDiagnostics({ deviceId, action = 'COLLECT_SYSTEM_DIAGNOSTICS', requestedBy = 'local-owner' } = {}) {
    const cleanAction = typeof action === 'string' ? action.trim() : '';
    if (!ALLOWED_DIAGNOSTIC_ACTIONS.has(cleanAction)) {
      return {
        success: false,
        status: 400,
        error: `Action '${cleanAction || 'UNKNOWN'}' is not permitted by diagnostic allowlist`
      };
    }

    const cleanId = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!cleanId) {
      return { success: false, status: 400, error: 'Device ID is required' };
    }

    const prisma = this.getPrisma();
    if (!prisma) {
      return { success: false, status: 500, error: 'Local database unavailable' };
    }

    const agent = await prisma.agent.findUnique({ where: { id: cleanId } });
    if (!agent) {
      return { success: false, status: 404, error: 'Device not found' };
    }
    if (!agent.isActive || String(agent.credentialSecret || '').startsWith('REVOKED:')) {
      return { success: false, status: 403, error: 'Cannot run diagnostics on a revoked device' };
    }

    const commandId = crypto.randomUUID();
    const payload = {
      action: cleanAction,
      requestedBy: String(requestedBy || 'local-owner').slice(0, 64),
      requestedAt: new Date().toISOString(),
      deliveredAt: null,
      completedAt: null,
      report: null,
      error: null
    };

    const created = await prisma.agentCommand.create({
      data: {
        id: commandId,
        agentId: cleanId,
        command: JSON.stringify(payload),
        status: 'PENDING'
      }
    });

    return {
      success: true,
      status: 200,
      commandId: created.id,
      deviceId: cleanId,
      action: cleanAction,
      jobStatus: created.status,
      createdAt: created.createdAt ? new Date(created.createdAt).toISOString() : payload.requestedAt
    };
  }

  /**
   * Accept and persist a structured diagnostic report from an authenticated device.
   * Enforces device ownership (command.agentId === authenticated deviceId).
   */
  async submitDiagnosticResult({ deviceId, deviceToken, commandId, status = 'COMPLETED', report = null } = {}) {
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

    const cleanCmdId = typeof commandId === 'string' ? commandId.trim() : '';
    if (!cleanCmdId) {
      return { ok: false, status: 400, error: 'commandId is required' };
    }

    const cmdRecord = await prisma.agentCommand.findUnique({ where: { id: cleanCmdId } });
    if (!cmdRecord) {
      return { ok: false, status: 404, error: 'Diagnostic command not found' };
    }
    if (cmdRecord.agentId !== cleanId) {
      return { ok: false, status: 403, error: 'Forbidden: Command does not belong to authenticated device' };
    }

    const parsedCmd = safeJsonParse(cmdRecord.command);
    if (!ALLOWED_DIAGNOSTIC_ACTIONS.has(parsedCmd.action)) {
      return { ok: false, status: 400, error: 'Command action is not allowlisted' };
    }

    const finalStatus = status === 'FAILED' ? 'FAILED' : 'COMPLETED';
    const serializedReport = report ? JSON.stringify(report) : '';
    if (Buffer.byteLength(serializedReport, 'utf8') > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Diagnostic report exceeds 64 KB limit' };
    }

    parsedCmd.completedAt = new Date().toISOString();
    parsedCmd.report = finalStatus === 'COMPLETED' ? report : null;
    parsedCmd.error = finalStatus === 'FAILED' ? String(report?.error || 'Remote collection failed').slice(0, 240) : null;

    await prisma.agentCommand.update({
      where: { id: cleanCmdId },
      data: {
        status: finalStatus,
        command: JSON.stringify(parsedCmd)
      }
    });

    return {
      ok: true,
      status: 200,
      commandId: cleanCmdId,
      jobStatus: finalStatus
    };
  }

  /**
   * Return recent allowlisted diagnostic job history and latest completed report for a device.
   */
  async getDeviceDiagnostics(deviceId) {
    const cleanId = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!cleanId) {
      return { deviceId: '', latestReport: null, latestJobStatus: null, history: [] };
    }

    const prisma = this.getPrisma();
    if (!prisma || !prisma.agentCommand) {
      return { deviceId: cleanId, latestReport: null, latestJobStatus: null, history: [] };
    }

    const rows = await prisma.agentCommand.findMany({
      where: { agentId: cleanId },
      orderBy: { createdAt: 'desc' },
      take: 20
    });

    const history = [];
    let latestReport = null;

    for (const row of rows) {
      const parsed = safeJsonParse(row.command);
      if (!ALLOWED_DIAGNOSTIC_ACTIONS.has(parsed.action)) continue;

      if (!latestReport && row.status === 'COMPLETED' && parsed.report) {
        latestReport = {
          commandId: row.id,
          completedAt: parsed.completedAt || null,
          report: parsed.report
        };
      }

      history.push({
        id: row.id,
        action: parsed.action,
        status: row.status,
        requestedBy: parsed.requestedBy || 'local-owner',
        requestedAt: parsed.requestedAt || (row.createdAt ? new Date(row.createdAt).toISOString() : null),
        deliveredAt: parsed.deliveredAt || null,
        completedAt: parsed.completedAt || null,
        error: parsed.error || null
      });
    }

    return {
      deviceId: cleanId,
      latestJobStatus: history.length > 0 ? history[0].status : null,
      latestReport,
      history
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
      const HARD_DESTROY_BYTES = MAX_BODY_BYTES * 8;
      let body = '';
      let byteLength = 0;
      let tooLarge = Number(req.headers['content-length']) > MAX_BODY_BYTES;
      let settled = false;

      req.on('data', (chunk) => {
        if (settled) return;
        byteLength += Buffer.byteLength(chunk);
        if (byteLength > HARD_DESTROY_BYTES) {
          settled = true;
          const err = new Error('Payload too large (limit 64 KB)');
          err.statusCode = 413;
          req.destroy();
          reject(err);
          return;
        }
        if (byteLength > MAX_BODY_BYTES) {
          tooLarge = true;
          body = '';
          return;
        }
        if (!tooLarge) {
          body += chunk.toString('utf8');
        }
      });

      req.on('end', () => {
        if (settled) return;
        settled = true;
        if (tooLarge) {
          const err = new Error('Payload too large (limit 64 KB)');
          err.statusCode = 413;
          reject(err);
          return;
        }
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

  resolveSupportCors(originHeader) {
    if (!originHeader || typeof originHeader !== 'string') {
      return { allowed: true, headers: {} };
    }
    const clean = originHeader.trim();
    const isElectronApp = clean === 'app://-';
    let isLocalhost = false;
    try {
      const parsed = new URL(clean);
      isLocalhost =
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    } catch (_) {
      isLocalhost = false;
    }
    if (!isElectronApp && !isLocalhost) {
      return { allowed: false, headers: {} };
    }
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': clean,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        Vary: 'Origin'
      }
    };
  }

  async handleHttpRequest(req, res) {
    const clientIp = req.socket?.remoteAddress || '127.0.0.1';
    if (!this._checkRateLimit(clientIp)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Too many requests; rate limit exceeded' }));
      return;
    }

    const proto = this.useTls ? 'https' : 'http';
    const url = new URL(req.url, `${proto}://${req.headers.host || '127.0.0.1'}`);

    if (url.pathname.startsWith('/api/support/')) {
      const cors = this.resolveSupportCors(req.headers.origin);
      if (!cors.allowed) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Origin not allowed for remote support bridge' }));
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors.headers);
        res.end();
        return;
      }
      this.touchListenerActivity();
      await this.remoteSupportManager.handleHttpRequest(
        req,
        res,
        url,
        (r) => this.readJsonBody(r),
        cors.headers,
        clientIp
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/fleet/enroll') {
      this.touchListenerActivity();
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
      this.touchListenerActivity();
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

    if (req.method === 'POST' && url.pathname === '/api/fleet/diagnostics-result') {
      this.touchListenerActivity();
      try {
        const payload = await this.readJsonBody(req);
        const authHeader = req.headers['authorization'];
        const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';
        const deviceToken = payload.deviceToken || bearer;
        const result = await this.submitDiagnosticResult({
          deviceId: payload.deviceId,
          deviceToken,
          commandId: payload.commandId,
          status: payload.status,
          report: payload.report
        });
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        const status = err.statusCode || 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message || 'Diagnostic submission error' }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
  }

  /**
   * Start opt-in LAN HTTP(S) receiver strictly on a validated RFC 1918 private IPv4
   * interface or explicit 127.0.0.1 loopback (never 0.0.0.0 or ::).
   * Non-loopback LAN binding is refused on Public Windows network profiles.
   */
  async startListener(portOrOptions = this.port, extraOptions = {}) {
    let opts = {};
    if (portOrOptions && typeof portOrOptions === 'object') {
      opts = { ...portOrOptions };
    } else {
      opts = { ...(extraOptions || {}) };
      if (portOrOptions !== undefined && portOrOptions !== null) {
        opts.port = portOrOptions;
      }
    }

    if (this.server && this.isListening) {
      return {
        success: true,
        running: true,
        port: this.port,
        boundHost: this.boundHost,
        protocol: this.useTls ? 'https' : 'http',
        tlsFingerprint: this.getTlsFingerprint(),
        hostAddresses: this.getLanAddresses(),
        networkProfile: this.lastNetworkProfile,
        idleAutoOffMinutes: this.idleAutoOffMinutes,
        error: null
      };
    }

    const requestedPort = opts.port !== undefined && opts.port !== null ? Number(opts.port) : this.port;
    if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
      this.lastListenerError = 'Invalid listener port';
      return {
        success: false,
        running: false,
        code: 'INVALID_PORT',
        port: this.port,
        boundHost: null,
        protocol: this.useTls ? 'https' : 'http',
        tlsFingerprint: this.getTlsFingerprint(),
        hostAddresses: this.getLanAddresses(),
        networkProfile: this.lastNetworkProfile,
        idleAutoOffMinutes: this.idleAutoOffMinutes,
        error: this.lastListenerError
      };
    }
    this.port = requestedPort;

    const requestedHost =
      typeof opts.host === 'string' && opts.host.trim()
        ? opts.host.trim()
        : this.defaultBindHost
          ? String(this.defaultBindHost).trim()
          : null;

    let candidateHost = null;
    if (requestedHost !== null) {
      if (!isAllowedBindAddress(requestedHost)) {
        this.lastListenerError =
          `Refused insecure bind address "${requestedHost}". CyberShield only binds to RFC 1918 private IPv4 interfaces or 127.0.0.1 (never 0.0.0.0 or public IPs).`;
        this._recordAudit('FLEET_LISTENER_BLOCKED_INSECURE_BIND', {
          requestedHost,
          port: this.port
        });
        return {
          success: false,
          running: false,
          code: 'INSECURE_BIND_ADDRESS',
          port: this.port,
          boundHost: null,
          protocol: this.useTls ? 'https' : 'http',
          tlsFingerprint: this.getTlsFingerprint(),
          hostAddresses: this.getLanAddresses(),
          networkProfile: this.lastNetworkProfile,
          idleAutoOffMinutes: this.idleAutoOffMinutes,
          error: this.lastListenerError
        };
      }
      candidateHost = requestedHost;
    } else {
      const privIfaces = listPrivateIpv4Interfaces(this.interfacesProvider);
      if (privIfaces.length === 0) {
        this.lastListenerError =
          'No active private RFC 1918 LAN interface found. Connect to a Private Wi-Fi/Ethernet network or select 127.0.0.1 for local testing.';
        return {
          success: false,
          running: false,
          code: 'NO_PRIVATE_INTERFACE',
          port: this.port,
          boundHost: null,
          protocol: this.useTls ? 'https' : 'http',
          tlsFingerprint: this.getTlsFingerprint(),
          hostAddresses: this.getLanAddresses(),
          networkProfile: this.lastNetworkProfile,
          idleAutoOffMinutes: this.idleAutoOffMinutes,
          error: this.lastListenerError
        };
      }
      candidateHost = privIfaces[0].address;
    }

    const isLoopback = candidateHost === '127.0.0.1';
    if (!isLoopback || this.enforceProfileOnLoopback) {
      const safety = await checkNetworkProfileSafety(this.profileProvider);
      this.lastNetworkProfile = {
        status: safety.status,
        profiles: safety.profiles,
        checkedAt: new Date().toISOString(),
        reason: safety.reason || null
      };
      if (!safety.allowed) {
        this.lastListenerError = safety.reason;
        this._recordAudit('FLEET_LISTENER_BLOCKED_PUBLIC_NETWORK', {
          candidateHost,
          port: this.port,
          networkStatus: safety.status,
          profiles: safety.profiles,
          reason: safety.reason
        });
        this._emitStatusChanged('blocked_public_network');
        return {
          success: false,
          running: false,
          code: 'PUBLIC_NETWORK_BLOCKED',
          port: this.port,
          boundHost: null,
          protocol: this.useTls ? 'https' : 'http',
          tlsFingerprint: this.getTlsFingerprint(),
          hostAddresses: this.getLanAddresses(),
          networkProfile: this.lastNetworkProfile,
          idleAutoOffMinutes: this.idleAutoOffMinutes,
          error: this.lastListenerError
        };
      }
    }

    this.lastListenerError = null;
    this._ensureTlsInfo();

    return new Promise((resolve) => {
      const srv = this.useTls
        ? https.createServer({ key: this.tlsInfo.key, cert: this.tlsInfo.cert }, (req, res) => {
            this.handleHttpRequest(req, res);
          })
        : http.createServer((req, res) => {
            this.handleHttpRequest(req, res);
          });

      const onStartupError = (err) => {
        this.isListening = false;
        this.server = null;
        this.boundHost = null;
        this._clearIdleTimer();
        this.lastListenerError =
          err.code === 'EADDRINUSE'
            ? `Port ${this.port} is already in use by another process`
            : String(err.message || err);
        resolve({
          success: false,
          running: false,
          port: this.port,
          boundHost: null,
          protocol: this.useTls ? 'https' : 'http',
          tlsFingerprint: this.getTlsFingerprint(),
          hostAddresses: this.getLanAddresses(),
          networkProfile: this.lastNetworkProfile,
          idleAutoOffMinutes: this.idleAutoOffMinutes,
          error: this.lastListenerError
        });
      };

      srv.once('error', onStartupError);
      srv.listen(this.port, candidateHost, () => {
        srv.removeListener('error', onStartupError);
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
          this.boundHost = addr.address || candidateHost;
        } else {
          this.boundHost = candidateHost;
        }
        this.server = srv;
        this.isListening = true;
        this.lastListenerError = null;
        this.lastActivityAt = Date.now();
        this._startIdleTimer();
        srv.on('error', (err) => {
          this.lastListenerError = String(err.message || err);
        });
        this._emitStatusChanged('started');
        resolve({
          success: true,
          running: true,
          port: this.port,
          boundHost: this.boundHost,
          protocol: this.useTls ? 'https' : 'http',
          tlsFingerprint: this.getTlsFingerprint(),
          hostAddresses: this.getLanAddresses(),
          networkProfile: this.lastNetworkProfile,
          idleAutoOffMinutes: this.idleAutoOffMinutes,
          error: null
        });
      });
    });
  }

  stopListener(reason = 'manual_stop') {
    this._clearIdleTimer();
    const previousHost = this.boundHost;
    this.boundHost = null;
    this.lastActivityAt = null;

    if (!this.server) {
      this.isListening = false;
      return Promise.resolve({
        success: true,
        running: false,
        reason,
        port: this.port,
        boundHost: null,
        previousHost,
        hostAddresses: this.getLanAddresses(),
        error: null
      });
    }

    return new Promise((resolve) => {
      const srv = this.server;
      this.server = null;
      this.isListening = false;
      srv.close(() => {
        if (reason !== 'idle_auto_off') {
          this._emitStatusChanged(reason);
        }
        resolve({
          success: true,
          running: false,
          reason,
          port: this.port,
          boundHost: null,
          previousHost,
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
    } catch (_) { }

    const idleRemainingMs =
      this.isListening && this.lastActivityAt
        ? Math.max(0, this.getEffectiveIdleMs() - (Date.now() - this.lastActivityAt))
        : null;

    return {
      running: this.isListening,
      port: this.port,
      boundHost: this.boundHost,
      protocol: this.useTls ? 'https' : 'http',
      tlsFingerprint: this.getTlsFingerprint(),
      tlsKeyProtection: this.getTlsKeyProtection(),
      hostAddresses: this.getLanAddresses(),
      privateInterfaces: listPrivateIpv4Interfaces(this.interfacesProvider),
      lastError: this.lastListenerError,
      networkProfile: this.lastNetworkProfile,
      idleAutoOffMinutes: this.idleAutoOffMinutes,
      lastActivityAt: this.lastActivityAt ? new Date(this.lastActivityAt).toISOString() : null,
      idleRemainingMs,
      lastAutoOffAt: this.lastAutoOffAt,
      deviceCounts
    };
  }
}

const fleetManager = new FleetManager();

module.exports = {
  FleetManager,
  fleetManager,
  ALLOWED_DIAGNOSTIC_ACTIONS,
  DEFAULT_IDLE_AUTO_OFF_MINUTES,
  MIN_IDLE_AUTO_OFF_MINUTES,
  MAX_IDLE_AUTO_OFF_MINUTES,
  isPrivateIpv4Address,
  isAllowedBindAddress,
  listPrivateIpv4Interfaces,
  normalizeNetworkCategory,
  checkNetworkProfileSafety,
  encodeEnrollmentToken,
  decodeEnrollmentToken
};
