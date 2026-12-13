const crypto = require('crypto');
const { persistenceStore } = require('./persistenceStore');

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_INVITE_EXPIRY_MS = 10 * 60 * 1000;
const MAX_SIGNAL_PAYLOAD_BYTES = 32 * 1024;
const MAX_SIGNALS_PER_SESSION = 100;
const MAX_AUDIT_ENTRIES = 100;
const ALLOWED_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice-candidate']);
const MAX_FAILED_PIN_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 5 * 60 * 1000;
const HELPER_IDENTITY_NOTE = 'Self-reported display name — not independently verified';

function generateSupportCode() {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return `SUP-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function generateNumericSessionId() {
  const n = crypto.randomInt(100000000, 999999999);
  const str = String(n);
  return `${str.slice(0, 3)}-${str.slice(3, 6)}-${str.slice(6, 9)}`;
}

function normalizeLookupCode(code) {
  if (typeof code !== 'string') return '';
  const trimmed = code.trim().toUpperCase();
  if (/^\d{9}$/.test(trimmed)) {
    return `${trimmed.slice(0, 3)}-${trimmed.slice(3, 6)}-${trimmed.slice(6, 9)}`;
  }
  return trimmed;
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeLabel(input, fallback, maxLen = 64) {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\r\n\t]/g, ' ').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function createInputDispatchQueue() {
  const pending = [];
  let running = false;
  let currentItem = null;
  let currentAbortFn = null;

  async function pump() {
    if (running) return;
    running = true;
    try {
      while (pending.length > 0) {
        const item = pending.shift();
        currentItem = item;
        currentAbortFn = null;
        try {
          if (item.aborted) {
            item.resolve({ ok: false, dropped: true, reason: item.abortReason || 'EPOCH_REVOKED' });
            continue;
          }
          if (typeof item.preCheck === 'function') {
            const gate = item.preCheck();
            if (!gate || gate.allowed === false) {
              item.resolve({
                ok: false,
                dropped: true,
                reason: gate?.code || gate?.reason || 'INPUT_BLOCKED',
                error: gate?.reason || 'Input blocked',
              });
              continue;
            }
          }
          const result = await item.executeFn((abortCb) => {
            if (currentItem === item) currentAbortFn = typeof abortCb === 'function' ? abortCb : null;
          });
          if (item.aborted) {
            item.resolve({ ok: false, dropped: true, reason: item.abortReason || 'EPOCH_REVOKED' });
          } else {
            item.resolve(result);
          }
        } catch (err) {
          if (item.aborted) {
            item.resolve({ ok: false, dropped: true, reason: item.abortReason || 'EPOCH_REVOKED' });
          } else {
            item.resolve({ ok: false, error: String(err && err.message ? err.message : err) });
          }
        } finally {
          currentAbortFn = null;
          currentItem = null;
        }
      }
    } finally {
      running = false;
    }
  }

  return {
    enqueue({ sessionId, controlEpoch, preCheck, executeFn }) {
      return new Promise((resolve) => {
        pending.push({
          sessionId: String(sessionId || ''),
          controlEpoch: Number(controlEpoch),
          preCheck,
          executeFn,
          resolve,
          aborted: false,
          abortReason: null,
        });
        pump();
      });
    },
    flushSession(sessionId, reason = 'EPOCH_REVOKED') {
      const cleanId = sessionId ? String(sessionId) : null;
      let droppedQueuedCount = 0;
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        if (!cleanId || pending[i].sessionId === cleanId) {
          const [removed] = pending.splice(i, 1);
          removed.aborted = true;
          removed.abortReason = reason;
          removed.resolve({ ok: false, dropped: true, reason });
          droppedQueuedCount += 1;
        }
      }
      let abortedInFlight = false;
      if (currentItem && (!cleanId || currentItem.sessionId === cleanId)) {
        currentItem.aborted = true;
        currentItem.abortReason = reason;
        abortedInFlight = true;
        if (typeof currentAbortFn === 'function') {
          try { currentAbortFn(); } catch (_) { }
        }
      }
      return { droppedQueuedCount, abortedInFlight };
    },
    getPendingCount(sessionId = null) {
      if (!sessionId) return pending.length;
      const cleanId = String(sessionId);
      return pending.filter((p) => p.sessionId === cleanId).length;
    },
  };
}

class RemoteSupportManager {
  constructor(options = {}) {
    this.persistence = options.persistence !== undefined ? options.persistence : persistenceStore;
    this.sessions = new Map();
    this.sessionsByCode = new Map();
    this.auditLog = [];
    this.failedAttemptsByIp = new Map();
    this.inputLocks = new Map();
    this.lastSecurityDropAudit = new Map();
    this.inputDispatchQueue = createInputDispatchQueue();
  }

  _checkIpLockout(clientIp) {
    const ip = String(clientIp || 'local');
    const rec = this.failedAttemptsByIp.get(ip);
    if (!rec) return { locked: false };
    if (rec.lockedUntil && Date.now() < rec.lockedUntil) {
      const retrySec = Math.ceil((rec.lockedUntil - Date.now()) / 1000);
      return { locked: true, retryAfterSec: retrySec };
    }
    if (rec.lockedUntil && Date.now() >= rec.lockedUntil) {
      this.failedAttemptsByIp.delete(ip);
    }
    return { locked: false };
  }

  _recordFailedAttempt(clientIp) {
    const ip = String(clientIp || 'local');
    const now = Date.now();
    const rec = this.failedAttemptsByIp.get(ip) || { count: 0, firstAt: now, lockedUntil: null };
    if (now - rec.firstAt > PIN_LOCKOUT_MS) {
      rec.count = 0;
      rec.firstAt = now;
      rec.lockedUntil = null;
    }
    rec.count += 1;
    if (rec.count >= MAX_FAILED_PIN_ATTEMPTS) {
      rec.lockedUntil = now + PIN_LOCKOUT_MS;
    }
    this.failedAttemptsByIp.set(ip, rec);
  }

  _clearFailedAttempts(clientIp) {
    const ip = String(clientIp || 'local');
    this.failedAttemptsByIp.delete(ip);
  }

  _persistSession(session) {
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      const snapshot = {
        ...session,
        requestedScopes: session.requestedScopes ? { ...session.requestedScopes } : null,
        grantedScopes: session.grantedScopes ? { ...session.grantedScopes } : null,
      };
      this.persistence.upsertRemoteSupportSession(snapshot).catch((err) => {
        console.warn('[RemoteSupportManager] Session persist error:', err.message);
      });
    }
  }

  async loadFromPersistence() {
    if (!this.persistence || !this.persistence.isReady()) return;
    const savedAudit = await this.persistence.listRemoteSupportAudit(MAX_AUDIT_ENTRIES);
    const savedSessions = await this.persistence.listRemoteSupportSessions(50);

    for (const s of savedSessions) {
      if (s.state !== 'ENDED') {
        s.state = 'ENDED';
        s.endedAt = new Date().toISOString();
        s.endReason = 'Host application restarted';
        await this.persistence.upsertRemoteSupportSession(s);
      }
      this.sessions.set(s.sessionId, s);
    }

    this.auditLog = savedAudit;
  }

  clearInMemoryState() {
    this.inputDispatchQueue.flushSession(null, 'STATE_CLEARED');
    this.sessions.clear();
    this.sessionsByCode.clear();
    this.auditLog = [];
    this.inputLocks.clear();
    this.lastSecurityDropAudit.clear();
  }

  /**
   * Returns true if any non-ended Remote Support session exists (pending or active).
   */
  hasActiveSession() {
    this.pruneExpiredInvites();
    for (const session of this.sessions.values()) {
      if (session && session.state && session.state !== 'ENDED') {
        return true;
      }
    }
    return false;
  }

  setInputLock({ lockId, locked, reason = 'consent-dialog' } = {}) {
    const cleanId = typeof lockId === 'string' ? lockId.trim().slice(0, 128) : '';
    if (!cleanId) {
      return { ok: false, error: 'lockId is required' };
    }
    if (locked) {
      this.inputLocks.set(cleanId, {
        reason: sanitizeLabel(reason, 'consent-dialog', 80),
        acquiredAt: new Date().toISOString(),
      });
    } else {
      this.inputLocks.delete(cleanId);
    }
    return {
      ok: true,
      ...this.isInputLocked(),
    };
  }

  clearInputLocks() {
    this.inputLocks.clear();
    return this.isInputLocked();
  }

  isInputLocked() {
    return {
      locked: this.inputLocks.size > 0,
      count: this.inputLocks.size,
      reasons: Array.from(this.inputLocks.values()).map((v) => v.reason),
    };
  }

  recordSecurityDrop(event, session, { code = 'INPUT_BLOCKED', reason = '', intervalMs = 2000 } = {}) {
    const sid = session?.sessionId || 'global';
    const key = `${sid}:${code}`;
    const now = Date.now();
    const last = this.lastSecurityDropAudit.get(key) || 0;
    if (now - last < intervalMs) {
      return null;
    }
    this.lastSecurityDropAudit.set(key, now);
    const stubSession = session || {
      sessionId: 'global',
      operatorName: 'Helper',
      targetName: null,
      state: 'ACTIVE_VIEW_ONLY',
      viewOnly: true,
      remoteControlAllowed: false,
    };
    return this.recordAudit(event, stubSession, { reason: reason || code });
  }

  recordAudit(event, session, extra = {}) {
    const ackSuffix = extra.scamWarningAcknowledged === true ? 'scamWarningAcknowledged=true' : '';
    let cleanReason = extra.reason ? String(extra.reason) : '';
    if (ackSuffix && !cleanReason.includes(ackSuffix)) {
      cleanReason = cleanReason ? `${cleanReason} (${ackSuffix})` : ackSuffix;
    }
    const entry = {
      id: crypto.randomUUID(),
      event,
      sessionId: session.sessionId,
      operatorName: session.operatorName,
      targetName: session.targetName || null,
      state: session.state,
      viewOnly: session.viewOnly !== false,
      remoteControlAllowed: Boolean(session.remoteControlAllowed),
      scamWarningAcknowledged: Boolean(extra.scamWarningAcknowledged),
      reason: cleanReason || null,
      timestamp: new Date().toISOString()
    };
    this.auditLog.unshift(entry);
    if (this.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.auditLog.length = MAX_AUDIT_ENTRIES;
    }
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      this.persistence.appendRemoteSupportAudit(entry).catch((err) => {
        console.warn('[RemoteSupportManager] Audit persist error:', err.message);
      });
    }
    return entry;
  }

  /**
   * Create a one-time attended support invite (`SUP-XXXX-XXXX`) in AWAITING_APPROVAL state.
   * Strictly requires `scamWarningAcknowledged === true`.
   */
  createInvite(options = {}) {
    const {
      operatorName,
      expiresInMs = DEFAULT_INVITE_EXPIRY_MS,
      requestedScopes = null,
      scamWarningAcknowledged,
    } = options || {};

    if (scamWarningAcknowledged !== true) {
      return {
        ok: false,
        status: 400,
        error: 'You must confirm the scam safety check before creating a help invite.',
      };
    }

    this.pruneExpiredInvites();

    const sessionId = crypto.randomUUID();
    const code = generateSupportCode();
    const numericId = generateNumericSessionId();
    const hostToken = crypto.randomBytes(32).toString('hex');
    const ttl = Number.isFinite(Number(expiresInMs)) && Number(expiresInMs) > 0
      ? Math.min(Number(expiresInMs), 60 * 60 * 1000)
      : DEFAULT_INVITE_EXPIRY_MS;
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + ttl).toISOString();

    const scopes = {
      viewOnly: true,
      remoteControl: Boolean(requestedScopes && requestedScopes.remoteControl),
      fileTransfer: Boolean(requestedScopes && requestedScopes.fileTransfer !== false),
      diagnostics: Boolean(requestedScopes && requestedScopes.diagnostics !== false),
      durationMinutes: Math.max(5, Math.min(120, Math.round(ttl / 60000))),
    };

    const session = {
      sessionId,
      code,
      numericId,
      operatorName: sanitizeLabel(operatorName, 'CyberShield Helper'),
      targetName: null,
      state: 'AWAITING_APPROVAL',
      viewOnly: true,
      remoteControlAllowed: false,
      controlEpoch: 0,
      requestedScopes: scopes,
      grantedScopes: { viewOnly: true, remoteControl: false, fileTransfer: false, diagnostics: false },
      privacyMasking: false,
      helperIdentityVerified: false,
      scamWarningAcknowledged: true,
      hostToken,
      targetToken: null,
      hostSignals: [],
      targetSignals: [],
      totalSignals: 0,
      createdAt,
      expiresAt,
      expiresAtMs: now + ttl,
      approvedAt: null,
      endedAt: null,
      endReason: null
    };

    this.sessions.set(sessionId, session);
    this.sessionsByCode.set(code, sessionId);
    this.sessionsByCode.set(numericId, sessionId);
    this._persistSession(session);
    this.recordAudit('INVITE_CREATED', session, {
      scamWarningAcknowledged: true,
      reason: 'Confirmed scam safety check (scamWarningAcknowledged=true)',
    });

    return {
      ok: true,
      status: 200,
      sessionId,
      code,
      numericId,
      operatorName: session.operatorName,
      helperIdentityVerified: false,
      helperIdentityNote: HELPER_IDENTITY_NOTE,
      scamWarningAcknowledged: true,
      state: session.state,
      viewOnly: true,
      remoteControlAllowed: false,
      controlEpoch: 0,
      requestedScopes: scopes,
      hostToken,
      createdAt,
      expiresAt,
      expiresInMs: ttl
    };
  }

  /**
   * Inspect an invite code without consuming it so the recipient can verify helper identity.
   */
  inspectInvite({ code, clientIp = 'local' } = {}) {
    const lock = this._checkIpLockout(clientIp);
    if (lock.locked) {
      return {
        ok: false,
        status: 429,
        error: `Too many failed PIN/code attempts. Locked for ${lock.retryAfterSec}s.`
      };
    }

    const cleanCode = normalizeLookupCode(code);
    if (!cleanCode) {
      return { ok: false, status: 400, error: 'Support invite code or 9-digit Session ID is required' };
    }

    const sessionId = this.sessionsByCode.get(cleanCode);
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session) {
      this._recordFailedAttempt(clientIp);
      return { ok: false, status: 401, error: 'Invalid or already used support invite code' };
    }

    if (Date.now() > session.expiresAtMs) {
      this.expireSession(session, 'Invite code expired');
      return { ok: false, status: 401, error: 'Support invite code has expired' };
    }

    if (session.state !== 'AWAITING_APPROVAL') {
      this._recordFailedAttempt(clientIp);
      return { ok: false, status: 401, error: 'Support invite code is no longer active' };
    }

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      numericId: session.numericId,
      operatorName: session.operatorName,
      helperIdentityVerified: false,
      helperIdentityNote: HELPER_IDENTITY_NOTE,
      state: session.state,
      viewOnly: true,
      remoteControlAllowed: false,
      requestedScopes: session.requestedScopes,
      expiresAt: session.expiresAt
    };
  }

  /**
   * Explicitly approve an attended support session with user-granted scopes and consume the invite code.
   * Strictly requires `scamWarningAcknowledged === true` so unconfirmed approvals are blocked.
   */
  approveSession(options = {}) {
    const {
      code,
      targetName,
      grantedScopes = null,
      clientIp = 'local',
      scamWarningAcknowledged,
    } = options || {};

    if (scamWarningAcknowledged !== true) {
      return {
        ok: false,
        status: 400,
        error: 'You must confirm the caller warning before approving screen sharing.',
      };
    }

    const lock = this._checkIpLockout(clientIp);
    if (lock.locked) {
      return {
        ok: false,
        status: 429,
        error: `Too many failed PIN/code attempts. Locked for ${lock.retryAfterSec}s.`
      };
    }

    const cleanCode = normalizeLookupCode(code);
    if (!cleanCode) {
      return { ok: false, status: 400, error: 'Support invite code or 9-digit Session ID is required' };
    }

    const sessionId = this.sessionsByCode.get(cleanCode);
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session) {
      this._recordFailedAttempt(clientIp);
      return { ok: false, status: 401, error: 'Invalid or already used support invite code' };
    }

    if (Date.now() > session.expiresAtMs) {
      this.expireSession(session, 'Invite code expired');
      return { ok: false, status: 401, error: 'Support invite code has expired' };
    }

    if (session.state !== 'AWAITING_APPROVAL') {
      this._recordFailedAttempt(clientIp);
      return { ok: false, status: 401, error: 'Support invite code cannot be reused' };
    }

    this._clearFailedAttempts(clientIp);

    // Consume BOTH single-use codes immediately
    if (session.code) this.sessionsByCode.delete(session.code);
    if (session.numericId) this.sessionsByCode.delete(session.numericId);

    const allowControl = Boolean(grantedScopes && grantedScopes.remoteControl === true);
    session.grantedScopes = {
      viewOnly: true,
      remoteControl: allowControl,
      fileTransfer: grantedScopes ? Boolean(grantedScopes.fileTransfer) : true,
      diagnostics: grantedScopes ? Boolean(grantedScopes.diagnostics) : true,
    };
    session.remoteControlAllowed = allowControl;
    session.viewOnly = !allowControl;
    session.controlEpoch = allowControl ? 1 : 0;

    const targetToken = crypto.randomBytes(32).toString('hex');
    session.targetToken = targetToken;
    session.targetName = sanitizeLabel(targetName, 'Recipient Workstation');
    session.state = 'ACTIVE_VIEW_ONLY';
    session.helperIdentityVerified = false;
    session.scamWarningAcknowledged = true;
    session.approvedAt = new Date().toISOString();

    this._persistSession(session);
    this.recordAudit('SESSION_APPROVED', session, {
      scamWarningAcknowledged: true,
      reason: 'Recipient confirmed caller & approved sharing (scamWarningAcknowledged=true)',
    });

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      operatorName: session.operatorName,
      helperIdentityVerified: false,
      helperIdentityNote: HELPER_IDENTITY_NOTE,
      scamWarningAcknowledged: true,
      targetName: session.targetName,
      state: session.state,
      viewOnly: session.viewOnly,
      remoteControlAllowed: session.remoteControlAllowed,
      controlEpoch: Number(session.controlEpoch || 0),
      grantedScopes: session.grantedScopes,
      targetToken,
      approvedAt: session.approvedAt
    };
  }

  authenticatePeer(session, token) {
    if (!session || typeof token !== 'string' || !token) return null;
    if (session.hostToken && timingSafeHexEqual(session.hostToken, token)) return 'host';
    if (session.targetToken && timingSafeHexEqual(session.targetToken, token)) return 'target';
    return null;
  }

  /**
   * Return sanitized session state to an authenticated peer (allows Helper to detect recipient approval).
   */
  getSessionState({ sessionId, token } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, error: 'Support session not found' };
    }

    if (session.state === 'AWAITING_APPROVAL' && Date.now() > session.expiresAtMs) {
      this.expireSession(session, 'Invite code expired');
    }

    const role = this.authenticatePeer(session, token);
    if (!role && session.state !== 'ENDED') {
      return { ok: false, status: 401, error: 'Invalid session token' };
    }
    if (!role && session.state === 'ENDED') {
      return {
        ok: true,
        status: 200,
        sessionId: session.sessionId,
        operatorName: session.operatorName,
        helperIdentityVerified: false,
        helperIdentityNote: HELPER_IDENTITY_NOTE,
        targetName: session.targetName,
        state: 'ENDED',
        viewOnly: true,
        remoteControlAllowed: false,
        controlEpoch: Number(session.controlEpoch || 0),
        endedAt: session.endedAt,
        endReason: session.endReason
      };
    }

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      role,
      operatorName: session.operatorName,
      helperIdentityVerified: false,
      helperIdentityNote: HELPER_IDENTITY_NOTE,
      targetName: session.targetName,
      state: session.state,
      viewOnly: session.viewOnly,
      remoteControlAllowed: session.remoteControlAllowed,
      controlEpoch: Number(session.controlEpoch || 0),
      approvedAt: session.approvedAt,
      endedAt: session.endedAt,
      endReason: session.endReason
    };
  }

  setControlConsent({ sessionId, token, remoteControlAllowed, allowLocalOwner = false } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session || session.state !== 'ACTIVE_VIEW_ONLY') {
      return { ok: false, status: 403, error: 'Active approved session required to toggle input control' };
    }
    const role = this.authenticatePeer(session, token);
    if (role !== 'target' && !allowLocalOwner) {
      return { ok: false, status: 401, error: 'Only the recipient can grant or revoke remote input control' };
    }
    const nextAllow = Boolean(remoteControlAllowed);
    const prevAllow = Boolean(session.remoteControlAllowed);
    let droppedQueuedCount = 0;

    if (nextAllow) {
      if (!prevAllow) {
        session.controlEpoch = Number(session.controlEpoch || 0) + 1;
      }
      session.remoteControlAllowed = true;
      session.viewOnly = false;
      if (session.grantedScopes) session.grantedScopes.remoteControl = true;
      this._persistSession(session);
      this.recordAudit('CONTROL_GRANTED', session, {
        reason: `Recipient enabled mouse/keyboard control (epoch=${session.controlEpoch})`,
      });
    } else {
      session.controlEpoch = Number(session.controlEpoch || 0) + 1;
      session.remoteControlAllowed = false;
      session.viewOnly = true;
      if (session.grantedScopes) session.grantedScopes.remoteControl = false;
      const flushed = this.inputDispatchQueue.flushSession(session.sessionId, 'EPOCH_REVOKED');
      droppedQueuedCount = flushed.droppedQueuedCount;
      this._persistSession(session);
      this.recordAudit('CONTROL_REVOKED', session, {
        reason: `Recipient revoked remote control (epoch=${session.controlEpoch}, flushedQueued=${droppedQueuedCount})`,
      });
    }

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      remoteControlAllowed: session.remoteControlAllowed,
      viewOnly: session.viewOnly,
      controlEpoch: session.controlEpoch,
      droppedQueuedCount,
    };
  }

  canInjectInput({ sessionId, targetToken, controlEpoch } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session || session.state !== 'ACTIVE_VIEW_ONLY') {
      return { allowed: false, code: 'NO_ACTIVE_SESSION', reason: 'No active remote support session' };
    }
    if (Date.now() > session.expiresAtMs) {
      this.expireSession(session, 'Session expired');
      return { allowed: false, code: 'SESSION_EXPIRED', reason: 'Support session expired' };
    }
    if (!session.remoteControlAllowed) {
      return {
        allowed: false,
        code: 'CONTROL_DISABLED',
        reason: 'Remote input control is OFF (View-Only mode active)',
        session,
      };
    }
    if (targetToken && !timingSafeHexEqual(session.targetToken, targetToken)) {
      return { allowed: false, code: 'INVALID_TOKEN', reason: 'Unauthorized session control token', session };
    }
    const activeEpoch = Number(session.controlEpoch || 0);
    if (!Number.isInteger(Number(controlEpoch)) || Number(controlEpoch) !== activeEpoch) {
      return {
        allowed: false,
        code: 'STALE_CONTROL_EPOCH',
        reason: `Stale or mismatched controlEpoch (${controlEpoch} !== ${activeEpoch})`,
        session,
      };
    }
    if (this.inputLocks.size > 0) {
      const reasons = Array.from(this.inputLocks.values()).map((v) => v.reason).join(', ');
      return {
        allowed: false,
        code: 'INPUT_LOCKED_FOR_CONSENT_DIALOG',
        reason: `Input locked while protected consent dialog is open (${reasons})`,
        session,
      };
    }
    return { allowed: true, session, controlEpoch: activeEpoch };
  }

  /**
   * Queue a bounded WebRTC signaling message (STRICTLY blocked until ACTIVE_VIEW_ONLY).
   */
  postSignal({ sessionId, token, type, payload } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, error: 'Support session not found' };
    }

    if (session.state !== 'ACTIVE_VIEW_ONLY') {
      return {
        ok: false,
        status: 403,
        error:
          session.state === 'AWAITING_APPROVAL'
            ? 'Recipient approval is required before WebRTC signaling is permitted'
            : 'Support session has ended'
      };
    }

    const role = this.authenticatePeer(session, token);
    if (!role) {
      return { ok: false, status: 401, error: 'Invalid or unauthorized session token' };
    }

    if (!ALLOWED_SIGNAL_TYPES.has(type)) {
      return { ok: false, status: 400, error: 'Unsupported WebRTC signal type' };
    }

    if (payload === undefined || payload === null) {
      return { ok: false, status: 400, error: 'Signal payload is required' };
    }

    let serialized;
    try {
      serialized = JSON.stringify(payload);
    } catch (_) {
      return { ok: false, status: 400, error: 'Invalid JSON signal payload' };
    }

    if (Buffer.byteLength(serialized, 'utf8') > MAX_SIGNAL_PAYLOAD_BYTES) {
      return { ok: false, status: 413, error: 'Signal payload exceeds 32 KB limit' };
    }

    if (session.totalSignals >= MAX_SIGNALS_PER_SESSION) {
      return { ok: false, status: 429, error: 'Session signal queue limit exceeded' };
    }

    const targetInbox = role === 'host' ? session.targetSignals : session.hostSignals;
    const message = {
      index: targetInbox.length,
      from: role,
      type,
      payload,
      timestamp: new Date().toISOString()
    };
    targetInbox.push(message);
    session.totalSignals += 1;

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      queuedIndex: message.index
    };
  }

  /**
   * Poll WebRTC signaling messages for the authenticated peer (STRICTLY blocked until ACTIVE_VIEW_ONLY).
   */
  pollSignals({ sessionId, token, sinceIndex = 0 } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, error: 'Support session not found' };
    }

    if (session.state !== 'ACTIVE_VIEW_ONLY') {
      return {
        ok: false,
        status: 403,
        error:
          session.state === 'AWAITING_APPROVAL'
            ? 'Recipient approval is required before WebRTC signaling is permitted'
            : 'Support session has ended'
      };
    }

    const role = this.authenticatePeer(session, token);
    if (!role) {
      return { ok: false, status: 401, error: 'Invalid or unauthorized session token' };
    }

    const inbox = role === 'host' ? session.hostSignals : session.targetSignals;
    const startIdx = Math.max(0, Number.isFinite(Number(sinceIndex)) ? Math.floor(Number(sinceIndex)) : 0);
    const messages = inbox.slice(startIdx);

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      state: session.state,
      messages,
      nextIndex: inbox.length
    };
  }

  /**
   * Immediately end an active or pending support session, clear tokens/queues, and log audit entry.
   */
  stopSession({ sessionId, token, reason = 'Ended by participant', allowLocalOwner = false } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, error: 'Support session not found' };
    }

    const role = this.authenticatePeer(session, token);
    if (!role && !allowLocalOwner) {
      return { ok: false, status: 401, error: 'Invalid session token' };
    }

    if (session.code) {
      this.sessionsByCode.delete(session.code);
    }
    if (session.numericId) {
      this.sessionsByCode.delete(session.numericId);
    }

    const cleanReason = sanitizeLabel(reason, 'Ended by participant', 120);
    session.controlEpoch = Number(session.controlEpoch || 0) + 1;
    session.remoteControlAllowed = false;
    session.viewOnly = true;
    const flushed = this.inputDispatchQueue.flushSession(session.sessionId, 'EPOCH_REVOKED');
    if (session.state !== 'ENDED') {
      session.state = 'ENDED';
      session.endedAt = new Date().toISOString();
      session.endReason = cleanReason;
      this._persistSession(session);
      this.recordAudit('SESSION_ENDED', session, {
        reason: `${cleanReason} (epoch=${session.controlEpoch}, flushedQueued=${flushed.droppedQueuedCount})`,
      });
    }

    // Clear cryptographic tokens & buffered WebRTC signaling data
    session.hostToken = null;
    session.targetToken = null;
    session.hostSignals = [];
    session.targetSignals = [];

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      state: 'ENDED',
      controlEpoch: session.controlEpoch,
      droppedQueuedCount: flushed.droppedQueuedCount,
      endedAt: session.endedAt,
      endReason: session.endReason
    };
  }

  expireSession(session, reason) {
    if (!session || session.state === 'ENDED') return;
    if (session.code) this.sessionsByCode.delete(session.code);
    if (session.numericId) this.sessionsByCode.delete(session.numericId);
    session.controlEpoch = Number(session.controlEpoch || 0) + 1;
    session.remoteControlAllowed = false;
    session.viewOnly = true;
    this.inputDispatchQueue.flushSession(session.sessionId, 'SESSION_EXPIRED');
    session.state = 'ENDED';
    session.endedAt = new Date().toISOString();
    session.endReason = reason;
    session.hostToken = null;
    session.targetToken = null;
    session.hostSignals = [];
    session.targetSignals = [];
    this._persistSession(session);
    this.recordAudit('INVITE_EXPIRED', session, { reason });
  }

  pruneExpiredInvites() {
    const now = Date.now();
    for (const session of this.sessions.values()) {
      if (session.state === 'AWAITING_APPROVAL' && now > session.expiresAtMs) {
        this.expireSession(session, 'Invite code expired');
      }
    }
  }

  /**
   * Return sanitized audit log entries (zero session tokens or SDP data).
   */
  getAuditHistory() {
    this.pruneExpiredInvites();
    return this.auditLog.map((entry) => ({ ...entry }));
  }

  /**
   * Handle delegated `/api/support/*` HTTP requests from FleetManager's opt-in LAN receiver.
   */
  async handleHttpRequest(req, res, url, readJsonBodyFn, corsHeaders = {}, clientIp = 'local') {
    const respond = (status, data) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        ...corsHeaders,
        ...(status === 413 ? { Connection: 'close' } : {})
      });
      res.end(JSON.stringify(data));
    };

    if (req.method !== 'POST') {
      respond(405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    try {
      const payload = await readJsonBodyFn(req);
      const authHeader = req.headers['authorization'];
      const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const token = payload.token || bearer;

      let result;
      switch (url.pathname) {
        case '/api/support/inspect':
          result = this.inspectInvite({ code: payload.code, clientIp });
          break;
        case '/api/support/approve':
          result = this.approveSession({
            code: payload.code,
            targetName: payload.targetName,
            grantedScopes: payload.grantedScopes,
            scamWarningAcknowledged: payload.scamWarningAcknowledged,
            clientIp,
          });
          break;
        case '/api/support/control':
          result = this.setControlConsent({
            sessionId: payload.sessionId,
            token,
            remoteControlAllowed: payload.remoteControlAllowed,
          });
          break;
        case '/api/support/status':
          result = this.getSessionState({ sessionId: payload.sessionId, token });
          break;
        case '/api/support/signal':
          result = this.postSignal({
            sessionId: payload.sessionId,
            token,
            type: payload.type,
            payload: payload.payload
          });
          break;
        case '/api/support/poll':
          result = this.pollSignals({
            sessionId: payload.sessionId,
            token,
            sinceIndex: payload.sinceIndex
          });
          break;
        case '/api/support/stop':
          result = this.stopSession({
            sessionId: payload.sessionId,
            token,
            reason: payload.reason,
            allowLocalOwner: false
          });
          break;
        default:
          respond(404, { ok: false, error: 'Not Found' });
          return;
      }

      respond(result.status, result);
    } catch (err) {
      const status = err.statusCode || 500;
      respond(status, { ok: false, error: err.message || 'Remote support server error' });
    }
  }
}

const remoteSupportManager = new RemoteSupportManager();

module.exports = {
  RemoteSupportManager,
  remoteSupportManager,
  createInputDispatchQueue,
  HELPER_IDENTITY_NOTE,
  ALLOWED_SIGNAL_TYPES,
  MAX_SIGNAL_PAYLOAD_BYTES,
  MAX_SIGNALS_PER_SESSION
};
