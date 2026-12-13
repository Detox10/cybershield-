const dns = require('dns');
const http = require('http');
const https = require('https');

const KEY_RELAY_ENABLED = 'support_relay_enabled';
const KEY_RELAY_URL = 'support_relay_url';
const KEY_PRIVACY_RELAY_ONLY = 'support_privacy_relay_only';

const ALLOWED_WEBRTC_IP_POLICIES = Object.freeze(
  new Set(['default', 'default_public_interface_only', 'disable_non_proxied_udp'])
);

const SUPPORT_DATA_CHANNELS = Object.freeze({
  ctl: Object.freeze({ id: 0, label: 'ctl', negotiated: true, ordered: true }),
  ptr: Object.freeze({ id: 1, label: 'ptr', negotiated: true, ordered: false, maxRetransmits: 0 }),
  inp: Object.freeze({ id: 2, label: 'inp', negotiated: true, ordered: true }),
});

function createTransferChannelSpec(transferIndex) {
  const idx = Number(transferIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx > 60) {
    throw new Error('transferIndex must be an integer between 0 and 60');
  }
  return Object.freeze({
    id: 3 + idx,
    label: `xfer-${idx}`,
    negotiated: true,
    ordered: true,
  });
}

function resolveWebRtcIpPolicy({ mode = 'idle', privacyRelayOnly = false } = {}) {
  if (privacyRelayOnly === true || mode === 'privacy_relay') {
    return 'disable_non_proxied_udp';
  }
  if (mode === 'lan') {
    return 'default';
  }
  return 'default_public_interface_only';
}

function applyWebRtcIpPolicy(webContents, { mode = 'idle', privacyRelayOnly = false } = {}) {
  const policy = resolveWebRtcIpPolicy({ mode, privacyRelayOnly });
  if (!ALLOWED_WEBRTC_IP_POLICIES.has(policy)) {
    return { ok: false, error: `Unsupported WebRTC IP policy: ${policy}`, policy: null };
  }
  const effectiveMode = privacyRelayOnly === true ? 'privacy_relay' : mode;
  if (webContents && typeof webContents.isDestroyed === 'function' && webContents.isDestroyed()) {
    return { ok: false, error: 'WebContents destroyed', policy, mode: effectiveMode };
  }
  if (webContents && typeof webContents.setWebRTCIPHandlingPolicy === 'function') {
    webContents.setWebRTCIPHandlingPolicy(policy);
  }
  return {
    ok: true,
    policy,
    mode: effectiveMode,
    applied: Boolean(webContents && typeof webContents.setWebRTCIPHandlingPolicy === 'function'),
  };
}

function isPrivateOrReservedIpv4(ip) {
  const m = String(ip || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const octets = m.slice(1).map((n) => Number(n));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return true;
  const [a, b] = octets;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ipOrHost) {
  if (!ipOrHost || typeof ipOrHost !== 'string') return true;
  const raw = ipOrHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!raw) return true;
  if (raw === 'localhost' || raw.endsWith('.localhost') || raw.endsWith('.local') || raw.endsWith('.internal')) {
    return true;
  }
  if (isPrivateOrReservedIpv4(raw)) return true;
  if (raw === '::1' || raw === '::') return true;
  if (raw.startsWith('::ffff:')) {
    return isPrivateOrReservedIpv4(raw.slice('::ffff:'.length));
  }
  if (/^f[cd][0-9a-f]{2}:/i.test(raw) || /^fe[89ab][0-9a-f]:/i.test(raw)) {
    return true;
  }
  return false;
}

