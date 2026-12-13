const crypto = require('crypto');
const { z } = require('zod');

const MAX_DEEP_LINK_LENGTH = 2048;
const DEEP_LINK_TOKEN_REGEX = /^[A-Za-z0-9._-]{4,1024}$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

const deepLinkUrlSchema = z
  .string()
  .trim()
  .min(1, 'Deep link URL is required')
  .max(MAX_DEEP_LINK_LENGTH, `Deep link URL exceeds ${MAX_DEEP_LINK_LENGTH} character limit`)
  .refine((u) => !CONTROL_CHAR_REGEX.test(u), { message: 'Deep link contains invalid control characters' })
  .refine((u) => /^cybershield:\/\//i.test(u), { message: 'Deep link must use cybershield:// scheme' });

const deepLinkTokenSchema = z
  .string()
  .trim()
  .regex(DEEP_LINK_TOKEN_REGEX, 'Token contains invalid characters or length')
  .refine((t) => !t.includes('..'), { message: 'Token cannot contain path traversal sequences' });

function extractDeepLinkFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (const item of argv) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (/^cybershield:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

function formatRedactedToken(token) {
  const s = String(token || '');
  if (s.length >= 10) {
    return `${s.slice(0, 4)}...${s.slice(-4)} (${s.length} chars)`;
  }
  if (s.length >= 6) {
    return `${s.slice(0, 2)}...${s.slice(-2)} (${s.length} chars)`;
  }
  return `*** (${s.length} chars)`;
}

function parseDeepLinkUrl(rawUrl) {
  const urlCheck = deepLinkUrlSchema.safeParse(rawUrl);
  if (!urlCheck.success) {
    return {
      ok: false,
      error: urlCheck.error.issues[0]?.message || 'Invalid cybershield:// link',
    };
  }

  let parsed;
  try {
    parsed = new URL(urlCheck.data);
  } catch (_) {
    return { ok: false, error: 'Malformed cybershield:// URL' };
  }

  if (parsed.protocol !== 'cybershield:' || parsed.username || parsed.password) {
    return { ok: false, error: 'Unsupported cybershield:// URL structure' };
  }

  if (parsed.pathname && parsed.pathname !== '/') {
    return { ok: false, error: 'Unexpected path segments in cybershield:// link' };
  }

  const action = String(parsed.hostname || '').toLowerCase();
  if (action !== 'join' && action !== 'pair') {
    return { ok: false, error: 'Unsupported or invalid cybershield:// link' };
  }

  const rawHash = parsed.hash ? parsed.hash.slice(1) : '';
  const queryCode = parsed.searchParams.get('code') || '';

  // Reject unexpected query parameters beyond ?code= on join
  for (const key of parsed.searchParams.keys()) {
    if (!(action === 'join' && key === 'code')) {
      return { ok: false, error: 'Unsupported query parameter in cybershield:// link' };
    }
  }

  if (rawHash && queryCode && rawHash !== queryCode) {
    return { ok: false, error: 'Conflicting tokens in cybershield:// link' };
  }

  let rawToken = '';
  let tokenSource = 'fragment';
  if (rawHash) {
    rawToken = rawHash;
    tokenSource = 'fragment';
  } else if (action === 'join' && queryCode) {
    rawToken = queryCode;
    tokenSource = 'query';
  }

  const tokenCheck = deepLinkTokenSchema.safeParse(rawToken);
  if (!tokenCheck.success) {
    return { ok: false, error: 'Unsupported or invalid cybershield:// link' };
  }

  const token = tokenCheck.data;
  const targetView = action === 'join' ? 'support' : 'devices';
  const summary =
    action === 'join'
      ? 'Open Remote Support to review a help code'
      : 'Open My Devices to review a peer pairing token';

  return {
    ok: true,
    id: crypto.randomUUID(),
    action,
    targetView,
    token,
    tokenSource,
    hasFragmentSecret: tokenSource === 'fragment',
    summary,
    redactedDisplay: formatRedactedToken(token),
  };
}

function redactDeepLinkForAudit(rawUrl, parsed = null) {
  if (parsed && parsed.ok && parsed.action && parsed.token) {
    return `cybershield://${parsed.action}#[REDACTED:len=${parsed.token.length},src=${parsed.tokenSource}]`;
  }
  const str = typeof rawUrl === 'string' ? rawUrl : '';
  const prefix = str.split(/[?#]/)[0].replace(CONTROL_CHAR_REGEX, '').slice(0, 48);
  return `invalid-link[len=${str.length},prefix=${prefix || 'empty'}]`;
}

module.exports = {
  MAX_DEEP_LINK_LENGTH,
  DEEP_LINK_TOKEN_REGEX,
  deepLinkUrlSchema,
  deepLinkTokenSchema,
  extractDeepLinkFromArgv,
  parseDeepLinkUrl,
  redactDeepLinkForAudit,
  formatRedactedToken,
};
