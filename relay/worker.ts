import type { CloudflareExecutionContext, RelayEnv } from './worker-env';
import { DEFAULT_ROOM_TTL_MS, hashRoomIdForLog, logRelayEvent } from './room';

export { SupportRoom } from './room';

const ROOM_ID_RE = /^(?:[0-9]{9}|[A-Z2-7]{12})$/;
const CHARS_12 = 'ABCDEFGHJKLMNPQRSTUVWXYZ234567'; // Strict subset of [A-Z2-7] excluding 0/O/1/I
const MAX_HTTP_BODY_BYTES = 4096;
const HTTP_RATE_WINDOW_MS = 60 * 1000;
const HTTP_RATE_MAX_REQS = 30;

const ipBuckets = new Map<string, { windowStart: number; count: number }>();

function checkIpRateLimit(clientIp: string): boolean {
  const now = Date.now();
  let bucket = ipBuckets.get(clientIp);
  if (!bucket || now - bucket.windowStart > HTTP_RATE_WINDOW_MS) {
    bucket = { windowStart: now, count: 0 };
    ipBuckets.set(clientIp, bucket);
  }
  bucket.count += 1;
  if (ipBuckets.size > 1000) {
    for (const [k, v] of ipBuckets.entries()) {
      if (now - v.windowStart > HTTP_RATE_WINDOW_MS) ipBuckets.delete(k);
    }
  }
  return bucket.count <= HTTP_RATE_MAX_REQS;
}

function randomIntZeroToMaxExclusive(maxExclusive: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return buf[0] % maxExclusive;
    }
  }
}

function generateRoomId(format: '9digit' | '12char'): string {
  if (format === '12char') {
    let out = '';
    for (let i = 0; i < 12; i += 1) {
      out += CHARS_12[randomIntZeroToMaxExclusive(CHARS_12.length)];
    }
    return out;
  }
  const n = 100000000 + randomIntZeroToMaxExclusive(900000000);
  return String(n);
}

function randomBase64Url(byteLen = 32): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function mintCoturnHmacCredential(
  secret: string,
  urlsCsv: string,
  roomId: string,
  ttlSeconds: number
): Promise<{ ok: true; provider: string; ttlSeconds: number; iceServers: unknown[] }> {
  const expiryUnix = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expiryUnix}:${roomId}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(username));
  let binary = '';
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const credential = btoa(binary);
  const urls = urlsCsv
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

async function readBoundedJson(request: Request): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const contentLen = Number(request.headers.get('content-length') || 0);
  if (contentLen > MAX_HTTP_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Payload too large (limit 4 KB)' };
  }
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.byteLength > MAX_HTTP_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Payload too large (limit 4 KB)' };
  }
  if (buf.byteLength === 0) {
    return { ok: true, data: {} };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(buf));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Invalid JSON body' };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch (_) {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }
}