function validateRelayUrl(rawUrl, { allowInsecureLocalRelay = false } = {}) {
  if (rawUrl === undefined || rawUrl === null) {
    return { ok: true, url: '' };
  }
  if (typeof rawUrl !== 'string') {
    return { ok: false, code: 'INVALID_RELAY_URL', error: 'Relay URL must be a string' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: true, url: '' };
  }
  if (trimmed.length > 256 || /[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, code: 'INVALID_RELAY_URL', error: 'Relay URL contains invalid characters or exceeds 256 chars' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    return { ok: false, code: 'INVALID_RELAY_URL', error: 'Malformed Relay URL' };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'CREDENTIALS_IN_URL',
      error: 'Relay URL must not embed username or password credentials',
    };
  }
  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      code: 'INVALID_RELAY_URL',
      error: 'Relay URL must not include query strings or fragments',
    };
  }

  const proto = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  const isLoopback =
    hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';

  if (proto !== 'wss:') {
    if (!(allowInsecureLocalRelay === true && proto === 'ws:' && isLoopback)) {
      return {
        ok: false,
        code: 'INSECURE_RELAY_SCHEME',
        error: 'Relay URL must use wss:// (encrypted WebSocket)',
      };
    }
  }

  if (!hostname) {
    return { ok: false, code: 'INVALID_RELAY_URL', error: 'Relay URL is missing a hostname' };
  }

  if (!allowInsecureLocalRelay && isPrivateOrReservedIp(hostname)) {
    return {
      ok: false,
      code: 'SSRF_BLOCKED_HOST',
      error: 'Relay URL cannot point to loopback, private network, or link-local metadata addresses',
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    url: `${proto}//${parsed.host}${cleanPath}`,
    parsed,
  };
}

function getDefaultConfiguredRelayUrl() {
  const envUrl = typeof process.env.CYBERSHIELD_DEFAULT_RELAY_URL === 'string'
    ? process.env.CYBERSHIELD_DEFAULT_RELAY_URL.trim()
    : '';
  if (!envUrl) return '';
  const v = validateRelayUrl(envUrl, { allowInsecureLocalRelay: false });
  return v.ok ? v.url : '';
}

async function getSupportNetworkSettings(persistence) {
  const defaultRelay = getDefaultConfiguredRelayUrl();
  if (!persistence || typeof persistence.isReady !== 'function' || !persistence.isReady()) {
    return {
      relayEnabled: true,
      relayUrl: defaultRelay,
      privacyRelayOnly: false,
      effectiveIpPolicy: resolveWebRtcIpPolicy({ mode: 'idle', privacyRelayOnly: false }),
    };
  }

  const [rawEnabled, rawUrl, rawPrivacy] = await Promise.all([
    persistence.getSetting(KEY_RELAY_ENABLED, '1'),
    persistence.getSetting(KEY_RELAY_URL, defaultRelay),
    persistence.getSetting(KEY_PRIVACY_RELAY_ONLY, '0'),
  ]);

  const relayEnabled = rawEnabled === null ? true : rawEnabled === '1' || rawEnabled === 'true';
  const privacyRelayOnly = rawPrivacy === '1' || rawPrivacy === 'true';
  const relayUrl = typeof rawUrl === 'string' ? rawUrl.trim() : defaultRelay;

  return {
    relayEnabled,
    relayUrl,
    privacyRelayOnly,
    effectiveIpPolicy: resolveWebRtcIpPolicy({ mode: 'idle', privacyRelayOnly }),
  };
}

async function saveSupportNetworkSettings(persistence, update = {}, options = {}) {
  const current = await getSupportNetworkSettings(persistence);
  const nextRelayEnabled =
    typeof update.relayEnabled === 'boolean' ? update.relayEnabled : current.relayEnabled;
  const nextPrivacyRelayOnly =
    typeof update.privacyRelayOnly === 'boolean' ? update.privacyRelayOnly : current.privacyRelayOnly;

  let nextRelayUrl = current.relayUrl;
  if (update.relayUrl !== undefined) {
    const validated = validateRelayUrl(update.relayUrl, {
      allowInsecureLocalRelay: Boolean(options.allowInsecureLocalRelay),
    });
    if (!validated.ok) {
      return validated;
    }
    nextRelayUrl = validated.url;
  }

  if (persistence && typeof persistence.isReady === 'function' && persistence.isReady()) {
    await persistence.setSetting(KEY_RELAY_ENABLED, nextRelayEnabled ? '1' : '0');
    await persistence.setSetting(KEY_RELAY_URL, nextRelayUrl);
    await persistence.setSetting(KEY_PRIVACY_RELAY_ONLY, nextPrivacyRelayOnly ? '1' : '0');

    await persistence.appendPolicyAudit({
      itemId: 'support_network_policy',
      status: 'UPDATED',
      actionLabel: 'SUPPORT_NETWORK_SETTINGS_UPDATED',
      details: {
        relayEnabled: nextRelayEnabled,
        hasRelayUrl: Boolean(nextRelayUrl),
        privacyRelayOnly: nextPrivacyRelayOnly,
        ipPolicy: resolveWebRtcIpPolicy({ mode: 'idle', privacyRelayOnly: nextPrivacyRelayOnly }),
      },
    });
  }

  return {
    ok: true,
    relayEnabled: nextRelayEnabled,
    relayUrl: nextRelayUrl,
    privacyRelayOnly: nextPrivacyRelayOnly,
    effectiveIpPolicy: resolveWebRtcIpPolicy({ mode: 'idle', privacyRelayOnly: nextPrivacyRelayOnly }),
  };
}

