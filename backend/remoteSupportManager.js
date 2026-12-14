const crypto = require('crypto');
const { persistenceStore } = require('./persistenceStore');
const {
  encodeInviteToken,
  parseHelperInviteInput,
  redactInviteForAudit,
  generateInviteSecret,
} = require('./inviteToken');
const {
  createEphemeralIdentity,
  extractSdpDtlsFingerprints,
  verifyDtlsFingerprintContinuity,
  buildChannelBindingTranscript,
  deriveSixDigitSas,
  createHelloMessage,
  createHelloAuthMessage,
  verifyPeerHelloAuth,
  createAuditWitnessMessage,
  verifyAuditWitnessMessage,
} = require('./supportChannelBinding');
const {
  SupportSignalingClient,
  sdpContainsMedia,
  normalizeRelayUrls,
  MAX_SIGNAL_FRAME_BYTES,
} = require('./supportSignaling');
const {
  getSupportNetworkSettings,
  resolveWebRtcIpPolicy,
} = require('./supportNetworkPolicy');

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_INVITE_EXPIRY_MS = 10 * 60 * 1000;
const MAX_SIGNAL_PAYLOAD_BYTES = 32 * 1024;
const MAX_SIGNALS_PER_SESSION = 100;
const MAX_AUDIT_ENTRIES = 100;
const MAX_V2_FAILED_JOINS = 3;
const ALLOWED_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice-candidate']);
const ALLOWED_V2_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'bye', 'auth_fail']);
const ALLOWED_ICE_PATHS = new Set(['host', 'srflx', 'prflx', 'relay']);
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
  const digits = trimmed.replace(/[\s-]+/g, '');
  if (/^\d{9}$/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}`;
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
    this.inputBridge = options.inputBridge || null;
    this.sessions = new Map();
    this.sessionsByCode = new Map();
    this.v2Rooms = new Map();
    this.activeClients = new Map();
    this._v2Listeners = new Set();
    this.auditLog = [];
    this.failedAttemptsByIp = new Map();
    this.inputLocks = new Map();
    this.lastSecurityDropAudit = new Map();
    this.inputDispatchQueue = createInputDispatchQueue();
  }

  attachInputBridge(inputBridge) {
    this.inputBridge = inputBridge || null;
  }

  onV2Event(listener) {
    if (typeof listener !== 'function') return () => {};
    this._v2Listeners.add(listener);
    return () => this._v2Listeners.delete(listener);
  }

  _emitV2Event(evt) {
    for (const cb of this._v2Listeners) {
      try {
        cb(evt);
      } catch (_) {}
    }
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
    for (const client of this.activeClients.values()) {
      try {
        client.close({ sendBye: false });
      } catch (_) {}
    }
    this.activeClients.clear();
    this.v2Rooms.clear();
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
      sessionId: directSessionId = null,
      targetName,
      grantedScopes = null,
      clientIp = 'local',
      scamWarningAcknowledged,
      sasConfirmed = false,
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

    const cleanCode = typeof code === 'string' && code.trim() ? normalizeLookupCode(code) : '';
    const lookupSessionId = cleanCode
      ? (this.sessionsByCode.get(cleanCode) || this.sessionsByCode.get(code.trim().toUpperCase()))
      : (typeof directSessionId === 'string' ? directSessionId.trim() : '');

    if (!cleanCode && !lookupSessionId) {
      return { ok: false, status: 400, error: 'Support invite code or 9-digit Session ID is required' };
    }

    const session = lookupSessionId ? this.sessions.get(lookupSessionId) : null;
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

    if (session.isCrossNetworkV2 && session.channelBindingFailed) {
      return {
        ok: false,
        status: 403,
        code: 'CHANNEL_BINDING_FAILED',
        error: 'Session aborted because cryptographic channel binding failed verification.',
      };
    }

    if (session.isCrossNetworkV2 && session.requiresSasConfirmation === true && sasConfirmed !== true) {
      return {
        ok: false,
        status: 400,
        code: 'SAS_CONFIRMATION_REQUIRED',
        error: 'Confirm that the 6-digit security code matches the caller before approving.',
      };
    }

    this._clearFailedAttempts(clientIp);

    // Consume single-use lookup codes immediately
    if (session.code) this.sessionsByCode.delete(session.code);
    if (session.numericId) this.sessionsByCode.delete(session.numericId);
    if (session.roomId) this.sessionsByCode.delete(session.roomId);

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
    session.targetName = sanitizeLabel(targetName, session.targetName || 'Recipient Workstation');
    session.state = 'ACTIVE_VIEW_ONLY';
    session.helperIdentityVerified = false;
    session.scamWarningAcknowledged = true;
    session.approvedAt = new Date().toISOString();
    if (session.isCrossNetworkV2 && session.requiresSasConfirmation === true && sasConfirmed === true) {
      session.sasVerified = true;
      this.recordAudit('SAS_CONFIRMED', session, {
        scamWarningAcknowledged: true,
        reason: 'Recipient verified matching 6-digit SAS security code',
      });
    }

    this._persistSession(session);
    this.recordAudit('SESSION_APPROVED', session, {
      scamWarningAcknowledged: true,
      reason: 'Recipient confirmed caller & approved sharing (scamWarningAcknowledged=true)',
    });

    if (session.isCrossNetworkV2) {
      this.sendSignalingMessage({
        sessionId: session.sessionId,
        type: 'offer',
        kind: 'session_approved',
        payload: {
          approvedAt: session.approvedAt,
          sasVerified: Boolean(session.sasVerified),
          viewOnly: session.viewOnly,
          remoteControlAllowed: session.remoteControlAllowed,
        },
      }).catch(() => {});
    }

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      roomId: session.roomId || null,
      operatorName: session.operatorName,
      helperIdentityVerified: false,
      helperIdentityNote: HELPER_IDENTITY_NOTE,
      scamWarningAcknowledged: true,
      sasVerified: Boolean(session.sasVerified),
      transport: session.transport || 'lan',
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
        endReason: session.endReason,
        peerWitness: session.peerWitness || null,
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
      endReason: session.endReason,
      peerWitness: session.peerWitness || null,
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
      if (this.inputBridge && typeof this.inputBridge.revokeSync === 'function') {
        const bRev = this.inputBridge.revokeSync(session.controlEpoch);
        droppedQueuedCount += Number(bRev?.droppedCoalesced || 0);
      }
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

  revokeControlForRateCap({ sessionId = null, count = 0, limit = 0 } = {}) {
    let target = sessionId ? this.sessions.get(sessionId) : null;
    if (!target) {
      for (const s of this.sessions.values()) {
        if (s && s.state === 'ACTIVE_VIEW_ONLY' && s.remoteControlAllowed) {
          target = s;
          break;
        }
      }
    }
    if (!target) {
      return { ok: false, error: 'No active remote-controlled session to revoke' };
    }
    target.controlEpoch = Number(target.controlEpoch || 0) + 1;
    target.remoteControlAllowed = false;
    target.viewOnly = true;
    if (target.grantedScopes) target.grantedScopes.remoteControl = false;
    const flushed = this.inputDispatchQueue.flushSession(target.sessionId, 'RATE_CAP_EXCEEDED');
    if (this.inputBridge && typeof this.inputBridge.revokeSync === 'function') {
      this.inputBridge.revokeSync(target.controlEpoch);
    }
    this._persistSession(target);
    this.recordAudit('CONTROL_AUTO_REVOKED_RATE_CAP', target, {
      reason: `Auto-revoked remote input control after exceeding rate cap (${count}/${limit} events/s, epoch=${target.controlEpoch}, flushedQueued=${flushed.droppedQueuedCount})`,
    });
    return {
      ok: true,
      sessionId: target.sessionId,
      remoteControlAllowed: false,
      viewOnly: true,
      controlEpoch: target.controlEpoch,
      reason: 'RATE_CAP_EXCEEDED',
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
    if (session.roomId) {
      this.sessionsByCode.delete(session.roomId);
      const room = this.v2Rooms.get(session.roomId);
      if (room) room.burned = true;
    }

    const activeClient = this.activeClients.get(session.sessionId);
    if (activeClient) {
      this.activeClients.delete(session.sessionId);
      activeClient.close({ sendBye: true, reason }).catch(() => {});
    }

    const cleanReason = sanitizeLabel(reason, 'Ended by participant', 120);
    session.controlEpoch = Number(session.controlEpoch || 0) + 1;
    session.remoteControlAllowed = false;
    session.viewOnly = true;
    const flushed = this.inputDispatchQueue.flushSession(session.sessionId, 'EPOCH_REVOKED');
    if (this.inputBridge && typeof this.inputBridge.revokeSync === 'function') {
      this.inputBridge.revokeSync(session.controlEpoch);
    }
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
    if (session.roomId) {
      this.sessionsByCode.delete(session.roomId);
      const room = this.v2Rooms.get(session.roomId);
      if (room) room.burned = true;
    }
    const activeClient = this.activeClients.get(session.sessionId);
    if (activeClient) {
      this.activeClients.delete(session.sessionId);
      activeClient.close({ sendBye: false, reason }).catch(() => {});
    }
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

      const v2Match = url.pathname.match(/^\/api\/support\/v2\/rooms\/([A-Za-z0-9_-]+)\/(join|message|poll)$/);
      if (v2Match) {
        const v2Result = this._handleV2LanHttpRequest({
          roomId: v2Match[1],
          action: v2Match[2],
          payload,
          token,
          clientIp,
        });
        respond(v2Result.status, v2Result);
        return;
      }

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

  // =========================================================================
  // Phase 2.3 — Cross-Network Dual-Transport Signaling & Channel Binding
  // =========================================================================

  _wireSignalingClientEvents(session, client) {
    client.on('peer_joined', (msg) => {
      if (session.state === 'ENDED') return;
      session.peerJoined = true;
      session.transport = client.transport || session.transport || 'relay';
      if (session.v2Role === 'host' && msg?.displayName) {
        session.operatorName = sanitizeLabel(msg.displayName, session.operatorName || 'Remote Helper');
      }
      this.recordAudit('PEER_JOINED', session, {
        reason: `Peer joined via ${session.transport}`,
      });
      this._emitV2Event({
        event: 'peer_joined',
        sessionId: session.sessionId,
        roomId: session.roomId,
        transport: session.transport,
        displayName: msg?.displayName || 'Remote Helper',
      });
    });

    client.on('signal', (msg) => {
      this._handleIncomingV2Signal(session, msg, client.transport || session.transport);
    });

    client.on('room_burned', (msg) => {
      this.recordAudit('ROOM_BURNED', session, {
        reason: msg?.reason || 'MAX_FAILED_JOINS',
      });
      this._emitV2Event({
        event: 'room_burned',
        sessionId: session.sessionId,
        roomId: session.roomId,
        reason: msg?.reason || 'MAX_FAILED_JOINS',
      });
      this.stopSession({
        sessionId: session.sessionId,
        allowLocalOwner: true,
        reason: 'Room burned after failed join attempts',
      });
    });

    client.on('auth_fail', (msg) => {
      this.recordAudit('CHANNEL_BINDING_FAILED', session, {
        reason: msg?.code || 'Peer rejected channel binding verification',
      });
      this._emitV2Event({
        event: 'auth_fail',
        sessionId: session.sessionId,
        roomId: session.roomId,
      });
      this.stopSession({
        sessionId: session.sessionId,
        allowLocalOwner: true,
        reason: 'Channel binding rejected by peer',
      });
    });

    client.on('error', (err) => {
      if (err && err.code === 'TLS_PIN_MISMATCH') {
        this.recordAudit('TLS_PIN_MISMATCH', session, { reason: err.message });
        this._emitV2Event({
          event: 'tls_pin_mismatch',
          sessionId: session.sessionId,
          roomId: session.roomId,
          error: err.message,
        });
        this.stopSession({
          sessionId: session.sessionId,
          allowLocalOwner: true,
          reason: 'TLS certificate fingerprint mismatch',
        });
      }
    });

    client.on('signaling-reconnecting', (info = {}) => {
      if (session.state === 'ENDED') return;
      const attempt = Number(info.attempt || 1);
      const maxAttempts = Number(info.maxAttempts || 3);
      this.recordAudit('SESSION_RECONNECT_ATTEMPT', session, {
        reason: `Relay signaling reconnecting (attempt ${attempt}/${maxAttempts})`,
      });
      this._emitV2Event({
        event: 'signaling-reconnecting',
        sessionId: session.sessionId,
        roomId: session.roomId,
        attempt,
        maxAttempts,
        delayMs: Number(info.delayMs || 0),
      });
    });

    client.on('signaling-resumed', (info = {}) => {
      if (session.state === 'ENDED') return;
      const attempt = Number(info.attempt || 1);
      this.recordAudit('SESSION_RECONNECTED', session, {
        reason: `Relay signaling resumed (attempt ${attempt})`,
      });
      this._emitV2Event({
        event: 'signaling-resumed',
        sessionId: session.sessionId,
        roomId: session.roomId,
        attempt,
      });
    });

    client.on('signaling-reconnect-failed', (info = {}) => {
      if (session.state === 'ENDED') return;
      const attempts = Number(info.attempts || 0);
      this.recordAudit('SESSION_RECONNECT_FAILED', session, {
        reason: `Relay signaling reconnect failed after ${attempts} attempts`,
      });
      this._emitV2Event({
        event: 'signaling-reconnect-failed',
        sessionId: session.sessionId,
        roomId: session.roomId,
        attempts,
        error: info.error ? String(info.error) : 'Relay reconnect failed',
      });
    });
  }

  _abortForDtlsSwap(session, errorMsg) {
    session.channelBindingFailed = true;
    session.channelBindingVerified = false;
    this.recordAudit('CHANNEL_BINDING_FAILED', session, {
      reason: 'DTLS_FINGERPRINT_CHANGED_ON_ICE_RESTART',
    });

    const isHost = session.v2Role === 'host';
    const activeClient = this.activeClients.get(session.sessionId);
    if (activeClient) {
      this.activeClients.delete(session.sessionId);
      activeClient
        .close({
          sendAuthFail: isHost,
          sendBye: !isHost,
          reason: 'CHANNEL_BINDING_FAILED',
        })
        .catch(() => {});
    }
    if (session.roomId) {
      const room = this.v2Rooms.get(session.roomId);
      if (room) {
        room.helperInbox.push({ type: 'error', code: 'AUTH_FAILED' });
        room.burned = true;
      }
    }
    this._emitV2Event({
      event: 'auth_fail',
      sessionId: session.sessionId,
      roomId: session.roomId,
      code: 'CHANNEL_BINDING_FAILED',
      reason: errorMsg || 'Peer DTLS certificate changed unexpectedly during reconnection.',
    });
    this.stopSession({
      sessionId: session.sessionId,
      allowLocalOwner: true,
      reason: errorMsg || 'DTLS certificate fingerprint changed during ICE restart (MITM suspected)',
    });
  }

  _handleIncomingV2Signal(session, msg, sourceTransport = 'relay') {
    if (!session || session.state === 'ENDED' || !msg || typeof msg !== 'object') {
      return { ok: false, blocked: true, code: 'SESSION_ENDED' };
    }

    const sdpText = msg.sdp || msg.payload?.sdp || '';
    if ((sdpContainsMedia(sdpText) || msg.stage === 'media') && session.state !== 'ACTIVE_VIEW_ONLY') {
      this.recordAudit('PRE_APPROVAL_MEDIA_BLOCKED', session, {
        reason: `Dropped inbound pre-approval media SDP over ${sourceTransport}`,
      });
      this._emitV2Event({
        event: 'pre_approval_media_blocked',
        sessionId: session.sessionId,
        roomId: session.roomId,
        transport: sourceTransport,
      });
      return { ok: false, blocked: true, code: 'PRE_APPROVAL_MEDIA_BLOCKED' };
    }

    if (msg.type === 'bye') {
      this._emitV2Event({
        event: 'bye',
        sessionId: session.sessionId,
        roomId: session.roomId,
      });
      this.stopSession({
        sessionId: session.sessionId,
        allowLocalOwner: true,
        reason: 'Ended by peer',
      });
      return { ok: true };
    }

    // Post-binding DTLS continuity guard on offer/answer (blocks mid-session / ICE-restart MITM swaps)
    if (
      session.channelBindingVerified === true &&
      (msg.type === 'offer' || msg.type === 'answer') &&
      typeof sdpText === 'string' &&
      sdpText.trim().length > 0 &&
      msg.kind !== 'channel_hello'
    ) {
      const dtlsCheck = verifyDtlsFingerprintContinuity({
        expectedFingerprints: session.remoteDtlsFingerprints,
        nextSdp: sdpText,
      });
      if (!dtlsCheck.ok) {
        this._abortForDtlsSwap(session, dtlsCheck.error);
        return {
          ok: false,
          blocked: true,
          code: 'CHANNEL_BINDING_FAILED',
          reasonCode: dtlsCheck.code,
          error: dtlsCheck.error,
        };
      }
    }

    if (msg.kind === 'session_approved' && session.v2Role === 'helper' && session.channelBindingVerified === true) {
      session.state = 'ACTIVE_VIEW_ONLY';
      session.approvedAt = msg.payload?.approvedAt || new Date().toISOString();
      if (msg.payload?.sasVerified) {
        session.sasVerified = true;
      }
      this._persistSession(session);
    }

    const item = {
      index: session.v2Inbox.length,
      transport: sourceTransport,
      frame: msg,
      receivedAt: new Date().toISOString(),
    };
    session.v2Inbox.push(item);

    this._emitV2Event({
      event: 'signal',
      sessionId: session.sessionId,
      roomId: session.roomId,
      transport: sourceTransport,
      index: item.index,
      frame: msg,
    });
    return { ok: true, item };
  }

  _handleV2LanHttpRequest({ roomId, action, payload = {}, token = '', clientIp = 'local' }) {
    const cleanRoomId = String(roomId || '').trim().toUpperCase();
    const room = this.v2Rooms.get(cleanRoomId);
    if (!room) {
      return { ok: false, status: 404, code: 'ROOM_NOT_FOUND', error: 'Support room not found' };
    }
    const session = this.sessions.get(room.sessionId);
    if (room.burned) {
      return { ok: false, status: 403, code: 'ROOM_BURNED', error: 'Room burned after failed join attempts' };
    }
    if (Date.now() > room.expiresAtMs || !session || session.state === 'ENDED') {
      if (session && session.state !== 'ENDED') {
        this.expireSession(session, 'Invite code expired');
      }
      return { ok: false, status: 410, code: 'ROOM_EXPIRED', error: 'Support room has expired' };
    }

    if (action === 'join') {
      const role = payload.role === 'host' ? 'host' : payload.role === 'helper' ? 'helper' : null;
      if (!role) {
        return { ok: false, status: 400, code: 'INVALID_ROLE', error: 'Invalid join role' };
      }

      if (role === 'host') {
        if (!timingSafeHexEqual(payload.hostCap, room.hostCap)) {
          room.failedJoinAttempts += 1;
          if (room.failedJoinAttempts >= MAX_V2_FAILED_JOINS) {
            room.burned = true;
            return { ok: false, status: 403, code: 'ROOM_BURNED', error: 'Room burned after failed attempts' };
          }
          return { ok: false, status: 401, code: 'INVALID_HOST_CAP', error: 'Invalid host capability' };
        }
        room.hostJoined = true;
        return {
          ok: true,
          status: 200,
          role: 'host',
          roomId: cleanRoomId,
          memberToken: room.hostMemberToken,
          resumeToken: room.hostResumeToken,
          expiresAt: new Date(room.expiresAtMs).toISOString(),
        };
      }

      // Helper LAN join
      if (!room.hostJoined) {
        room.failedJoinAttempts += 1;
        if (room.failedJoinAttempts >= MAX_V2_FAILED_JOINS) {
          room.burned = true;
          return { ok: false, status: 403, code: 'ROOM_BURNED', error: 'Room burned' };
        }
        return { ok: false, status: 404, code: 'HOST_NOT_CONNECTED', error: 'Host is not connected' };
      }

      if (room.helperJoined) {
        room.failedJoinAttempts += 1;
        if (room.failedJoinAttempts >= MAX_V2_FAILED_JOINS) {
          room.burned = true;
          return { ok: false, status: 403, code: 'ROOM_BURNED', error: 'Room burned' };
        }
        return { ok: false, status: 409, code: 'ROOM_FULL', error: 'Room already has an active helper' };
      }

      room.helperJoined = true;
      room.helperDisplayName = sanitizeLabel(payload.displayName, 'Remote Helper');
      session.transport = 'lan';
      session.peerJoined = true;
      session.operatorName = room.helperDisplayName;
      this.recordAudit('PEER_JOINED', session, {
        reason: `Peer joined via TLS-pinned LAN (${clientIp})`,
      });
      this._emitV2Event({
        event: 'peer_joined',
        sessionId: session.sessionId,
        roomId: cleanRoomId,
        transport: 'lan',
        displayName: room.helperDisplayName,
      });

      return {
        ok: true,
        status: 200,
        role: 'helper',
        roomId: cleanRoomId,
        memberToken: room.helperMemberToken,
        resumeToken: room.helperResumeToken,
        expiresAt: new Date(room.expiresAtMs).toISOString(),
      };
    }

    // Authenticate message/poll against room member tokens
    const effectiveToken = token || payload.memberToken || '';
    const senderRole = timingSafeHexEqual(effectiveToken, room.hostMemberToken)
      ? 'host'
      : timingSafeHexEqual(effectiveToken, room.helperMemberToken)
        ? 'helper'
        : null;
    if (!senderRole) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Invalid room member token' };
    }

    if (action === 'poll') {
      const inbox = senderRole === 'host' ? room.hostInbox : room.helperInbox;
      const since = Math.max(0, Number.isFinite(Number(payload.sinceIndex)) ? Math.floor(Number(payload.sinceIndex)) : 0);
      return {
        ok: true,
        status: 200,
        messages: inbox.slice(since),
        nextIndex: inbox.length,
        burned: room.burned,
      };
    }

    if (action === 'message') {
      const msgType = typeof payload.type === 'string' ? payload.type : '';
      if (!ALLOWED_V2_SIGNAL_TYPES.has(msgType)) {
        return { ok: false, status: 400, code: 'INVALID_SIGNAL_TYPE', error: 'Unsupported signal message type' };
      }
      const rawBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      if (rawBytes > MAX_SIGNAL_FRAME_BYTES) {
        return { ok: false, status: 413, code: 'SIGNAL_FRAME_TOO_LARGE', error: 'Signal payload exceeds 16 KB' };
      }

      const sdpText = payload.sdp || payload.payload?.sdp || '';
      if ((sdpContainsMedia(sdpText) || payload.stage === 'media') && session.state !== 'ACTIVE_VIEW_ONLY') {
        this.recordAudit('PRE_APPROVAL_MEDIA_BLOCKED', session, {
          reason: `Rejected pre-approval media SDP on LAN v2 room (${senderRole})`,
        });
        return {
          ok: false,
          status: 403,
          code: 'PRE_APPROVAL_MEDIA_BLOCKED',
          error: 'Video/audio media SDP is strictly blocked before Recipient approval',
        };
      }

      if (senderRole === 'helper') {
        if (msgType === 'bye') {
          this.stopSession({
            sessionId: session.sessionId,
            allowLocalOwner: true,
            reason: 'Helper ended LAN session',
          });
          return { ok: true, status: 200 };
        }
        this._handleIncomingV2Signal(session, payload, 'lan');
      } else {
        if (msgType === 'auth_fail' || msgType === 'bye') {
          room.helperInbox.push({ type: 'error', code: msgType === 'auth_fail' ? 'AUTH_FAILED' : 'HOST_ENDED' });
          if (msgType === 'auth_fail') room.burned = true;
        } else {
          room.helperInbox.push(payload);
        }
      }
      return { ok: true, status: 200 };
    }

    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Unsupported v2 room action' };
  }

  async createCrossNetworkInvite(options = {}) {
    const {
      targetName = 'Recipient Workstation',
      operatorName = 'Remote Helper',
      relayUrl,
      lanCandidates = [],
      certFp = null,
      forceRelay = false,
      privacyMode = false,
      allowInsecureLocalRelay = false,
      expiresInMs = DEFAULT_INVITE_EXPIRY_MS,
      requestedScopes = null,
      scamWarningAcknowledged,
      connectSignaling = true,
      pollIntervalMs,
      signalingOptions = {},
    } = options || {};

    if (scamWarningAcknowledged !== true) {
      return {
        ok: false,
        status: 400,
        error: 'You must confirm the scam safety check before creating a help invite.',
      };
    }

    const netSettings = await getSupportNetworkSettings(this.persistence);
    const effectivePrivacy = Boolean(privacyMode || netSettings.privacyRelayOnly);
    const effectiveForceRelay = Boolean(forceRelay || effectivePrivacy);
    const effectiveRelayUrl =
      relayUrl !== undefined ? relayUrl : (netSettings.relayUrl || null);
    const normalizedLan = Array.isArray(lanCandidates) ? lanCandidates.slice(0, 8) : [];

    if (!netSettings.relayEnabled) {
      if (effectiveRelayUrl || effectiveForceRelay || normalizedLan.length === 0) {
        return {
          ok: false,
          status: 403,
          code: 'RELAY_DISABLED_BY_SETTINGS',
          error: 'Relay connections are disabled by the Relay Kill Switch in Settings.',
        };
      }
    }

    this.pruneExpiredInvites();

    const ttl = Number.isFinite(Number(expiresInMs)) && Number(expiresInMs) > 0
      ? Math.min(Number(expiresInMs), 60 * 60 * 1000)
      : DEFAULT_INVITE_EXPIRY_MS;

    let roomId;
    let hostCap;
    let expiresAtIso;
    let expiresAtMs;

    if (effectiveRelayUrl) {
      const roomRes = await SupportSignalingClient.createRelayRoom({
        relayUrl: effectiveRelayUrl,
        roomFormat: '9digit',
        allowInsecureLocalRelay,
      });
      roomId = roomRes.roomId;
      hostCap = roomRes.hostCap;
      const relayExpMs = roomRes.expiresAt ? Date.parse(roomRes.expiresAt) : Date.now() + ttl;
      expiresAtMs = Math.min(Date.now() + ttl, Number.isFinite(relayExpMs) ? relayExpMs : Date.now() + ttl);
      expiresAtIso = new Date(expiresAtMs).toISOString();
    } else {
      roomId = String(crypto.randomInt(100000000, 1000000000));
      hostCap = crypto.randomBytes(32).toString('base64url');
      expiresAtMs = Date.now() + ttl;
      expiresAtIso = new Date(expiresAtMs).toISOString();
    }

    const secretK = generateInviteSecret();
    const hostIdentity = createEphemeralIdentity();
    const sessionId = crypto.randomUUID();
    const code = generateSupportCode();
    const numericId = `${roomId.slice(0, 3)}-${roomId.slice(3, 6)}-${roomId.slice(6, 9)}`;
    const dictationCode = `${roomId.slice(0, 3)} ${roomId.slice(3, 6)} ${roomId.slice(6, 9)}`;

    const tokenRelay = effectiveRelayUrl
      ? normalizeRelayUrls(effectiveRelayUrl, { allowInsecureLocalRelay }).wsBase
      : null;

    const tokenPayload = {
      v: 1,
      room: roomId,
      k: secretK,
      ...(tokenRelay ? { relay: tokenRelay } : {}),
      ...(!effectivePrivacy && normalizedLan.length ? { lan: normalizedLan } : {}),
      ...(!effectivePrivacy && certFp ? { certFp } : {}),
      exp: Math.floor(expiresAtMs / 1000),
    };
    const token = encodeInviteToken(tokenPayload, { allowInsecureLocalRelay });
    const inviteLink = `cybershield://join#${token}`;
    const initialTransport = !effectiveForceRelay && !effectivePrivacy && normalizedLan.length && certFp ? 'lan' : 'relay';

    const scopes = {
      viewOnly: true,
      remoteControl: Boolean(requestedScopes && requestedScopes.remoteControl),
      fileTransfer: Boolean(requestedScopes && requestedScopes.fileTransfer !== false),
      diagnostics: Boolean(requestedScopes && requestedScopes.diagnostics !== false),
      durationMinutes: Math.max(5, Math.min(120, Math.round(ttl / 60000))),
    };

    const hostToken = crypto.randomBytes(32).toString('hex');
    const createdAt = new Date().toISOString();

    const session = {
      sessionId,
      code,
      numericId,
      dictationCode,
      roomId,
      operatorName: sanitizeLabel(operatorName, 'Remote Helper'),
      targetName: sanitizeLabel(targetName, 'Recipient Workstation'),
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
      expiresAt: expiresAtIso,
      expiresAtMs,
      approvedAt: null,
      endedAt: null,
      endReason: null,
      // Phase 2.3 cross-network fields (secrets NEVER persisted or audited)
      isCrossNetworkV2: true,
      v2Role: 'host',
      transport: initialTransport,
      sasVerified: false,
      requiresSasConfirmation: false,
      icePath: null,
      peerPub: null,
      peerWitness: null,
      lastSentWitness: null,
      localIdentity: hostIdentity,
      inviteSecretK: secretK,
      hostCap,
      relayUrl: effectiveRelayUrl || null,
      privacyRelayOnly: effectivePrivacy,
      allowInsecureLocalRelay: Boolean(allowInsecureLocalRelay),
      localBindingSdp: null,
      remoteBindingSdp: null,
      remoteDtlsFingerprints: null,
      peerHello: null,
      transcriptBytes: null,
      transcriptHashHex: null,
      sasCode: null,
      sasFormatted: null,
      bindingMode: null,
      channelBindingVerified: false,
      channelBindingFailed: false,
      v2Inbox: [],
    };

    this.sessions.set(sessionId, session);
    this.sessionsByCode.set(code, sessionId);
    this.sessionsByCode.set(numericId, sessionId);
    this.sessionsByCode.set(roomId, sessionId);

    this.v2Rooms.set(roomId, {
      roomId,
      sessionId,
      hostCap,
      createdAtMs: Date.now(),
      expiresAtMs,
      burned: false,
      failedJoinAttempts: 0,
      hostJoined: true,
      helperJoined: false,
      helperDisplayName: null,
      hostMemberToken: crypto.randomBytes(32).toString('base64url'),
      hostResumeToken: crypto.randomBytes(32).toString('base64url'),
      helperMemberToken: crypto.randomBytes(32).toString('base64url'),
      helperResumeToken: crypto.randomBytes(32).toString('base64url'),
      hostInbox: [],
      helperInbox: [],
    });

    if (connectSignaling && effectiveRelayUrl) {
      const client = new SupportSignalingClient({
        ...(signalingOptions && typeof signalingOptions === 'object' ? signalingOptions : {}),
        role: 'host',
        roomId,
        relayUrl: effectiveRelayUrl,
        hostCap,
        allowInsecureLocalRelay,
        pollIntervalMs,
      });
      await client.connectRelay({
        relayUrl: effectiveRelayUrl,
        roomId,
        role: 'host',
        hostCap,
        allowInsecureLocalRelay,
      });
      this.activeClients.set(sessionId, client);
      this._wireSignalingClientEvents(session, client);
    }

    this._persistSession(session);
    const auditMeta = redactInviteForAudit(tokenPayload);
    this.recordAudit('INVITE_CREATED', session, {
      scamWarningAcknowledged: true,
      reason: `v2 invite created (${JSON.stringify(auditMeta)})`,
    });

    return {
      ok: true,
      status: 200,
      sessionId,
      roomId,
      code,
      numericId,
      dictationCode,
      token,
      inviteLink,
      relayUrl: tokenRelay || effectiveRelayUrl || null,
      lanCandidates: effectivePrivacy ? [] : normalizedLan,
      certFp: effectivePrivacy ? null : certFp || null,
      transport: initialTransport,
      privacyRelayOnly: effectivePrivacy,
      effectiveWebRtcPolicy: resolveWebRtcIpPolicy({
        mode: effectivePrivacy ? 'privacy_relay' : (initialTransport === 'lan' ? 'lan' : 'internet'),
        privacyRelayOnly: effectivePrivacy,
      }),
      hostPublicKeyFp: hostIdentity.publicKeyFp,
      hostToken,
      scamWarningAcknowledged: true,
      state: session.state,
      createdAt,
      expiresAt: expiresAtIso,
      expiresInMs: ttl,
    };
  }

  async joinCrossNetworkInvite(options = {}) {
    const {
      inviteInput,
      relayUrl,
      displayName = 'Remote Helper',
      forceRelay = false,
      privacyMode = false,
      allowInsecureLocalRelay = false,
      lanTimeoutMs = 2000,
      pollIntervalMs,
      signalingOptions = {},
    } = options || {};

    const parsed = parseHelperInviteInput(inviteInput, { allowInsecureLocalRelay });
    if (!parsed.ok) {
      return {
        ok: false,
        status: parsed.code === 'TOKEN_EXPIRED' ? 401 : 400,
        code: parsed.code,
        error: parsed.error,
      };
    }

    const netSettings = await getSupportNetworkSettings(this.persistence);
    const effectivePrivacy = Boolean(privacyMode || netSettings.privacyRelayOnly);
    const effectiveForceRelay = Boolean(forceRelay || effectivePrivacy);

    const lanCandidates = Array.isArray(parsed.payload?.lan) ? parsed.payload.lan : [];
    const certFp = parsed.payload?.certFp || null;
    const rawRelayUrl = parsed.payload?.relay || (relayUrl !== undefined ? relayUrl : (netSettings.relayUrl || null));
    let effectiveRelayUrl = rawRelayUrl;

    if (!netSettings.relayEnabled) {
      const hasValidLan = lanCandidates.length > 0 && Boolean(certFp);
      if (effectiveForceRelay || effectivePrivacy || !hasValidLan) {
        return {
          ok: false,
          status: 403,
          code: 'RELAY_DISABLED_BY_SETTINGS',
          error: 'Relay connections are disabled by the Relay Kill Switch in Settings.',
        };
      }
      // Kill switch ON: permit LAN-only connection but completely strip relay fallback
      effectiveRelayUrl = null;
    }

    const helperIdentity = createEphemeralIdentity();
    const sessionId = crypto.randomUUID();
    const roomId = parsed.room || parsed.payload?.room;
    const targetToken = crypto.randomBytes(32).toString('hex');

    const session = {
      sessionId,
      code: generateSupportCode(),
      numericId: `${roomId.slice(0, 3)}-${roomId.slice(3, 6)}-${roomId.slice(6, 9)}`,
      roomId,
      operatorName: sanitizeLabel(displayName, 'Remote Helper'),
      targetName: 'Recipient Workstation',
      state: 'AWAITING_APPROVAL',
      viewOnly: true,
      remoteControlAllowed: false,
      controlEpoch: 0,
      requestedScopes: { viewOnly: true, remoteControl: false, fileTransfer: true, diagnostics: true },
      grantedScopes: { viewOnly: true, remoteControl: false, fileTransfer: false, diagnostics: false },
      privacyMasking: false,
      helperIdentityVerified: false,
      scamWarningAcknowledged: false,
      hostToken: null,
      targetToken,
      hostSignals: [],
      targetSignals: [],
      totalSignals: 0,
      createdAt: new Date().toISOString(),
      expiresAt: parsed.payload?.exp
        ? new Date(parsed.payload.exp * 1000).toISOString()
        : new Date(Date.now() + DEFAULT_INVITE_EXPIRY_MS).toISOString(),
      expiresAtMs: parsed.payload?.exp
        ? parsed.payload.exp * 1000
        : Date.now() + DEFAULT_INVITE_EXPIRY_MS,
      approvedAt: null,
      endedAt: null,
      endReason: null,
      isCrossNetworkV2: true,
      v2Role: 'helper',
      transport: 'relay',
      sasVerified: false,
      requiresSasConfirmation: !parsed.hasSecretK,
      icePath: null,
      peerPub: null,
      peerWitness: null,
      lastSentWitness: null,
      localIdentity: helperIdentity,
      inviteSecretK: parsed.payload?.k || null,
      hasSecretK: Boolean(parsed.hasSecretK),
      relayUrl: effectiveRelayUrl,
      allowInsecureLocalRelay: Boolean(allowInsecureLocalRelay),
      localBindingSdp: null,
      remoteBindingSdp: null,
      remoteDtlsFingerprints: null,
      peerHello: null,
      transcriptBytes: null,
      transcriptHashHex: null,
      sasCode: null,
      sasFormatted: null,
      bindingMode: parsed.hasSecretK ? 'hmac_bound' : 'sas_required',
      channelBindingVerified: false,
      channelBindingFailed: false,
      v2Inbox: [],
    };

    const client = new SupportSignalingClient({
      ...(signalingOptions && typeof signalingOptions === 'object' ? signalingOptions : {}),
      role: 'helper',
      roomId,
      relayUrl: effectiveRelayUrl,
      lanCandidates,
      certFp,
      displayName: session.operatorName,
      allowInsecureLocalRelay,
      pollIntervalMs,
    });

    let conn;
    try {
      conn = await client.connectDualTransport({
        forceRelay: effectiveForceRelay,
        privacyMode: effectivePrivacy,
        lanCandidates,
        certFp,
        relayUrl: effectiveRelayUrl,
        allowInsecureLocalRelay,
        roomId,
        role: 'helper',
        displayName: session.operatorName,
        lanTimeoutMs,
      });
    } catch (err) {
      await client.close({ sendBye: false }).catch(() => {});
      if (err && err.code === 'TLS_PIN_MISMATCH') {
        this.recordAudit('TLS_PIN_MISMATCH', session, { reason: err.message });
        return {
          ok: false,
          status: 403,
          code: 'TLS_PIN_MISMATCH',
          aborted: true,
          error: err.message,
        };
      }
      return {
        ok: false,
        status: err?.status || 400,
        code: err?.code || 'JOIN_FAILED',
        error: err?.message || 'Failed to join support room',
      };
    }

    session.transport = conn.transportUsed;
    this.sessions.set(sessionId, session);
    this.activeClients.set(sessionId, client);
    this._wireSignalingClientEvents(session, client);
    this._persistSession(session);

    if (conn.fallbackOccurred) {
      this.recordAudit('TRANSPORT_FALLBACK', session, {
        reason: conn.fallbackReason || 'LAN unreachable; fell back to relay',
      });
    }

    const auditMeta = parsed.payload ? redactInviteForAudit(parsed.payload) : { mode: parsed.mode, roomHint: roomId.slice(0, 3) };
    this.recordAudit('HELPER_JOINED', session, {
      reason: `Joined via ${conn.transportUsed} (${JSON.stringify(auditMeta)})`,
    });

    return {
      ok: true,
      status: 200,
      sessionId,
      roomId,
      mode: parsed.mode,
      hasSecretK: Boolean(parsed.hasSecretK),
      requiresSasConfirmation: !parsed.hasSecretK,
      transport: conn.transportUsed,
      privacyRelayOnly: effectivePrivacy,
      effectiveWebRtcPolicy: resolveWebRtcIpPolicy({
        mode: effectivePrivacy ? 'privacy_relay' : (conn.transportUsed === 'lan' ? 'lan' : 'internet'),
        privacyRelayOnly: effectivePrivacy,
      }),
      fallbackOccurred: Boolean(conn.fallbackOccurred),
      fallbackReason: conn.fallbackReason || null,
      helperPublicKeyFp: helperIdentity.publicKeyFp,
      targetToken,
      expiresAt: conn.expiresAt || session.expiresAt,
    };
  }

  async beginChannelBinding({ sessionId, localSdp } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || session.state === 'ENDED') {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Active support session not found' };
    }
    if (typeof localSdp !== 'string' || !localSdp.trim()) {
      return { ok: false, status: 400, code: 'SDP_REQUIRED', error: 'Local SDP is required for channel binding' };
    }
    if (sdpContainsMedia(localSdp) && session.state !== 'ACTIVE_VIEW_ONLY') {
      this.recordAudit('PRE_APPROVAL_MEDIA_BLOCKED', session, {
        reason: 'Blocked local media SDP during pre-approval channel binding',
      });
      return {
        ok: false,
        status: 403,
        code: 'PRE_APPROVAL_MEDIA_BLOCKED',
        error: 'Video/audio media SDP is strictly blocked before Recipient approval',
      };
    }

    session.localBindingSdp = localSdp;
    const role = session.v2Role || 'host';
    const name = role === 'host' ? session.targetName : session.operatorName;
    const hello = createHelloMessage({
      role,
      name,
      identity: session.localIdentity,
    });

    const msgType = role === 'host' ? 'offer' : 'answer';
    await this.sendSignalingMessage({
      sessionId,
      type: msgType,
      kind: 'channel_hello',
      sdp: localSdp,
      payload: { hello },
    });

    return {
      ok: true,
      status: 200,
      sessionId,
      hello,
      localSdp,
    };
  }

  async processPeerHello({ sessionId, remoteSdp, hello } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || session.state === 'ENDED') {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Active support session not found' };
    }
    if (!session.localBindingSdp || !session.localIdentity) {
      return { ok: false, status: 400, code: 'LOCAL_BINDING_NOT_STARTED', error: 'Call beginChannelBinding first' };
    }
    if (sdpContainsMedia(remoteSdp) && session.state !== 'ACTIVE_VIEW_ONLY') {
      this.recordAudit('PRE_APPROVAL_MEDIA_BLOCKED', session, {
        reason: 'Blocked remote media SDP during pre-approval channel binding',
      });
      return {
        ok: false,
        status: 403,
        code: 'PRE_APPROVAL_MEDIA_BLOCKED',
        error: 'Video/audio media SDP is strictly blocked before Recipient approval',
      };
    }
    if (!hello || typeof hello.pub !== 'string' || typeof hello.nonce !== 'string') {
      return { ok: false, status: 400, code: 'INVALID_HELLO', error: 'Peer HELLO message is missing public key or nonce' };
    }

    session.remoteBindingSdp = remoteSdp;
    session.peerHello = hello;
    session.peerPub = hello.pub;

    const isHost = session.v2Role === 'host';
    const hostPub = isHost ? session.localIdentity.publicKeyDerB64Url : hello.pub;
    const hostNonce = isHost ? session.localIdentity.nonce : hello.nonce;
    const helperPub = isHost ? hello.pub : session.localIdentity.publicKeyDerB64Url;
    const helperNonce = isHost ? hello.nonce : session.localIdentity.nonce;

    const { transcriptBytes, transcriptHashHex, dtlsFingerprints } = buildChannelBindingTranscript({
      localSdp: session.localBindingSdp,
      remoteSdp,
      hostPub,
      helperPub,
      hostNonce,
      helperNonce,
    });

    const sas = deriveSixDigitSas(transcriptBytes);
    session.transcriptBytes = transcriptBytes;
    session.transcriptHashHex = transcriptHashHex;
    session.dtlsFingerprints = dtlsFingerprints;
    session.sasCode = sas.raw;
    session.sasFormatted = sas.formatted;

    const auth = createHelloAuthMessage({
      transcriptBytes,
      identity: session.localIdentity,
      secretK: session.inviteSecretK,
    });

    this._persistSession(session);

    const msgType = isHost ? 'offer' : 'answer';
    await this.sendSignalingMessage({
      sessionId,
      type: msgType,
      kind: 'channel_auth',
      payload: { auth },
    });

    return {
      ok: true,
      status: 200,
      sessionId,
      transcriptHashHex,
      sasCode: sas.raw,
      sasFormatted: sas.formatted,
      auth,
    };
  }

  async processPeerHelloAuth({ sessionId, auth } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || session.state === 'ENDED') {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Active support session not found' };
    }
    if (!session.transcriptBytes || !session.peerHello?.pub) {
      return { ok: false, status: 400, code: 'TRANSCRIPT_NOT_READY', error: 'Call processPeerHello before verifying HELLO_AUTH' };
    }

    const verifySecretK =
      session.v2Role === 'host' && (!auth || !auth.mac) ? null : session.inviteSecretK;

    const res = verifyPeerHelloAuth({
      transcriptBytes: session.transcriptBytes,
      remotePub: session.peerHello.pub,
      authMsg: auth,
      secretK: verifySecretK,
    });

    if (!res.ok) {
      session.channelBindingFailed = true;
      session.channelBindingVerified = false;
      this.recordAudit('CHANNEL_BINDING_FAILED', session, {
        reason: res.error || res.code || 'Channel binding verification failed',
      });

      const isHost = session.v2Role === 'host';
      const activeClient = this.activeClients.get(sessionId);
      if (activeClient) {
        this.activeClients.delete(sessionId);
        await activeClient.close({
          sendAuthFail: isHost,
          sendBye: !isHost,
          reason: 'CHANNEL_BINDING_FAILED',
        }).catch(() => {});
      }
      if (session.roomId) {
        const room = this.v2Rooms.get(session.roomId);
        if (room) {
          room.helperInbox.push({ type: 'error', code: 'AUTH_FAILED' });
          room.burned = true;
        }
      }
      this.stopSession({
        sessionId,
        allowLocalOwner: true,
        reason: res.error || 'Channel binding verification failed (MITM suspected)',
      });
      return {
        ok: false,
        status: 403,
        code: 'CHANNEL_BINDING_FAILED',
        reasonCode: res.code || 'CHANNEL_BINDING_FAILED',
        aborted: true,
        authFailSent: isHost,
        error: res.error || 'Channel binding verification failed',
      };
    }

    session.channelBindingVerified = true;
    session.channelBindingFailed = false;
    session.bindingMode = res.mode;
    session.requiresSasConfirmation = Boolean(res.requiresSasConfirmation);
    try {
      session.remoteDtlsFingerprints = extractSdpDtlsFingerprints(session.remoteBindingSdp);
    } catch (_) {
      session.remoteDtlsFingerprints = Array.isArray(session.dtlsFingerprints) ? session.dtlsFingerprints : [];
    }
    if (res.autoVerified) {
      session.sasVerified = true;
    }
    if (res.sas) {
      session.sasCode = res.sas.raw;
      session.sasFormatted = res.sas.formatted;
    }

    this._persistSession(session);
    this.recordAudit('CHANNEL_BINDING_VERIFIED', session, {
      reason: `mode=${res.mode}, peerPubFp=${res.peerPub?.fingerprint || 'unknown'}`,
    });

    return {
      ok: true,
      status: 200,
      sessionId,
      mode: res.mode,
      autoVerified: res.autoVerified,
      requiresSasConfirmation: res.requiresSasConfirmation,
      sas: res.sas,
      peerPub: res.peerPub,
    };
  }

  async sendSignalingMessage({ sessionId, type, sdp, candidate, kind, payload, stage } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || session.state === 'ENDED') {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found or ended' };
    }

    const sdpText = sdp || payload?.sdp || '';
    if ((sdpContainsMedia(sdpText) || stage === 'media') && session.state !== 'ACTIVE_VIEW_ONLY') {
      this.recordAudit('PRE_APPROVAL_MEDIA_BLOCKED', session, {
        reason: 'Blocked outbound pre-approval media SDP',
      });
      return {
        ok: false,
        status: 403,
        code: 'PRE_APPROVAL_MEDIA_BLOCKED',
        error: 'Video/audio media SDP is strictly blocked before Recipient approval',
      };
    }

    const frame = {
      type,
      ...(kind ? { kind } : {}),
      ...(sdp ? { sdp } : {}),
      ...(candidate ? { candidate } : {}),
      ...(payload !== undefined ? { payload } : {}),
      ...(stage ? { stage } : {}),
    };

    if (session.v2Role === 'host' && session.transport === 'lan' && session.roomId) {
      const room = this.v2Rooms.get(session.roomId);
      if (room && !room.burned) {
        room.helperInbox.push(frame);
        return { ok: true, status: 200, transport: 'lan' };
      }
    }

    const client = this.activeClients.get(sessionId);
    if (!client) {
      return { ok: false, status: 409, code: 'SIGNALING_NOT_CONNECTED', error: 'No active signaling connection for session' };
    }

    await client.sendSignal(frame);
    return { ok: true, status: 200, transport: client.transport || session.transport };
  }

  pollV2Messages({ sessionId, sinceIndex = 0 } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session) {
      return { ok: false, status: 404, error: 'Support session not found' };
    }
    const inbox = Array.isArray(session.v2Inbox) ? session.v2Inbox : [];
    const start = Math.max(0, Number.isFinite(Number(sinceIndex)) ? Math.floor(Number(sinceIndex)) : 0);
    return {
      ok: true,
      status: 200,
      sessionId,
      state: session.state,
      transport: session.transport || 'lan',
      messages: inbox.slice(start),
      nextIndex: inbox.length,
    };
  }

  async fetchSessionTurnCredentials({ sessionId } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || session.state === 'ENDED') {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found' };
    }
    const client = this.activeClients.get(sessionId);
    if (!client) {
      return { ok: false, status: 409, code: 'RELAY_NOT_CONNECTED', error: 'Relay client is not connected' };
    }
    return client.fetchTurnCredentials();
  }

  updateIcePath({ sessionId, icePath } = {}) {
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session) {
      return { ok: false, status: 404, error: 'Support session not found' };
    }
    const clean = typeof icePath === 'string' ? icePath.trim().toLowerCase() : '';
    if (!ALLOWED_ICE_PATHS.has(clean)) {
      return { ok: false, status: 400, error: 'Invalid ICE candidate path' };
    }
    session.icePath = clean;
    this._persistSession(session);
    this.recordAudit('ICE_PATH_ESTABLISHED', session, { reason: `icePath=${clean}` });
    return { ok: true, status: 200, sessionId, icePath: clean };
  }

  async resumeV2Signaling({ sessionId } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session || session.state === 'ENDED') {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found or ended' };
    }
    if (session.transport === 'lan') {
      return { ok: true, status: 200, transport: 'lan', resumed: false, alreadyConnected: true };
    }
    const client = this.activeClients.get(cleanId);
    if (!client) {
      return { ok: false, status: 409, code: 'SIGNALING_NOT_CONNECTED', error: 'No active signaling client' };
    }
    try {
      const res = await client.resume();
      if (!res?.alreadyConnected) {
        this.recordAudit('SESSION_RECONNECTED', session, { reason: 'Signaling resumed cleanly on demand' });
      }
      return {
        ok: true,
        status: 200,
        transport: res.transport || 'relay',
        resumed: !res.alreadyConnected,
        alreadyConnected: Boolean(res.alreadyConnected),
      };
    } catch (err) {
      return {
        ok: false,
        status: 409,
        code: err?.code || 'RESUME_FAILED',
        error: err?.message || 'Failed to resume relay signaling',
      };
    }
  }

  recordReconnectOutcome({ sessionId, outcome, attempt = 0, reason = '' } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found' };
    }
    const eventMap = {
      attempt: 'SESSION_RECONNECT_ATTEMPT',
      reconnected: 'SESSION_RECONNECTED',
      failed: 'SESSION_RECONNECT_FAILED',
    };
    const eventName = eventMap[outcome];
    if (!eventName) {
      return { ok: false, status: 400, error: 'Invalid reconnect outcome' };
    }
    const cleanReason = sanitizeLabel(
      reason || (outcome === 'reconnected' ? `Recovered after attempt ${attempt}` : `Reconnect ${outcome} (attempt ${attempt})`),
      eventName,
      180
    );
    this.recordAudit(eventName, session, { reason: cleanReason });
    return { ok: true, status: 200, event: eventName };
  }

  recordClipboardAudit({ sessionId, direction, charCount, sha256Prefix } = {}) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found' };
    }
    const safeDir = direction === 'accepted' ? 'accepted' : direction === 'sent' ? 'sent' : null;
    if (!safeDir) {
      return { ok: false, status: 400, error: 'Invalid clipboard audit direction' };
    }
    const safeCount = Math.max(1, Math.min(16384, Math.floor(Number(charCount) || 0)));
    const trimmedPrefix = typeof sha256Prefix === 'string' ? sha256Prefix.trim().toLowerCase() : '';
    const safePrefix = /^[a-f0-9]{8,16}$/.test(trimmedPrefix) ? trimmedPrefix : 'unavailable';
    const eventName = safeDir === 'sent' ? 'CLIPBOARD_PUSH_SENT' : 'CLIPBOARD_PUSH_ACCEPTED';
    const reason = `direction=${safeDir}; charCount=${safeCount}; sha256Prefix=${safePrefix}`;
    this.recordAudit(eventName, session, { reason });
    return {
      ok: true,
      status: 200,
      event: eventName,
      direction: safeDir,
      charCount: safeCount,
      sha256Prefix: safePrefix,
    };
  }

  async createAuditWitnessReceipt(sessionIdOrPayload) {
    const rawId =
      typeof sessionIdOrPayload === 'string'
        ? sessionIdOrPayload
        : sessionIdOrPayload && typeof sessionIdOrPayload.sessionId === 'string'
          ? sessionIdOrPayload.sessionId
          : '';
    const cleanId = rawId.trim();
    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found' };
    }
    if (!session.localIdentity || !session.localIdentity.privateKey || !session.localIdentity.publicKeyDerB64Url) {
      return {
        ok: false,
        status: 400,
        code: 'NO_EPHEMERAL_IDENTITY',
        error: 'Session has no ephemeral Ed25519 identity for audit witness signing',
      };
    }

    let head = { headSeq: 0, headHash: 'GENESIS', eventCount: 0 };
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      if (typeof this.persistence.getRemoteSupportAuditHead === 'function') {
        head = await this.persistence.getRemoteSupportAuditHead();
      }
    } else if (this.auditLog.length > 0) {
      head = {
        headSeq: this.auditLog.length,
        headHash: crypto.createHash('sha256').update(JSON.stringify(this.auditLog[0])).digest('hex'),
        eventCount: this.auditLog.length,
      };
    }

    const timestamp = new Date().toISOString();
    const receipt = createAuditWitnessMessage({
      sessionId: session.sessionId,
      role: session.v2Role === 'helper' ? 'helper' : 'host',
      headSeq: head.headSeq,
      headHash: head.headHash,
      eventCount: head.eventCount,
      timestamp,
      identity: session.localIdentity,
    });
    session.lastSentWitness = {
      headSeq: receipt.headSeq,
      headHash: receipt.headHash,
      eventCount: receipt.eventCount,
      timestamp: receipt.timestamp,
      role: receipt.role,
    };
    return {
      ok: true,
      status: 200,
      receipt,
    };
  }

  async verifyAndRecordPeerWitness(sessionIdOrPayload, receiptArg) {
    const cleanId =
      typeof sessionIdOrPayload === 'string'
        ? sessionIdOrPayload.trim()
        : sessionIdOrPayload && typeof sessionIdOrPayload.sessionId === 'string'
          ? sessionIdOrPayload.sessionId.trim()
          : '';
    const receipt =
      receiptArg !== undefined
        ? receiptArg
        : sessionIdOrPayload && typeof sessionIdOrPayload === 'object'
          ? sessionIdOrPayload.receipt
          : null;

    const session = cleanId ? this.sessions.get(cleanId) : null;
    if (!session) {
      return { ok: false, status: 404, code: 'SESSION_NOT_FOUND', error: 'Support session not found' };
    }
    if (!session.channelBindingVerified || !session.peerPub) {
      return {
        ok: false,
        status: 403,
        code: 'CHANNEL_NOT_VERIFIED',
        error: 'Cannot verify peer audit witness before Ed25519 channel binding succeeds',
      };
    }

    const verifiedRes = verifyAuditWitnessMessage({
      receipt,
      expectedPeerPub: session.peerPub,
    });
    if (!verifiedRes.ok) {
      this.recordAudit('PEER_AUDIT_WITNESS_INVALID', session, {
        reason: `${verifiedRes.code}: ${verifiedRes.error}`,
      });
      if (
        this.persistence &&
        typeof this.persistence.isReady === 'function' &&
        this.persistence.isReady() &&
        typeof this.persistence.getRemoteSupportAuditHead === 'function'
      ) {
        await this.persistence.getRemoteSupportAuditHead().catch(() => {});
      }
      return {
        ok: false,
        status: 403,
        code: verifiedRes.code,
        error: verifiedRes.error,
      };
    }

    const digest = {
      peerSessionId: verifiedRes.sessionId,
      role: verifiedRes.role,
      headSeq: verifiedRes.headSeq,
      headHash: verifiedRes.headHash,
      eventCount: verifiedRes.eventCount,
      timestamp: verifiedRes.timestamp,
      peerPubFp: verifiedRes.peerPubFp,
      verified: true,
      verifiedAt: new Date().toISOString(),
    };
    session.peerWitness = digest;
    this._persistSession(session);
    this.recordAudit('PEER_AUDIT_WITNESS_VERIFIED', session, {
      reason: `role=${digest.role}; headSeq=${digest.headSeq}; headHash=${digest.headHash}; eventCount=${digest.eventCount}; peerPubFp=${digest.peerPubFp}; verified=true`,
    });
    if (
      this.persistence &&
      typeof this.persistence.isReady === 'function' &&
      this.persistence.isReady() &&
      typeof this.persistence.getRemoteSupportAuditHead === 'function'
    ) {
      await this.persistence.getRemoteSupportAuditHead().catch(() => {});
    }

    return {
      ok: true,
      status: 200,
      sessionId: session.sessionId,
      peerWitness: digest,
    };
  }

  exportSessionAudit(sessionId) {
    const cleanId = typeof sessionId === 'string' ? sessionId.trim() : '';
    const session = cleanId ? this.sessions.get(cleanId) : null;
    const entries = cleanId
      ? this.auditLog.filter((e) => e.sessionId === cleanId).map((e) => ({ ...e }))
      : this.getAuditHistory();
    let peerPubFp = null;
    if (session?.peerPub) {
      try {
        peerPubFp = crypto
          .createHash('sha256')
          .update(Buffer.from(String(session.peerPub), 'base64url'))
          .digest('hex')
          .slice(0, 16);
      } catch (_) {}
    }
    return {
      ok: true,
      exportedAt: new Date().toISOString(),
      session: session
        ? {
            sessionId: session.sessionId,
            roomId: session.roomId || null,
            operatorName: session.operatorName,
            targetName: session.targetName || null,
            state: session.state,
            transport: session.transport || 'lan',
            sasVerified: Boolean(session.sasVerified),
            peerPubFp,
            peerWitness: session.peerWitness || null,
            lastSentWitness: session.lastSentWitness || null,
          }
        : null,
      peerWitness: session?.peerWitness || null,
      auditEntries: entries,
    };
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
