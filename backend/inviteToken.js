const crypto = require('crypto');
const net = require('net');
const { z } = require('zod');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP = (() => {
  const map = new Map();
  for (let i = 0; i < BASE32_ALPHABET.length; i += 1) {
    map.set(BASE32_ALPHABET[i], i);
  }
  return map;
})();

const MAX_TTL_SECONDS = 86400; // 24h ceiling against malformed TTLs
const ROOM_REGEX = /^([0-9]{9}|[A-Z2-7]{12})$/;
const LEGACY_SUP_REGEX = /^SUP-[A-Z0-9]{4}-[A-Z0-9]{4}$/i;
const VALID_UNPADDED_REMAINDERS = new Set([0, 2, 4, 5, 7]);

function base32Encode(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (bytes.length === 0) return '';
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  if (typeof str !== 'string') {
    return { ok: false, code: 'INVALID_BASE32', error: 'Base32 token must be a string' };
  }
  const clean = str.replace(/[\s-]+/g, '').toUpperCase();
  if (!clean || !VALID_UNPADDED_REMAINDERS.has(clean.length % 8)) {
    return { ok: false, code: 'INVALID_BASE32', error: 'Malformed Base32 token length' };
  }

  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const idx = BASE32_LOOKUP.get(ch);
    if (idx === undefined) {
      return { ok: false, code: 'INVALID_BASE32', error: 'Token contains non-Base32 characters' };
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  // Ensure leftover padding bits (if any) are zero for canonical Base32 decoding
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
    return { ok: false, code: 'INVALID_BASE32', error: 'Non-canonical trailing Base32 bits' };
  }
  return { ok: true, bytes: Buffer.from(bytes) };
}

function isValidLanIpv4(ip) {
  if (typeof ip !== 'string') return false;
  const clean = ip.trim();
  if (!net.isIPv4(clean)) return false;
  if (clean === '127.0.0.1') return true;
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

function normalizeSha256Fingerprint(fp) {
  if (typeof fp !== 'string') return null;
  const hex = fp.replace(/[:\s-]+/g, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(hex)) return null;
  return hex;
}

function isValidRelayEndpoint(rawUrl, options = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (_) {
    return false;
  }
  if (parsed.username || parsed.password || parsed.hash) return false;
  if (parsed.protocol === 'wss:') {
    return Boolean(parsed.hostname);
  }
  if (parsed.protocol === 'ws:' && options.allowInsecureLocalRelay === true) {
    const h = parsed.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  }
  return false;
}

function isValidSecretK(k) {
  if (typeof k !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(k)) {
    return false;
  }
  try {
    const buf = Buffer.from(k, 'base64url');
    return buf.length === 16 && buf.toString('base64url') === k;
  } catch (_) {
    return false;
  }
}

function createInvitePayloadSchema(options = {}) {
  return z
    .object({
      v: z.literal(1),
      room: z.string().trim().toUpperCase().regex(ROOM_REGEX, 'Room ID must be 9 digits or 12 base32 chars'),
      k: z
        .string()
        .refine((v) => isValidSecretK(v), 'Invite secret k must be 16 random bytes (base64url)')
        .optional(),
      relay: z
        .string()
        .max(512)
        .refine(
          (u) => isValidRelayEndpoint(u, options),
          'Relay URL must use wss:// (ws:// allowed only for local tests with allowInsecureLocalRelay)'
        )
        .optional(),
      lan: z
        .array(
          z.object({
            ip: z
              .string()
              .trim()
              .refine((ip) => isValidLanIpv4(ip), 'LAN IP must be RFC 1918 private IPv4 or 127.0.0.1'),
            port: z.number().int().min(1).max(65535),
          })
        )
        .max(4)
        .optional(),
      certFp: z
        .string()
        .transform((fp) => normalizeSha256Fingerprint(fp) || '')
        .refine((hex) => /^[0-9A-F]{64}$/.test(hex), 'certFp must be a valid 64-hex SHA-256 fingerprint')
        .optional(),
      exp: z.number().int().positive(),
    })
    .strict()
    .superRefine((val, ctx) => {
      if (Array.isArray(val.lan) && val.lan.length > 0 && !val.certFp) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['certFp'],
          message: 'certFp is required whenever lan endpoints are provided',
        });
      }
    });
}