async function testRelayHealth(relayUrl, options = {}) {
  if (options.relayEnabled === false) {
    return {
      ok: false,
      status: 403,
      code: 'RELAY_DISABLED_BY_SETTINGS',
      error: 'Relay connections are disabled by the Relay Kill Switch.',
    };
  }

  const allowInsecureLocalRelay = Boolean(options.allowInsecureLocalRelay);
  const validated = validateRelayUrl(relayUrl, { allowInsecureLocalRelay });
  if (!validated.ok) {
    return {
      ok: false,
      status: 400,
      code: validated.code,
      error: validated.error,
    };
  }
  if (!validated.url) {
    return {
      ok: false,
      status: 400,
      code: 'RELAY_URL_REQUIRED',
      error: 'Please enter a Relay Server URL (wss://...) first.',
    };
  }

  const parsed = validated.parsed;
  const hostname = parsed.hostname;
  if (!allowInsecureLocalRelay) {
    try {
      const resolved = await dns.promises.lookup(hostname, { all: true });
      for (const rec of resolved) {
        if (isPrivateOrReservedIp(rec.address)) {
          return {
            ok: false,
            status: 403,
            code: 'SSRF_BLOCKED_HOST',
            error: 'Relay hostname resolved to a private or link-local IP address.',
          };
        }
      }
    } catch (err) {
      return {
        ok: false,
        status: 502,
        code: 'RELAY_DNS_FAILED',
        error: `Could not resolve relay host: ${err.message}`,
      };
    }
  }

  const isWss = parsed.protocol.toLowerCase() === 'wss:';
  const httpProto = isWss ? 'https:' : 'http:';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const healthUrl = `${httpProto}//${parsed.host}${cleanPath}/health`;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
  const t0 = Date.now();

  return new Promise((resolve) => {
    const transport = isWss ? https : http;
    const req = transport.request(
      healthUrl,
      {
        method: 'GET',
        timeout: timeoutMs,
        headers: { Accept: 'application/json' },
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > 32 * 1024) {
            req.destroy();
            resolve({
              ok: false,
              status: 502,
              latencyMs: Date.now() - t0,
              code: 'RESPONSE_TOO_LARGE',
              error: 'Relay health response exceeded 32 KB limit',
            });
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const latencyMs = Date.now() - t0;
          const text = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = text ? JSON.parse(text) : {};
          } catch (_) {
            body = null;
          }
          if (res.statusCode === 200 && body && body.ok === true && body.service === 'cybershield-relay') {
            resolve({
              ok: true,
              status: 200,
              latencyMs,
              version: String(body.version || 'v1'),
            });
            return;
          }
          resolve({
            ok: false,
            status: res.statusCode || 502,
            latencyMs,
            code: 'INVALID_RELAY_HEALTH',
            error: `Unexpected relay health response (HTTP ${res.statusCode || 0})`,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({
        ok: false,
        status: 504,
        latencyMs: Date.now() - t0,
        code: 'RELAY_TIMEOUT',
        error: `Relay health check timed out after ${timeoutMs}ms`,
      });
    });

    req.on('error', (err) => {
      resolve({
        ok: false,
        status: 502,
        latencyMs: Date.now() - t0,
        code: err?.code || 'RELAY_UNREACHABLE',
        error: err?.message || 'Unable to reach relay server',
      });
    });

    req.end();
  });
}

function buildRtcConfiguration({ iceServers = [], privacyRelayOnly = false } = {}) {
  const list = Array.isArray(iceServers) ? iceServers.filter((s) => s && typeof s === 'object') : [];
  let filteredServers = list;
  if (privacyRelayOnly) {
    const turnOnly = list.filter((entry) => {
      const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
      return urls.some((u) => typeof u === 'string' && /^turns?:/i.test(u.trim()));
    });
    if (turnOnly.length > 0) {
      filteredServers = turnOnly;
    }
  }
  return {
    iceServers: filteredServers,
    iceTransportPolicy: privacyRelayOnly ? 'relay' : 'all',
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
}

function isLanCandidateStat(candidate) {
  if (!candidate || typeof candidate !== 'object') return false;
  const addr = String(candidate.address || candidate.ip || '').trim().toLowerCase();
  if (candidate.candidateType === 'relay' || candidate.candidateType === 'srflx') {
    return false;
  }
  if (addr.endsWith('.local')) return true;
  if (addr && isPrivateOrReservedIp(addr)) return true;
  return candidate.candidateType === 'host';
}

function classifyIceConnectionPath(statsIterable) {
  const byId = new Map();
  let selectedTransportPairId = null;

  if (statsIterable) {
    const entries =
      typeof statsIterable.forEach === 'function' && typeof statsIterable.get === 'function'
        ? Array.from(statsIterable.values())
        : Array.isArray(statsIterable)
          ? statsIterable
          : typeof statsIterable[Symbol.iterator] === 'function'
            ? Array.from(statsIterable)
            : [];

    for (const item of entries) {
      const stat = Array.isArray(item) && item.length === 2 ? item[1] : item;
      if (!stat || typeof stat !== 'object') continue;
      if (stat.id) {
        byId.set(stat.id, stat);
      }
      if (stat.type === 'transport' && stat.selectedCandidatePairId) {
        selectedTransportPairId = stat.selectedCandidatePairId;
      }
    }
  }

  let activePair = selectedTransportPairId ? byId.get(selectedTransportPairId) : null;
  if (!activePair || activePair.state !== 'succeeded') {
    activePair = null;
    for (const stat of byId.values()) {
      if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && (stat.nominated || stat.selected)) {
        activePair = stat;
        break;
      }
    }
  }
  if (!activePair) {
    for (const stat of byId.values()) {
      if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
        activePair = stat;
        break;
      }
    }
  }

  if (!activePair) {
    return {
      path: 'connecting',
      label: 'Connecting…',
      detail: 'Establishing encrypted peer connection',
    };
  }

  const local = byId.get(activePair.localCandidateId);
  const remote = byId.get(activePair.remoteCandidateId);

  if (!local || !remote) {
    return {
      path: 'connecting',
      label: 'Connecting…',
      detail: 'Establishing encrypted peer connection',
    };
  }

  if (local.candidateType === 'relay' || remote.candidateType === 'relay') {
    return {
      path: 'relayed',
      label: 'Relayed',
      detail: 'Connected securely through relay server (IP hidden)',
    };
  }

  if (isLanCandidateStat(local) && isLanCandidateStat(remote)) {
    return {
      path: 'direct-lan',
      label: 'Direct (same network)',
      detail: 'Connected directly over your local network',
    };
  }

  return {
    path: 'direct-internet',
    label: 'Direct (internet)',
    detail: 'Connected directly peer-to-peer over the internet',
  };
}

module.exports = {
  KEY_RELAY_ENABLED,
  KEY_RELAY_URL,
  KEY_PRIVACY_RELAY_ONLY,
  ALLOWED_WEBRTC_IP_POLICIES,
  SUPPORT_DATA_CHANNELS,
  createTransferChannelSpec,
  resolveWebRtcIpPolicy,
  applyWebRtcIpPolicy,
  isPrivateOrReservedIp,
  validateRelayUrl,
  getSupportNetworkSettings,
  saveSupportNetworkSettings,
  testRelayHealth,
  buildRtcConfiguration,
  classifyIceConnectionPath,
};
