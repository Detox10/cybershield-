#!/usr/bin/env node
/**
 * CyberShield Companion Agent (Zero External Dependencies)
 * Cross-platform (Windows, Linux, macOS) using strictly Node.js built-ins.
 */

const http = require('http');
const https = require('https');
const tls = require('tls');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AGENT_VERSION = '2.0.0';
const DEFAULT_CONFIG_PATH = path.join(os.homedir(), '.cybershield-agent', 'credentials.json');
const MAX_BACKOFF_MS = 60000;

function printUsage() {
  console.log(`CyberShield Companion Agent v${AGENT_VERSION}
Usage:
  node agent/cybershield-agent.js enroll --server <https://host:port> --code <CS-XXXX-XXXX> [--fingerprint <SHA256>] [--config <path>]
  node agent/cybershield-agent.js run [--config <path>] [--interval <ms>] [--once]`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0];
  const flags = {};

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--once') {
      flags.once = true;
    } else if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }

  return { command, flags };
}

function validateServerUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Server URL is required (--server http://<LAN_IP>:18495)');
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol '${parsed.protocol}'. Only http: and https: are allowed.`);
  }
  return parsed.origin;
}

function normalizeFingerprint(fp) {
  return typeof fp === 'string' ? fp.replace(/[^a-fA-F0-9]/g, '').toUpperCase() : '';
}

function netHostForSni(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? undefined : host;
}

function postJson(baseUrl, reqPath, payload, headers = {}, timeoutMs = 5000, pinnedFingerprint = null) {
  return new Promise((resolve, reject) => {
    const target = new URL(reqPath, baseUrl);
    const isHttps = target.protocol === 'https:';
    const transport = isHttps ? https : http;
    const bodyStr = JSON.stringify(payload);
    const expectedFp = normalizeFingerprint(pinnedFingerprint);

    if (isHttps && (!expectedFp || expectedFp.length !== 64)) {
      reject(new Error('TLS_PIN_REQUIRED: Provide host SHA-256 --fingerprint for HTTPS LAN verification'));
      return;
    }

    const reqOpts = {
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      path: target.pathname + target.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
        ...headers
      }
    };

    if (isHttps) {
      reqOpts.createConnection = (opts, onConnect) => {
        const sock = tls.connect(
          {
            host: opts.host,
            port: opts.port,
            servername: netHostForSni(opts.host),
            rejectUnauthorized: false,
          },
          () => {
            try {
              const peerCert = sock.getPeerCertificate(true);
              const actualFp = normalizeFingerprint(peerCert?.fingerprint256 || '');
              if (
                actualFp.length !== 64 ||
                !crypto.timingSafeEqual(Buffer.from(actualFp, 'hex'), Buffer.from(expectedFp, 'hex'))
              ) {
                const err = new Error('TLS_PIN_MISMATCH: Server certificate SHA-256 fingerprint mismatch');
                err.code = 'TLS_PIN_MISMATCH';
                sock.destroy(err);
                return;
              }
              onConnect(null, sock);
            } catch (err) {
              sock.destroy(err);
            }
          }
        );
        return sock;
      };
    }

    const req = transport.request(
      reqOpts,
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = data ? JSON.parse(data) : {};
          } catch (_) {
            parsed = { raw: data };
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      const err = new Error('Request timed out');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sampleCpuLoadPercent() {
  const cpusA = os.cpus();
  await sleep(500);
  const cpusB = os.cpus();

  let totalDelta = 0;
  let idleDelta = 0;
  const count = Math.min(cpusA.length, cpusB.length);

  for (let i = 0; i < count; i++) {
    const a = cpusA[i].times;
    const b = cpusB[i].times;
    const user = b.user - a.user;
    const nice = b.nice - a.nice;
    const sys = b.sys - a.sys;
    const idle = b.idle - a.idle;
    const irq = b.irq - a.irq;
    totalDelta += user + nice + sys + idle + irq;
    idleDelta += idle;
  }

  if (totalDelta <= 0) return 0;
  const pct = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.min(100, Math.max(0, Math.round(pct * 10) / 10));
}

function getDiskUsagePercent() {
  try {
    if (typeof fs.statfsSync === 'function') {
      const targetRoot = process.platform === 'win32'
        ? `${process.env.SystemDrive || 'C:'}\\`
        : '/';
      const stats = fs.statfsSync(targetRoot);
      if (stats && stats.blocks > 0) {
        const used = stats.blocks - stats.bfree;
        return Math.min(100, Math.max(0, Math.round((used / stats.blocks) * 1000) / 10));
      }
    }
  } catch (_) {}
  return null;
}

async function collectTelemetry() {
  const cpuLoadPercent = await sampleCpuLoadPercent();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memUsagePercent = totalMem > 0
    ? Math.min(100, Math.max(0, Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10))
    : 0;
  const diskUsagePercent = getDiskUsagePercent();
  const uptimeSeconds = Math.floor(os.uptime());

  return {
    cpuLoadPercent,
    memUsagePercent,
    diskUsagePercent,
    uptimeSeconds
  };
}

function parseLinuxProcMeminfo(raw) {
  const map = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/i);
    if (m) map[m[1]] = Number(m[2]) * 1024;
  }
  return map;
}

function parseLinuxOsRelease(raw) {
  const out = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    out[k] = v;
  }
  return out;
}

function getAgentCapabilities(platform = os.platform()) {
  if (platform === 'win32') {
    return {
      platform: 'win32',
      telemetry: true,
      diagnosticsCollect: true,
      linuxProcMetrics: false,
      defenderFirewallQuery: 'host-app-only',
      remoteDiagnosticsNote: 'Zero-shell Node built-in CPU/RAM/disk/interface collector; Windows Defender/EventLog stay on CyberShield Desktop host.',
    };
  }
  if (platform === 'linux') {
    return {
      platform: 'linux',
      telemetry: true,
      diagnosticsCollect: true,
      linuxProcMetrics: true,
      defenderFirewallQuery: false,
      remoteDiagnosticsNote: 'Supports Linux /proc/meminfo & /etc/os-release metrics; Windows Defender/Firewall/EventLog unavailable on Linux.',
    };
  }
  if (platform === 'darwin') {
    return {
      platform: 'darwin',
      telemetry: true,
      diagnosticsCollect: true,
      linuxProcMetrics: false,
      defenderFirewallQuery: false,
      remoteDiagnosticsNote: 'Supports macOS Darwin CPU/RAM/disk/network diagnostics; Windows-specific controls unavailable on macOS.',
    };
  }
  return {
    platform,
    telemetry: true,
    diagnosticsCollect: true,
    linuxProcMetrics: false,
    defenderFirewallQuery: false,
    remoteDiagnosticsNote: 'Generic POSIX telemetry only.',
  };
}

/**
 * Collect read-only structured system diagnostics strictly via Node.js built-ins.
 * Zero child_process / shell execution.
 */
function collectSystemDiagnostics(opts = {}) {
  const platform = opts.platform || os.platform();
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  let freeMem = os.freemem();
  let linuxMeta = null;

  if (platform === 'linux') {
    try {
      const memRaw = typeof opts.procMeminfoRaw === 'string'
        ? opts.procMeminfoRaw
        : fs.existsSync('/proc/meminfo')
        ? fs.readFileSync('/proc/meminfo', 'utf8')
        : '';
      const osRelRaw = typeof opts.osReleaseRaw === 'string'
        ? opts.osReleaseRaw
        : fs.existsSync('/etc/os-release')
        ? fs.readFileSync('/etc/os-release', 'utf8')
        : '';
      const parsedMem = parseLinuxProcMeminfo(memRaw);
      if (parsedMem.MemAvailable > 0) {
        freeMem = parsedMem.MemAvailable;
      }
      const osRel = parseLinuxOsRelease(osRelRaw);
      linuxMeta = {
        distro: osRel.PRETTY_NAME || osRel.NAME || 'Linux',
        versionId: osRel.VERSION_ID || null,
        memAvailableBytes: parsedMem.MemAvailable || null,
        cachedBytes: parsedMem.Cached || null,
      };
    } catch (_) {}
  }

  const usedMem = Math.max(0, totalMem - freeMem);

  let disk = null;
  try {
    if (typeof fs.statfsSync === 'function') {
      const targetRoot = platform === 'win32'
        ? `${process.env.SystemDrive || 'C:'}\\`
        : '/';
      const st = fs.statfsSync(targetRoot);
      if (st && st.blocks > 0) {
        const totalBytes = st.bsize * st.blocks;
        const freeBytes = st.bsize * st.bfree;
        const usedBytes = Math.max(0, totalBytes - freeBytes);
        disk = {
          root: targetRoot,
          totalBytes,
          freeBytes,
          usedPercent: Math.round((usedBytes / totalBytes) * 1000) / 10
        };
      }
    }
  } catch (_) {}

  const interfaces = [];
  const rawIfaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(rawIfaces)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      interfaces.push({
        name,
        family: entry.family,
        address: entry.address,
        netmask: entry.netmask || null
      });
    }
  }

  return {
    collectedAt: new Date().toISOString(),
    agentVersion: AGENT_VERSION,
    hostname: os.hostname(),
    platform,
    release: os.release(),
    osVersion: typeof os.version === 'function' ? os.version() : os.type(),
    arch: os.arch(),
    uptimeSeconds: Math.floor(os.uptime()),
    loadavg: os.loadavg(),
    capabilities: getAgentCapabilities(platform),
    linux: linuxMeta,
    cpu: {
      model: cpus[0]?.model || 'Unknown CPU',
      cores: cpus.length,
      speedMhz: cpus[0]?.speed || 0
    },
    memory: {
      totalBytes: totalMem,
      freeBytes: freeMem,
      usedPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0
    },
    disk,
    networkInterfaces: interfaces.slice(0, 16)
  };
}

function saveCredentials(configPath, creds) {
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(configPath, JSON.stringify(creds, null, 2), { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(configPath, 0o600);
    } catch (_) {}
  }
}

async function handleEnroll(flags) {
  let serverUrl;
  try {
    serverUrl = validateServerUrl(flags.server);
  } catch (err) {
    console.error(`[-] ${err.message}`);
    printUsage();
    process.exit(1);
  }

  const code = typeof flags.code === 'string' ? flags.code.trim() : '';
  if (!code) {
    console.error('[-] One-time enrollment code is required (--code CS-XXXX-XXXX)');
    printUsage();
    process.exit(1);
  }

  const configPath = flags.config ? path.resolve(String(flags.config)) : DEFAULT_CONFIG_PATH;
  const fingerprint = flags.fingerprint ? String(flags.fingerprint).trim() : null;
  const payload = {
    code,
    hostname: os.hostname(),
    os: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    agentVersion: AGENT_VERSION
  };

  try {
    const res = await postJson(serverUrl, '/api/fleet/enroll', payload, {}, 5000, fingerprint);
    if (res.status !== 200 || !res.body || !res.body.ok || !res.body.deviceId || !res.body.deviceToken) {
      const reason = res.body?.error || `HTTP ${res.status}`;
      console.error(`[-] Enrollment rejected: ${reason}`);
      process.exit(1);
    }

    saveCredentials(configPath, {
      serverUrl,
      tlsFingerprint: fingerprint || res.body.tlsFingerprint || null,
      deviceId: res.body.deviceId,
      deviceToken: res.body.deviceToken,
      enrolledAt: res.body.enrolledAt || new Date().toISOString()
    });

    console.log(`[+] Enrollment successful!`);
    console.log(`[+] Device ID   : ${res.body.deviceId}`);
    console.log(`[+] Token       : [REDACTED] (saved with restricted permissions)`);
    console.log(`[+] Config Path : ${configPath}`);
  } catch (err) {
    console.error(`[-] Enrollment failed: ${err.message}`);
    process.exit(1);
  }
}

async function handleRun(flags) {
  const configPath = flags.config ? path.resolve(String(flags.config)) : DEFAULT_CONFIG_PATH;
  if (!fs.existsSync(configPath)) {
    console.error(`[-] Not enrolled: credentials file not found at ${configPath}`);
    console.error('    Run: node agent/cybershield-agent.js enroll --server http://<LAN_IP>:18495 --code <CS-XXXX-XXXX>');
    process.exit(1);
  }

  let creds;
  try {
    creds = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    creds.serverUrl = validateServerUrl(creds.serverUrl);
    if (!creds.deviceId || !creds.deviceToken) {
      throw new Error('Missing deviceId or deviceToken in credentials file');
    }
  } catch (err) {
    console.error(`[-] Invalid credentials file: ${err.message}`);
    process.exit(1);
  }

  const baseIntervalMs = Math.max(2000, Number(flags.interval) || 10000);
  const runOnce = Boolean(flags.once);
  let currentBackoffMs = baseIntervalMs;
  let running = true;

  const stop = () => {
    running = false;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  console.log(`[+] CyberShield Companion Agent v${AGENT_VERSION} starting for device ${creds.deviceId}`);

  while (running) {
    try {
      const telemetry = await collectTelemetry();
      const res = await postJson(
        creds.serverUrl,
        '/api/fleet/heartbeat',
        { deviceId: creds.deviceId, telemetry },
        { Authorization: `Bearer ${creds.deviceToken}` },
        5000,
        creds.tlsFingerprint
      );

      if (res.status === 401) {
        console.error('Device access revoked by CyberShield host. Stopping agent.');
        process.exit(1);
      }

      if (res.status >= 200 && res.status < 300 && res.body?.ok) {
        currentBackoffMs = baseIntervalMs;
        console.log(
          `[+] Heartbeat OK (CPU: ${telemetry.cpuLoadPercent}%, RAM: ${telemetry.memUsagePercent}%, Disk: ${telemetry.diskUsagePercent ?? 'N/A'}%)`
        );

        const commands = Array.isArray(res.body.commands) ? res.body.commands : [];
        for (const cmd of commands) {
          if (!cmd || !cmd.id) continue;
          if (cmd.action === 'COLLECT_SYSTEM_DIAGNOSTICS') {
            const report = collectSystemDiagnostics();
            const submitRes = await postJson(
              creds.serverUrl,
              '/api/fleet/diagnostics-result',
              {
                deviceId: creds.deviceId,
                commandId: cmd.id,
                status: 'COMPLETED',
                report
              },
              { Authorization: `Bearer ${creds.deviceToken}` },
              5000,
              creds.tlsFingerprint
            );
            if (submitRes.status === 200 && submitRes.body?.ok) {
              console.log(`[+] Diagnostic report submitted for command ${cmd.id}`);
            } else {
              console.warn(`[!] Diagnostic report submission failed (HTTP ${submitRes.status})`);
            }
          } else {
            console.warn(`[!] Ignoring disallowed remote command action: ${cmd.action}`);
            await postJson(
              creds.serverUrl,
              '/api/fleet/diagnostics-result',
              {
                deviceId: creds.deviceId,
                commandId: cmd.id,
                status: 'FAILED',
                report: { error: 'Action rejected: not in agent diagnostic allowlist' }
              },
              { Authorization: `Bearer ${creds.deviceToken}` },
              5000,
              creds.tlsFingerprint
            ).catch(() => {});
          }
        }
      } else {
        console.warn(`[!] Heartbeat warning (HTTP ${res.status}): ${res.body?.error || 'Unexpected response'}`);
        currentBackoffMs = Math.min(MAX_BACKOFF_MS, currentBackoffMs * 2);
        if (runOnce) process.exit(1);
      }
    } catch (err) {
      console.warn(`[!] CyberShield host unreachable (${err.code || err.message}).`);
      if (runOnce) {
        process.exit(1);
      }
      currentBackoffMs = Math.min(MAX_BACKOFF_MS, currentBackoffMs * 2);
    }

    if (runOnce) break;
    await sleep(currentBackoffMs);
  }
}

if (require.main === module) {
  (async () => {
    const { command, flags } = parseArgs(process.argv);
    if (command === 'enroll') {
      await handleEnroll(flags);
    } else if (command === 'run') {
      await handleRun(flags);
    } else {
      printUsage();
      process.exit(1);
    }
  })();
}

module.exports = {
  collectSystemDiagnostics,
  getAgentCapabilities,
  parseLinuxProcMeminfo,
  parseLinuxOsRelease,
};