function generateInviteSecret() {
  return crypto.randomBytes(16).toString('base64url');
}

function validateAndCheckExpiry(rawPayload, options = {}) {
  const schema = createInvitePayloadSchema(options);
  const parsed = schema.safeParse(rawPayload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      code: 'INVALID_INVITE_PAYLOAD',
      error: issue ? issue.message : 'Invalid invite token payload',
    };
  }
  const data = parsed.data;
  const nowSec =
    Number.isFinite(Number(options.nowSec)) ? Math.floor(Number(options.nowSec)) : Math.floor(Date.now() / 1000);
  if (data.exp <= nowSec) {
    return {
      ok: false,
      code: 'TOKEN_EXPIRED',
      error: 'This help invite has expired.',
    };
  }
  if (data.exp > nowSec + MAX_TTL_SECONDS) {
    return {
      ok: false,
      code: 'TOKEN_EXPIRY_TOO_DISTANT',
      error: `Invite expiry cannot exceed ${MAX_TTL_SECONDS}s from now.`,
    };
  }
  return { ok: true, payload: data };
}

function encodeInviteToken(payload, options = {}) {
  const checked = validateAndCheckExpiry(payload, options);
  if (!checked.ok) {
    throw new Error(`${checked.code}: ${checked.error}`);
  }
  const compact = {};
  compact.v = checked.payload.v;
  compact.room = checked.payload.room;
  if (checked.payload.k !== undefined) compact.k = checked.payload.k;
  if (checked.payload.relay !== undefined) compact.relay = checked.payload.relay;
  if (checked.payload.lan !== undefined) compact.lan = checked.payload.lan;
  if (checked.payload.certFp !== undefined) compact.certFp = checked.payload.certFp;
  compact.exp = checked.payload.exp;
  return base32Encode(Buffer.from(JSON.stringify(compact), 'utf8'));
}

function decodeInviteToken(rawToken, options = {}) {
  const b32 = base32Decode(rawToken);
  if (!b32.ok) {
    return b32;
  }
  let rawObj;
  try {
    rawObj = JSON.parse(b32.bytes.toString('utf8'));
  } catch (_) {
    return { ok: false, code: 'INVALID_JSON', error: 'Invite token does not contain valid JSON' };
  }
  const checked = validateAndCheckExpiry(rawObj, options);
  if (!checked.ok) {
    return checked;
  }
  return {
    ok: true,
    payload: checked.payload,
    hasSecretK: Boolean(checked.payload.k),
    mode: checked.payload.k ? 'link' : 'dictation',
  };
}

function buildInviteLink(payload, options = {}) {
  const token = encodeInviteToken(payload, options);
  const url = `cybershield://join#${token}`;
  if (url.includes('?')) {
    throw new Error('SECURITY_VIOLATION: cybershield://join link must never place data in query params');
  }
  return url;
}

