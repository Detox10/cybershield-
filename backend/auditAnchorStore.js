const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ANCHOR_ENC_FILENAME = 'audit_anchor.enc';
const ANCHOR_FALLBACK_FILENAME = 'audit_anchor.json';

function getDefaultAnchorDir() {
  try {
    const electron = require('electron');
    if (electron && electron.app && typeof electron.app.getPath === 'function') {
      return electron.app.getPath('userData');
    }
  } catch (_) {}
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'cybershield');
}

function resolveSafeStorage(injectedSafeStorage) {
  if (injectedSafeStorage !== undefined) {
    return injectedSafeStorage;
  }
  try {
    const electron = require('electron');
    return electron && electron.safeStorage ? electron.safeStorage : null;
  } catch (_) {
    return null;
  }
}

function isSafeStorageReady(ss) {
  try {
    return Boolean(
      ss &&
        typeof ss.isEncryptionAvailable === 'function' &&
        ss.isEncryptionAvailable() &&
        typeof ss.encryptString === 'function' &&
        typeof ss.decryptString === 'function'
    );
  } catch (_) {
    return false;
  }
}

function atomicWriteFile(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, filePath);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, mode);
    } catch (_) {}
  }
}

function safeUnlink(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (_) {}
}

function createEmptyAnchorPayload() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    chains: {
      policy_audit: { seq: 0, rowHash: 'GENESIS', count: 0 },
      remote_support_audit: { seq: 0, rowHash: 'GENESIS', count: 0 },
    },
  };
}

function normalizeChainEntry(entry) {
  const e = entry && typeof entry === 'object' ? entry : {};
  return {
    seq: Math.max(0, Number(e.seq) || 0),
    rowHash: typeof e.rowHash === 'string' && e.rowHash.trim() ? e.rowHash.trim() : 'GENESIS',
    count: Math.max(0, Number(e.count) || 0),
  };
}

function normalizeAnchorPayload(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const chains = src.chains && typeof src.chains === 'object' ? src.chains : {};
  return {
    version: 1,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : new Date().toISOString(),
    chains: {
      policy_audit: normalizeChainEntry(chains.policy_audit),
      remote_support_audit: normalizeChainEntry(chains.remote_support_audit),
    },
  };
}

class AuditAnchorStore {
  constructor(options = {}) {
    this.anchorDir = options.anchorDir ? path.resolve(options.anchorDir) : getDefaultAnchorDir();
    this.safeStorage = options.safeStorage;
  }

  setAnchorDir(dir) {
    if (typeof dir === 'string' && dir.trim()) {
      this.anchorDir = path.resolve(dir.trim());
    }
  }

  setSafeStorage(ss) {
    this.safeStorage = ss;
  }

  getPaths() {
    return {
      dir: this.anchorDir,
      encPath: path.join(this.anchorDir, ANCHOR_ENC_FILENAME),
      fallbackPath: path.join(this.anchorDir, ANCHOR_FALLBACK_FILENAME),
    };
  }

  getProtectionInfo() {
    const ss = resolveSafeStorage(this.safeStorage);
    const ssReady = isSafeStorageReady(ss);
    const { encPath } = this.getPaths();

    if (ssReady) {
      return {
        storageMode: 'safeStorage',
        protectedAtRest: true,
        detail: 'Encrypted with OS safeStorage keychain (audit_anchor.enc)',
      };
    }

    if (fs.existsSync(encPath)) {
      return {
        storageMode: 'safeStorage-unavailable',
        protectedAtRest: false,
        detail: 'OS safeStorage unavailable — existing audit_anchor.enc cannot be decrypted',
      };
    }

    return {
      storageMode: 'plaintext-fallback',
      protectedAtRest: false,
      detail: 'OS safeStorage unavailable — fallback sidecar uses file permissions only (unprotected against same-user malware)',
    };
  }

  _encryptPayload(ss, payloadObj) {
    const plainJson = JSON.stringify(normalizeAnchorPayload(payloadObj));
    const buf = ss.encryptString(plainJson);
    const b64 = Buffer.isBuffer(buf) ? buf.toString('base64') : Buffer.from(buf).toString('base64');
    return JSON.stringify(
      {
        version: 1,
        encoding: 'safeStorage-base64',
        data: b64,
      },
      null,
      2
    );
  }

  _decryptPayload(ss, rawJson) {
    const envelope = JSON.parse(rawJson);
    if (!envelope || envelope.encoding !== 'safeStorage-base64' || typeof envelope.data !== 'string') {
      throw new Error('Malformed encrypted audit anchor envelope');
    }
    const cipherBuf = Buffer.from(envelope.data, 'base64');
    const plainJson = ss.decryptString(cipherBuf);
    return normalizeAnchorPayload(JSON.parse(plainJson));
  }