export default {
  async fetch(request: Request, env: RelayEnv, _ctx: CloudflareExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';

    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, service: 'cybershield-relay', version: 'v1' });
    }

    if (!checkIpRateLimit(clientIp)) {
      logRelayEvent({ level: 'warn', event: 'ip_rate_limited', status: 429 });
      return Response.json({ ok: false, error: 'RATE_LIMITED' }, { status: 429 });
    }

    if (request.method === 'POST' && url.pathname === '/v1/rooms') {
      const bodyRes = await readBoundedJson(request);
      if (!bodyRes.ok) {
        return Response.json({ ok: false, error: bodyRes.error }, { status: bodyRes.status });
      }
      const fmt = bodyRes.data.roomFormat === '12char' ? '12char' : '9digit';
      const roomId = generateRoomId(fmt);
      const hostCap = randomBase64Url(32);

      const stub = env.SUPPORT_ROOM.get(env.SUPPORT_ROOM.idFromName(roomId));
      const initRes = await stub.fetch('https://room/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, hostCap, ttlMs: DEFAULT_ROOM_TTL_MS }),
      });
      const initJson = (await initRes.json()) as { expiresAt: string; ttlSeconds: number };
      return Response.json(
        {
          ok: true,
          roomId,
          hostCap,
          expiresAt: initJson.expiresAt,
          ttlSeconds: initJson.ttlSeconds,
        },
        { status: 201 }
      );
    }

    const wsMatch = url.pathname.match(/^\/v1\/rooms\/([^/]+)$/);
    if (wsMatch && request.method === 'GET') {
      const roomId = decodeURIComponent(wsMatch[1]).toUpperCase();
      if (!ROOM_ID_RE.test(roomId)) {
        return Response.json({ ok: false, error: 'INVALID_ROOM_ID' }, { status: 400 });
      }
      const stub = env.SUPPORT_ROOM.get(env.SUPPORT_ROOM.idFromName(roomId));
      return await stub.fetch(new Request('https://room/ws', request));
    }

    if (request.method === 'POST' && url.pathname === '/v1/turn') {
      const bodyRes = await readBoundedJson(request);
      if (!bodyRes.ok) {
        return Response.json({ ok: false, error: bodyRes.error }, { status: bodyRes.status });
      }
      const roomId = typeof bodyRes.data.roomId === 'string' ? bodyRes.data.roomId.trim().toUpperCase() : '';
      const memberToken = typeof bodyRes.data.memberToken === 'string' ? bodyRes.data.memberToken : '';

      if (!ROOM_ID_RE.test(roomId) || !memberToken) {
        return Response.json({ ok: false, error: 'TURN_MEMBERSHIP_REQUIRED' }, { status: 403 });
      }

      const stub = env.SUPPORT_ROOM.get(env.SUPPORT_ROOM.idFromName(roomId));
      const checkRes = await stub.fetch('https://room/verify-member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberToken }),
      });
      const checkJson = (await checkRes.json()) as { ok: boolean; remainingSeconds?: number; error?: string };
      if (!checkRes.ok || !checkJson.ok) {
        return Response.json(
          { ok: false, error: checkJson.error || 'TURN_MEMBERSHIP_REQUIRED' },
          { status: checkRes.status }
        );
      }

      const ttlSeconds = Math.min(600, Math.max(1, Number(checkJson.remainingSeconds) || 600));
      const roomIdHash = await hashRoomIdForLog(roomId);

      if (env.COTURN_SHARED_SECRET && env.COTURN_URLS) {
        const creds = await mintCoturnHmacCredential(
          env.COTURN_SHARED_SECRET,
          env.COTURN_URLS,
          roomId,
          ttlSeconds
        );
        logRelayEvent({ event: 'turn_minted', roomIdHash, status: 200 });
        return Response.json(creds, { status: 200 });
      }

      if (env.CF_TURN_KEY_ID && env.CF_TURN_API_TOKEN) {
        const cfUrl = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CF_TURN_KEY_ID)}/credentials/generate-ice-servers`;
        const cfRes = await fetch(cfUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: ttlSeconds }),
        });
        if (!cfRes.ok) {
          return Response.json({ ok: false, error: 'TURN_PROVIDER_ERROR', iceServers: [] }, { status: 502 });
        }
        const cfJson = (await cfRes.json()) as { iceServers?: unknown };
        logRelayEvent({ event: 'turn_minted', roomIdHash, status: 200 });
        return Response.json(
          {
            ok: true,
            provider: 'cloudflare-calls',
            ttlSeconds,
            iceServers: Array.isArray(cfJson.iceServers) ? cfJson.iceServers : [cfJson.iceServers].filter(Boolean),
          },
          { status: 200 }
        );
      }

      return Response.json({ ok: false, error: 'TURN_NOT_CONFIGURED', iceServers: [] }, { status: 503 });
    }

    return Response.json({ ok: false, error: 'Not Found' }, { status: 404 });
  },
};
