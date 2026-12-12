const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { persistenceStore } = require('./persistenceStore');

const ALLOWED_KEY_NAMES = new Set([
  'virustotal',
  'gemini',
  'openai',
  'hibp',
  'turn',
  'smtp_pass',
  'telegram_token',
  'webhook_secret',
]);
const DEFAULT_SETTINGS = {
  retentionDays: 30,
  cpuAlertThreshold: 88,
  ramAlertThreshold: 90,
  scheduledScanInterval: 'OFF',
  privacyMasking: false,
  stunUrl: '',
  turnUrl: '',
  turnUsername: '',
  maxTransferMb: 50,
  notifyDesktop: true,
  webhookUrl: '',
  telegramChatId: '',
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: true,
  smtpUser: '',
  smtpTo: '',
  geoIpCsvPath: '',
  weeklyReportEnabled: false,
  outboundAlertThresholdMbps: 50,
  onboardingCompleted: false,
};

class SecurityStore {
  constructor(customBaseDir = null) {
    this.customBaseDir = customBaseDir;
    this.fallbackKey = null;
  }

  getBaseDir() {
    if (this.customBaseDir) return this.customBaseDir;
    try {
      const { app } = require('electron');
      if (app && typeof app.getPath === 'function') {
        return app.getPath('userData');
      }
    } catch (_) {}
    return path.join(os.homedir(), '.cybershield');
  }