function parseHelperInviteInput(rawInput, options = {}) {
  if (typeof rawInput !== 'string') {
    return { ok: false, code: 'EMPTY_INPUT', error: 'Help invite link or code is required' };
  }
  const trimmed = rawInput.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, code: 'INVALID_INPUT', error: 'Help invite contains invalid characters' };
  }

  // Reject any URL query param carrying ?k= or &k= before checking formats
  if (/^cybershield:\/\//i.test(trimmed)) {
    let parsedUrl;
    try {
      parsedUrl = new URL(trimmed);
    } catch (_) {
      return { ok: false, code: 'INVALID_LINK', error: 'Malformed cybershield:// invite link' };
    }
    if (parsedUrl.searchParams.has('k') || /[?&]k=/i.test(trimmed)) {
      return {
        ok: false,
        code: 'QUERY_SECRET_DISALLOWED',
        error: 'Invite secret k must strictly reside in the URL # fragment, never a query parameter.',
      };
    }
    const action = String(parsedUrl.hostname || '').toLowerCase();
    if (action !== 'join') {
      return { ok: false, code: 'UNSUPPORTED_LINK_ACTION', error: 'Only cybershield://join links are valid support invites' };
    }
    const fragment = parsedUrl.hash ? parsedUrl.hash.slice(1).trim() : '';
    if (!fragment) {
      return { ok: false, code: 'MISSING_FRAGMENT', error: 'Invite link is missing token fragment' };
    }
    if (LEGACY_SUP_REGEX.test(fragment)) {
      return {
        ok: true,
        source: 'legacy-lan',
        mode: 'legacy-lan',
        code: fragment.toUpperCase(),
        hasSecretK: false,
        payload: null,
      };
    }
    const decoded = decodeInviteToken(fragment, options);
    if (!decoded.ok) return decoded;
    return {
      ok: true,
      source: 'link',
      ...decoded,
      rawToken: fragment,
    };
  }

  // Legacy SUP-XXXX-XXXX code
  if (LEGACY_SUP_REGEX.test(trimmed)) {
    return {
      ok: true,
      source: 'legacy-lan',
      mode: 'legacy-lan',
      code: trimmed.toUpperCase(),
      hasSecretK: false,
      payload: null,
    };
  }

  // 9-digit dictation code (allow whitespace/dashes like "123 456 789" or "123-456-789")
  const digitsOnly = trimmed.replace(/[\s-]+/g, '');
  if (/^[0-9]{9}$/.test(digitsOnly)) {
    return {
      ok: true,
      source: 'dictation',
      mode: 'dictation',
      room: digitsOnly,
      hasSecretK: false,
      payload: null,
    };
  }

  // Raw Base32 token pasted directly
  const cleaned = trimmed.replace(/[\s-]+/g, '').toUpperCase();
  const decoded = decodeInviteToken(cleaned, options);
  if (!decoded.ok) return decoded;
  return {
    ok: true,
    source: 'token',
    ...decoded,
    rawToken: cleaned,
  };
}

function redactInviteForAudit(payloadOrRaw) {
  if (!payloadOrRaw) {
    return { roomHint: 'none', mode: 'unknown', hasRelay: false, lanCount: 0, exp: null };
  }
  if (typeof payloadOrRaw === 'object') {
    const roomStr = String(payloadOrRaw.room || payloadOrRaw.code || '');
    return {
      roomHint: roomStr ? `${roomStr.slice(0, 3)}***${roomStr.slice(-2)}` : 'none',
      mode: payloadOrRaw.k ? 'link' : payloadOrRaw.mode || 'dictation',
      hasRelay: Boolean(payloadOrRaw.relay),
      lanCount: Array.isArray(payloadOrRaw.lan) ? payloadOrRaw.lan.length : 0,
      exp: payloadOrRaw.exp ?? null,
    };
  }
  const str = String(payloadOrRaw);
  return {
    roomHint: `len=${str.length}`,
    mode: /^cybershield:\/\/join#/i.test(str) ? 'link' : 'code',
    hasRelay: false,
    lanCount: 0,
    exp: null,
  };
}

module.exports = {
  BASE32_ALPHABET,
  MAX_TTL_SECONDS,
  ROOM_REGEX,
  base32Encode,
  base32Decode,
  isValidLanIpv4,
  normalizeSha256Fingerprint,
  isValidRelayEndpoint,
  isValidSecretK,
  generateInviteSecret,
  encodeInviteToken,
  decodeInviteToken,
  buildInviteLink,
  parseHelperInviteInput,
  redactInviteForAudit,
};
