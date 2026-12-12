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

function getOrCreateLanCertificate(customDir = null) {
  const tlsDir = customDir ? path.resolve(customDir) : getDefaultTlsDir();
  if (!fs.existsSync(tlsDir)) {
    fs.mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
  }

  const certPath = path.join(tlsDir, 'lan-cert.pem');
  const keyPath = path.join(tlsDir, 'lan-key.pem');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    try {
      const certPem = fs.readFileSync(certPath, 'utf8');
      const keyPem = fs.readFileSync(keyPath, 'utf8');
      const x509 = new crypto.X509Certificate(certPem);
      const expMs = Date.parse(x509.validTo);
      if (Number.isFinite(expMs) && expMs > Date.now() + 24 * 60 * 60 * 1000) {
        return {
          cert: certPem,
          key: keyPem,
          fingerprint256: x509.fingerprint256.toUpperCase(),
          certPath,
          keyPath,
        };
      }
    } catch (_) {
      // Regenerate if corrupt
    }
  }

  const generated = generateSelfSignedCert();
  fs.writeFileSync(certPath, generated.cert, { encoding: 'utf8', mode: 0o644 });
  fs.writeFileSync(keyPath, generated.key, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch (_) {}
  }

  return {
    ...generated,
    certPath,
    keyPath,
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
