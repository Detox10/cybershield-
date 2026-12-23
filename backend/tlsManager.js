const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Lightweight pure-Node ASN.1 DER X.509 v3 self-signed certificate builder (zero OpenSSL binary required)
function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSequence(items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTag(0x31, Buffer.concat(items));
}

function derInt(bufOrNum) {
  let buf;
  if (typeof bufOrNum === 'number') {
    if (bufOrNum === 0) buf = Buffer.from([0]);
    else {
      const bytes = [];
      let n = bufOrNum;
      while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
      }
      buf = Buffer.from(bytes);
    }
  } else {
    buf = Buffer.from(bufOrNum);
  }
  // Strip redundant leading 0x00 bytes while preserving sign bit hygiene (minimal DER INTEGER)
  let start = 0;
  while (start < buf.length - 1 && buf[start] === 0x00 && (buf[start + 1] & 0x80) === 0) {
    start += 1;
  }
  if (start > 0) {
    buf = buf.subarray(start);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return derTag(0x02, buf);
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf) {
  return derTag(0x04, buf);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    const encoded = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      encoded.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...encoded);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8String(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derGeneralizedTime(date) {
  const iso = date.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z';
  return derTag(0x18, Buffer.from(iso, 'ascii'));
}

function derName(cnValue) {
  // RDNs: CN=<cnValue>
  return derSequence([
    derSet([derSequence([derOid('2.5.4.3'), derUtf8String(cnValue)])]),
  ]);
}

function buildSanExtension(hostnames, ips) {
  const generalNames = [];
  for (const host of hostnames) {
    generalNames.push(derTag(0x82, Buffer.from(host, 'ascii'))); // dNSName [2]
  }
  for (const ip of ips) {
    const octets = ip.split('.').map((n) => Number(n));
    if (octets.length === 4 && octets.every((o) => Number.isInteger(o) && o >= 0 && o <= 255)) {
      generalNames.push(derTag(0x87, Buffer.from(octets))); // iPAddress [7]
    }
  }
  const sanValue = derSequence(generalNames);
  return derSequence([derOid('2.5.29.17'), derOctetString(sanValue)]);
}

function generateSelfSignedCert({ commonName = 'CyberShield-LAN-Node', validityDays = 365 } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serialBytes = crypto.randomBytes(12);
  serialBytes[0] &= 0x7f;

  const now = new Date();
  const notAfter = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);

  // sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sigAlg = derSequence([derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])]);
  const issuer = derName(commonName);
  const validity = derSequence([derGeneralizedTime(now), derGeneralizedTime(notAfter)]);

  // Collect local IPv4 addresses for SAN so LAN IP verification succeeds cleanly
  const ips = new Set(['127.0.0.1']);
  try {
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      if (!Array.isArray(list)) continue;
      for (const iface of list) {
        if (iface.family === 'IPv4' && iface.address) ips.add(iface.address);
      }
    }
  } catch (_) {}

  const basicConstraints = derSequence([
    derOid('2.5.29.19'),
    Buffer.from([0x01, 0x01, 0xff]), // critical TRUE
    derOctetString(derSequence([])), // CA=FALSE
  ]);

  const sanExt = buildSanExtension(['localhost', os.hostname() || 'cybershield.local'], Array.from(ips));
  const extensions = derTag(0xa3, derSequence([basicConstraints, sanExt]));

  const tbsCertificate = derSequence([
    derTag(0xa0, derInt(2)), // v3
    derInt(serialBytes),
    sigAlg,
    issuer,
    validity,
    issuer,
    Buffer.from(publicKey),
    extensions,
  ]);

  const signer = crypto.createSign('SHA256');
  signer.update(tbsCertificate);
  const signature = signer.sign(privateKey);

  const fullCertDer = derSequence([tbsCertificate, sigAlg, derBitString(signature)]);
  const b64 = fullCertDer.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  const certPem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;

  const x509 = new crypto.X509Certificate(certPem);

  return {
    cert: certPem,
    key: privateKey,
    fingerprint256: x509.fingerprint256.toUpperCase(),
  };
}

function getDefaultTlsDir() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      return path.join(app.getPath('userData'), 'tls');
    }
  } catch (_) {}
  return path.join(os.homedir(), '.cybershield', 'tls');
}

function resolveSafeStorage(customSafeStorage) {
  if (customSafeStorage !== undefined) return customSafeStorage;
  try {
    const { safeStorage } = require('electron');
    return safeStorage || null;
  } catch (_) {
    return null;
  }
}