  /**
   * Read the persisted anchor sidecar without ever silently overwriting an existing
   * encrypted sidecar when safeStorage is unavailable.
   */
  readAnchor() {
    const { encPath, fallbackPath } = this.getPaths();
    const ss = resolveSafeStorage(this.safeStorage);
    const ssReady = isSafeStorageReady(ss);
    const hasEnc = fs.existsSync(encPath);
    const hasFallback = fs.existsSync(fallbackPath);

    if (!ssReady) {
      if (hasEnc) {
        return {
          exists: true,
          readable: false,
          reason: 'ANCHOR_UNREADABLE_SAFESTORAGE_UNAVAILABLE',
          anchor: null,
          protection: {
            storageMode: 'safeStorage-unavailable',
            protectedAtRest: false,
            detail: 'audit_anchor.enc exists, but OS safeStorage keychain is unavailable',
          },
        };
      }
      if (hasFallback) {
        try {
          const envelope = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
          const payload = envelope && envelope.payload ? envelope.payload : envelope;
          return {
            exists: true,
            readable: true,
            reason: null,
            anchor: normalizeAnchorPayload(payload),
            protection: this.getProtectionInfo(),
          };
        } catch (err) {
          return {
            exists: true,
            readable: false,
            reason: `ANCHOR_CORRUPT: ${err.message}`,
            anchor: null,
            protection: this.getProtectionInfo(),
          };
        }
      }
      return {
        exists: false,
        readable: false,
        reason: 'ANCHOR_FILE_MISSING',
        anchor: null,
        protection: this.getProtectionInfo(),
      };
    }

    // safeStorage IS available
    if (hasEnc) {
      try {
        const anchor = this._decryptPayload(ss, fs.readFileSync(encPath, 'utf8'));
        if (hasFallback) {
          safeUnlink(fallbackPath);
        }
        return {
          exists: true,
          readable: true,
          reason: null,
          anchor,
          protection: this.getProtectionInfo(),
        };
      } catch (err) {
        return {
          exists: true,
          readable: false,
          reason: `ANCHOR_DECRYPT_FAILED: ${err.message}`,
          anchor: null,
          protection: this.getProtectionInfo(),
        };
      }
    }

    // Migrate legacy/fallback plaintext sidecar automatically when safeStorage becomes available
    if (hasFallback) {
      try {
        const envelope = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
        const payload = normalizeAnchorPayload(envelope && envelope.payload ? envelope.payload : envelope);
        const encryptedEnvelope = this._encryptPayload(ss, payload);
        atomicWriteFile(encPath, encryptedEnvelope, 0o600);
        const verified = this._decryptPayload(ss, fs.readFileSync(encPath, 'utf8'));
        safeUnlink(fallbackPath);
        return {
          exists: true,
          readable: true,
          migratedFromFallback: true,
          reason: null,
          anchor: verified,
          protection: this.getProtectionInfo(),
        };
      } catch (err) {
        return {
          exists: true,
          readable: false,
          reason: `ANCHOR_MIGRATION_FAILED: ${err.message}`,
          anchor: null,
          protection: this.getProtectionInfo(),
        };
      }
    }

    return {
      exists: false,
      readable: false,
      reason: 'ANCHOR_FILE_MISSING',
      anchor: null,
      protection: this.getProtectionInfo(),
    };
  }

  writeAnchor(anchorObj) {
    const { encPath, fallbackPath } = this.getPaths();
    const ss = resolveSafeStorage(this.safeStorage);
    const ssReady = isSafeStorageReady(ss);

    if (!ssReady && fs.existsSync(encPath)) {
      return {
        ok: false,
        reason: 'ANCHOR_UNREADABLE_SAFESTORAGE_UNAVAILABLE',
        protection: this.getProtectionInfo(),
      };
    }

    const normalized = normalizeAnchorPayload({
      ...anchorObj,
      updatedAt: new Date().toISOString(),
    });

    if (ssReady) {
      const encContent = this._encryptPayload(ss, normalized);
      atomicWriteFile(encPath, encContent, 0o600);
      safeUnlink(fallbackPath);
      return {
        ok: true,
        anchor: normalized,
        path: encPath,
        protection: this.getProtectionInfo(),
      };
    }

    const fallbackContent = JSON.stringify(
      {
        version: 1,
        encoding: 'plaintext-fallback',
        payload: normalized,
      },
      null,
      2
    );
    atomicWriteFile(fallbackPath, fallbackContent, 0o600);
    return {
      ok: true,
      anchor: normalized,
      path: fallbackPath,
      protection: this.getProtectionInfo(),
    };
  }

  updateChainHead(chainKey, head) {
    if (chainKey !== 'policy_audit' && chainKey !== 'remote_support_audit') {
      throw new Error(`Unsupported audit chain key: ${chainKey}`);
    }
    const currentRead = this.readAnchor();
    if (currentRead.exists && !currentRead.readable) {
      return {
        ok: false,
        reason: currentRead.reason,
        protection: currentRead.protection,
      };
    }
    const baseAnchor = currentRead.readable && currentRead.anchor
      ? currentRead.anchor
      : createEmptyAnchorPayload();
    baseAnchor.chains[chainKey] = normalizeChainEntry(head);
    return this.writeAnchor(baseAnchor);
  }

  deleteAnchorFiles() {
    const { encPath, fallbackPath } = this.getPaths();
    safeUnlink(encPath);
    safeUnlink(fallbackPath);
  }
}

module.exports = {
  AuditAnchorStore,
  ANCHOR_ENC_FILENAME,
  ANCHOR_FALLBACK_FILENAME,
  createEmptyAnchorPayload,
  normalizeAnchorPayload,
};