  _ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  }

  _getSafeStorage() {
    try {
      const { safeStorage } = require('electron');
      if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
        return safeStorage;
      }
    } catch (_) {}
    return null;
  }

  _getFallbackKey() {
    if (this.fallbackKey) return this.fallbackKey;
    const baseDir = this.getBaseDir();
    this._ensureDir(baseDir);
    const keyFile = path.join(baseDir, '.security_store.key');
    try {
      if (fs.existsSync(keyFile)) {
        const raw = fs.readFileSync(keyFile, 'utf8').trim();
        if (/^[a-f0-9]{64}$/i.test(raw)) {
          this.fallbackKey = Buffer.from(raw, 'hex');
          return this.fallbackKey;
        }
      }
    } catch (_) {}
    const generated = crypto.randomBytes(32);
    try {
      fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    } catch (_) {}
    this.fallbackKey = generated;
    return generated;
  }

  _encryptText(plainText) {
    const ss = this._getSafeStorage();
    if (ss) {
      return {
        mode: 'safeStorage',
        payload: ss.encryptString(plainText).toString('base64'),
      };
    }
    const key = this._getFallbackKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      mode: 'aes-256-gcm',
      payload: `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`,
    };
  }

  _decryptText(record) {
    if (!record || !record.payload) return null;
    if (record.mode === 'safeStorage') {
      const ss = this._getSafeStorage();
      if (!ss) return null;
      try {
        return ss.decryptString(Buffer.from(record.payload, 'base64'));
      } catch (_) {
        return null;
      }
    }
    if (record.mode === 'aes-256-gcm') {
      try {
        const parts = String(record.payload).split('.');
        if (parts.length !== 3) return null;
        const iv = Buffer.from(parts[0], 'base64');
        const tag = Buffer.from(parts[1], 'base64');
        const ciphertext = Buffer.from(parts[2], 'base64');
        const decipher = crypto.createDecipheriv('aes-256-gcm', this._getFallbackKey(), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  _getKeysFilePath() {
    const dir = this.getBaseDir();
    this._ensureDir(dir);
    return path.join(dir, 'api_keystore.json');
  }

  _readKeystore() {
    const filePath = this._getKeysFilePath();
    if (!fs.existsSync(filePath)) return {};
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  _writeKeystore(map) {
    const filePath = this._getKeysFilePath();
    fs.writeFileSync(filePath, JSON.stringify(map, null, 2), { mode: 0o600 });
  }

  saveApiKey(provider, rawKey) {
    const keyName = String(provider || '').trim().toLowerCase();
    if (!ALLOWED_KEY_NAMES.has(keyName)) {
      return { ok: false, error: 'Unsupported API key provider' };
    }
    const clean = typeof rawKey === 'string' ? rawKey.trim() : '';
    const map = this._readKeystore();

    if (!clean) {
      delete map[keyName];
      this._writeKeystore(map);
      this.appendAuditLog({
        category: 'SECURITY',
        action: `API_KEY_REMOVED:${keyName.toUpperCase()}`,
        details: { provider: keyName },
      });
      return { ok: true, configured: false };
    }

    const encrypted = this._encryptText(clean);
    map[keyName] = {
      ...encrypted,
      last4: clean.slice(-4),
      updatedAt: new Date().toISOString(),
    };
    this._writeKeystore(map);
    this.appendAuditLog({
      category: 'SECURITY',
      action: `API_KEY_SAVED:${keyName.toUpperCase()}`,
      details: { provider: keyName, protection: encrypted.mode },
    });
    return {
      ok: true,
      configured: true,
      protection: encrypted.mode,
      last4: clean.slice(-4),
    };
  }

  getApiKeysSummary() {
    const map = this._readKeystore();
    const ssAvailable = Boolean(this._getSafeStorage());
    const out = {};
    for (const k of ALLOWED_KEY_NAMES) {
      const rec = map[k];
      out[k] = {
        configured: Boolean(rec && rec.payload),
        protection: rec?.mode || (ssAvailable ? 'safeStorage' : 'aes-256-gcm'),
        last4: rec?.last4 ? `••••${rec.last4}` : null,
        updatedAt: rec?.updatedAt || null,
      };
    }
    return { keychainAvailable: ssAvailable, keys: out };
  }

  getDecryptedApiKey(provider) {
    const keyName = String(provider || '').trim().toLowerCase();
    if (!ALLOWED_KEY_NAMES.has(keyName)) return null;
    const map = this._readKeystore();
    if (!map[keyName]) return null;
    return this._decryptText(map[keyName]);
  }

  _getSettingsFilePath() {
    const dir = this.getBaseDir();
    this._ensureDir(dir);
    return path.join(dir, 'user_settings.json');
  }

  getSettings() {
    const filePath = this._getSettingsFilePath();
    if (!fs.existsSync(filePath)) return { ...DEFAULT_SETTINGS };
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return { ...DEFAULT_SETTINGS, ...(parsed || {}) };
    } catch (_) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  updateSettings(partial) {
    const current = this.getSettings();
    const next = { ...current };
    if (partial && typeof partial === 'object') {
      if (partial.retentionDays !== undefined) {
        next.retentionDays = Math.min(365, Math.max(1, Number(partial.retentionDays) || 30));
      }
      if (partial.cpuAlertThreshold !== undefined) {
        next.cpuAlertThreshold = Math.min(100, Math.max(40, Number(partial.cpuAlertThreshold) || 88));
      }
      if (partial.ramAlertThreshold !== undefined) {
        next.ramAlertThreshold = Math.min(100, Math.max(40, Number(partial.ramAlertThreshold) || 90));
      }
      if (typeof partial.scheduledScanInterval === 'string') {
        const allowed = new Set(['OFF', 'DAILY', 'WEEKLY']);
        if (allowed.has(partial.scheduledScanInterval)) {
          next.scheduledScanInterval = partial.scheduledScanInterval;
        }
      }
      if (typeof partial.privacyMasking === 'boolean') {
        next.privacyMasking = partial.privacyMasking;
      }
      if (typeof partial.stunUrl === 'string') {
        next.stunUrl = partial.stunUrl.trim().slice(0, 256);
      }
      if (typeof partial.turnUrl === 'string') {
        next.turnUrl = partial.turnUrl.trim().slice(0, 256);
      }
      if (typeof partial.turnUsername === 'string') {
        next.turnUsername = partial.turnUsername.trim().slice(0, 128);
      }
      if (partial.maxTransferMb !== undefined) {
        next.maxTransferMb = Math.min(250, Math.max(1, Number(partial.maxTransferMb) || 50));
      }
      if (typeof partial.notifyDesktop === 'boolean') {
        next.notifyDesktop = partial.notifyDesktop;
      }
      if (typeof partial.webhookUrl === 'string') {
        next.webhookUrl = partial.webhookUrl.trim().slice(0, 512);
      }
      if (typeof partial.telegramChatId === 'string') {
        next.telegramChatId = partial.telegramChatId.trim().slice(0, 128);
      }
      if (typeof partial.smtpHost === 'string') {
        next.smtpHost = partial.smtpHost.trim().slice(0, 256);
      }
      if (partial.smtpPort !== undefined) {
        next.smtpPort = Math.min(65535, Math.max(1, Number(partial.smtpPort) || 587));
      }
      if (typeof partial.smtpSecure === 'boolean') {
        next.smtpSecure = partial.smtpSecure;
      }
      if (typeof partial.smtpUser === 'string') {
        next.smtpUser = partial.smtpUser.trim().slice(0, 256);
      }
      if (typeof partial.smtpTo === 'string') {
        next.smtpTo = partial.smtpTo.trim().slice(0, 256);
      }
      if (typeof partial.geoIpCsvPath === 'string') {
        next.geoIpCsvPath = partial.geoIpCsvPath.trim().slice(0, 1024);
      }
      if (typeof partial.weeklyReportEnabled === 'boolean') {
        next.weeklyReportEnabled = partial.weeklyReportEnabled;
      }
      if (partial.outboundAlertThresholdMbps !== undefined) {
        next.outboundAlertThresholdMbps = Math.min(10000, Math.max(1, Number(partial.outboundAlertThresholdMbps) || 50));
      }
      if (typeof partial.onboardingCompleted === 'boolean') {
        next.onboardingCompleted = partial.onboardingCompleted;
      }
    }
    fs.writeFileSync(this._getSettingsFilePath(), JSON.stringify(next, null, 2));
    if (persistenceStore && persistenceStore.isReady()) {
      persistenceStore.setSetting('user_settings', next).catch(() => {});
    }
    this.appendAuditLog({
      category: 'SETTINGS',
      action: 'SETTINGS_UPDATED',
      details: next,
    });
    return next;
  }

  getIceServersConfig() {
    const s = this.getSettings();
    const iceServers = [];
    if (s.stunUrl) {
      iceServers.push({ urls: s.stunUrl });
    }
    if (s.turnUrl) {
      const turnCred = this.getDecryptedApiKey('turn');
      const turnEntry = { urls: s.turnUrl };
      if (s.turnUsername) turnEntry.username = s.turnUsername;
      if (turnCred) turnEntry.credential = turnCred;
      iceServers.push(turnEntry);
    }
    return {
      iceServers,
      maxTransferMb: s.maxTransferMb || 50,
      stunUrl: s.stunUrl || '',
      turnUrl: s.turnUrl || '',
      turnUsername: s.turnUsername || '',
      turnCredentialConfigured: Boolean(this.getDecryptedApiKey('turn')),
    };
  }

  _getAuditLogPath() {
    const dir = this.getBaseDir();
    this._ensureDir(dir);
    return path.join(dir, 'audit_trail.json');
  }

  appendAuditLog({ category = 'SYSTEM', action = 'EVENT', actor = 'local-owner', details = {} }) {
    const filePath = this._getAuditLogPath();
    let entries = [];
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (Array.isArray(parsed)) entries = parsed;
      }
    } catch (_) {}

    const entry = {
      id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      category: String(category),
      action: String(action),
      actor: String(actor),
      details: details && typeof details === 'object' ? details : {},
    };

    entries.unshift(entry);
    if (entries.length > 200) entries = entries.slice(0, 200);
    try {
      fs.writeFileSync(filePath, JSON.stringify(entries, null, 2));
    } catch (_) {}
    return entry;
  }

  getAuditLogs(limit = 50) {
    const filePath = this._getAuditLogPath();
    if (!fs.existsSync(filePath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.slice(0, Math.min(200, Math.max(1, Number(limit) || 50)));
    } catch (_) {
      return [];
    }
  }

  exportConfigBackup() {
    return {
      schemaVersion: '2.0',
      exportedAt: new Date().toISOString(),
      settings: this.getSettings(),
      apiKeysConfigured: this.getApiKeysSummary().keys,
      auditEntryCount: this.getAuditLogs(200).length,
    };
  }

  restoreConfigBackup(backupPayload) {
    if (!backupPayload || typeof backupPayload !== 'object' || !backupPayload.settings) {
      return { ok: false, error: 'Invalid CyberShield configuration backup payload' };
    }
    const updated = this.updateSettings(backupPayload.settings);
    this.appendAuditLog({
      category: 'SETTINGS',
      action: 'CONFIG_BACKUP_RESTORED',
      details: { schemaVersion: backupPayload.schemaVersion || 'unknown' },
    });
    return { ok: true, settings: updated };
  }
}

const securityStore = new SecurityStore();

module.exports = {
  SecurityStore,
  securityStore,
  DEFAULT_SETTINGS,
  ALLOWED_KEY_NAMES,
};