function isSafeStorageReady(ss) {
  return Boolean(
    ss &&
      typeof ss.isEncryptionAvailable === 'function' &&
      ss.isEncryptionAvailable() &&
      typeof ss.encryptString === 'function' &&
      typeof ss.decryptString === 'function'
  );
}

function atomicWriteFile(targetPath, data, mode = 0o600) {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `${path.basename(targetPath)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  fs.writeFileSync(tmpPath, data, { mode });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmpPath, mode);
    } catch (_) {}
  }
  fs.renameSync(tmpPath, targetPath);
}

function safeZeroAndUnlink(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size > 0) {
      fs.writeFileSync(filePath, Buffer.alloc(stat.size, 0));
    }
  } catch (_) {}
  try {
    fs.unlinkSync(filePath);
  } catch (_) {}
}

function encryptPrivateKeySafeStorage(ss, privateKeyPem) {
  const encryptedBuf = Buffer.from(ss.encryptString(privateKeyPem));
  return JSON.stringify({
    version: 1,
    encoding: 'safeStorage-base64',
    data: encryptedBuf.toString('base64'),
  });
}

function decryptPrivateKeySafeStorage(ss, rawFileContent) {
  const parsed = JSON.parse(String(rawFileContent || '{}'));
  if (!parsed || parsed.encoding !== 'safeStorage-base64' || typeof parsed.data !== 'string' || !parsed.data) {
    throw new Error('Malformed encrypted lan-key.enc envelope');
  }
  const buf = Buffer.from(parsed.data, 'base64');
  const keyPem = ss.decryptString(buf);
  if (typeof keyPem !== 'string' || !keyPem.includes('PRIVATE KEY')) {
    throw new Error('Decrypted lan-key.enc payload is not a valid PEM private key');
  }
  return keyPem;
}

function validateCertAndKey(certPem, keyPem) {
  const x509 = new crypto.X509Certificate(certPem);
  const expMs = Date.parse(x509.validTo);
  if (!Number.isFinite(expMs) || expMs <= Date.now() + 24 * 60 * 60 * 1000) {
    throw new Error('Certificate missing valid future expiry');
  }
  const pubFromKey = crypto.createPublicKey(keyPem).export({ type: 'spki', format: 'der' });
  const pubFromCert = x509.publicKey.export({ type: 'spki', format: 'der' });
  if (!pubFromKey.equals(pubFromCert)) {
    throw new Error('Private key does not match lan-cert.pem');
  }
  return x509;
}

function getOrCreateLanCertificate(customDir = null, options = {}) {
  const tlsDir = customDir ? path.resolve(customDir) : getDefaultTlsDir();
  if (!fs.existsSync(tlsDir)) {
    fs.mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
  }

  const ss = resolveSafeStorage(options && options.safeStorage);
  const ssAvailable = isSafeStorageReady(ss);

  const certPath = path.join(tlsDir, 'lan-cert.pem');
  const encKeyPath = path.join(tlsDir, 'lan-key.enc');
  const legacyKeyPath = path.join(tlsDir, 'lan-key.pem');

  if (!ssAvailable && fs.existsSync(encKeyPath)) {
    throw new Error(
      'Encrypted LAN TLS key (lan-key.enc) exists, but OS safeStorage keychain is unavailable; refusing to overwrite pinned TLS identity.'
    );
  }

  if (ssAvailable) {
    // Case A: Encrypted lan-key.enc + lan-cert.pem exist
    if (fs.existsSync(certPath) && fs.existsSync(encKeyPath)) {
      try {
        const certPem = fs.readFileSync(certPath, 'utf8');
        const keyPem = decryptPrivateKeySafeStorage(ss, fs.readFileSync(encKeyPath, 'utf8'));
        const x509 = validateCertAndKey(certPem, keyPem);
        if (fs.existsSync(legacyKeyPath)) {
          safeZeroAndUnlink(legacyKeyPath);
        }
        return {
          cert: certPem,
          key: keyPem,
          fingerprint256: x509.fingerprint256.toUpperCase(),
          certPath,
          keyPath: encKeyPath,
          encKeyPath,
          keyProtection: {
            storageMode: 'safeStorage',
            protectedAtRest: true,
            migratedFromPlaintext: false,
            detail: 'Encrypted with OS safeStorage keychain (lan-key.enc)',
          },
        };
      } catch (_) {
        // Fall through to check legacy or regenerate if corrupt/expired
      }
    }

    // Case B: First-run migration from legacy plaintext lan-key.pem -> lan-key.enc preserving cert & fingerprint
    if (fs.existsSync(certPath) && fs.existsSync(legacyKeyPath)) {
      try {
        const certPem = fs.readFileSync(certPath, 'utf8');
        const keyPem = fs.readFileSync(legacyKeyPath, 'utf8');
        const x509 = validateCertAndKey(certPem, keyPem);

        const encJson = encryptPrivateKeySafeStorage(ss, keyPem);
        atomicWriteFile(encKeyPath, encJson, 0o600);
        const verifyRoundTrip = decryptPrivateKeySafeStorage(ss, fs.readFileSync(encKeyPath, 'utf8'));
        if (verifyRoundTrip !== keyPem) {
          throw new Error('safeStorage round-trip check failed during lan-key.pem migration');
        }
        safeZeroAndUnlink(legacyKeyPath);

        return {
          cert: certPem,
          key: keyPem,
          fingerprint256: x509.fingerprint256.toUpperCase(),
          certPath,
          keyPath: encKeyPath,
          encKeyPath,
          keyProtection: {
            storageMode: 'safeStorage',
            protectedAtRest: true,
            migratedFromPlaintext: true,
            detail: 'Migrated legacy lan-key.pem into OS safeStorage keychain (lan-key.enc)',
          },
        };
      } catch (_) {
        // Regenerate cleanly if corrupt/expired
      }
    }

    // Case C: Fresh install under safeStorage -> generate cert + write encrypted lan-key.enc only
    const generated = generateSelfSignedCert();
    atomicWriteFile(certPath, generated.cert, 0o644);
    atomicWriteFile(encKeyPath, encryptPrivateKeySafeStorage(ss, generated.key), 0o600);
    if (fs.existsSync(legacyKeyPath)) {
      safeZeroAndUnlink(legacyKeyPath);
    }

    return {
      ...generated,
      certPath,
      keyPath: encKeyPath,
      encKeyPath,
      keyProtection: {
        storageMode: 'safeStorage',
        protectedAtRest: true,
        migratedFromPlaintext: false,
        detail: 'Encrypted with OS safeStorage keychain (lan-key.enc)',
      },
    };
  }

  // Case D: safeStorage unavailable -> explicit plaintext-fallback with 0600 permissions
  if (fs.existsSync(certPath) && fs.existsSync(legacyKeyPath)) {
    try {
      const certPem = fs.readFileSync(certPath, 'utf8');
      const keyPem = fs.readFileSync(legacyKeyPath, 'utf8');
      const x509 = validateCertAndKey(certPem, keyPem);
      return {
        cert: certPem,
        key: keyPem,
        fingerprint256: x509.fingerprint256.toUpperCase(),
        certPath,
        keyPath: legacyKeyPath,
        encKeyPath,
        keyProtection: {
          storageMode: 'plaintext-fallback',
          protectedAtRest: false,
          migratedFromPlaintext: false,
          detail: 'OS safeStorage unavailable — LAN TLS key stored with file permissions only (unprotected against same-user malware)',
        },
      };
    } catch (_) {
      // Regenerate if corrupt/expired
    }
  }

  const generated = generateSelfSignedCert();
  atomicWriteFile(certPath, generated.cert, 0o644);
  atomicWriteFile(legacyKeyPath, generated.key, 0o600);

  return {
    ...generated,
    certPath,
    keyPath: legacyKeyPath,
    encKeyPath,
    keyProtection: {
      storageMode: 'plaintext-fallback',
      protectedAtRest: false,
      migratedFromPlaintext: false,
      detail: 'OS safeStorage unavailable — LAN TLS key stored with file permissions only (unprotected against same-user malware)',
    },
  };
}

function normalizeFingerprint(fp) {
  if (typeof fp !== 'string') return '';
  return fp.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
}

function getCertSha256Fingerprint(peerCert) {
  if (!peerCert) return '';
  if (typeof peerCert.fingerprint256 === 'string' && peerCert.fingerprint256) {
    return normalizeFingerprint(peerCert.fingerprint256);
  }
  if (Buffer.isBuffer(peerCert.raw)) {
    return crypto.createHash('sha256').update(peerCert.raw).digest('hex').toUpperCase();
  }
  return '';
}

function verifyPinnedFingerprint(peerCert, expectedFingerprint) {
  const expected = normalizeFingerprint(expectedFingerprint);
  const actual = getCertSha256Fingerprint(peerCert);
  if (!expected || expected.length !== 64 || !actual || actual.length !== 64) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

module.exports = {
  generateSelfSignedCert,
  getOrCreateLanCertificate,
  normalizeFingerprint,
  getCertSha256Fingerprint,
  verifyPinnedFingerprint,
};
