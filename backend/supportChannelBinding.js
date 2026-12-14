const crypto = require('crypto');

const DTLS_FP_LINE_RE = /^a=fingerprint:sha-256\s+([0-9a-fA-F:]+)\s*$/i;

function sanitizePeerName(raw) {
  if (typeof raw !== 'string') return 'Remote Peer';
  const clean = raw.replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim().slice(0, 64);
  return clean || 'Remote Peer';
}

function normalizeColonFingerprint(rawHex) {
  const clean = String(rawHex || '').replace(/[:\s-]+/g, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(clean)) return null;
  const pairs = [];
  for (let i = 0; i < 64; i += 2) {
    pairs.push(clean.slice(i, i + 2));
  }
  return pairs.join(':');
}

function createEphemeralIdentity() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyDerB64Url = spkiDer.toString('base64url');
  const publicKeyFp = crypto.createHash('sha256').update(spkiDer).digest('hex').slice(0, 16);
  const nonce = crypto.randomBytes(16).toString('base64url');
  return {
    privateKey,
    publicKey,
    publicKeyDerB64Url,
    publicKeyFp,
    nonce,
  };
}

function extractSdpDtlsFingerprints(sdp) {
  if (typeof sdp !== 'string' || !sdp.trim()) {
    throw new Error('MISSING_DTLS_FINGERPRINT: Empty or invalid SDP');
  }
  const lines = sdp.split(/\r?\n/);
  const found = new Set();
  for (const line of lines) {
    const m = line.trim().match(DTLS_FP_LINE_RE);
    if (!m) continue;
    const normalized = normalizeColonFingerprint(m[1]);
    if (normalized) {
      found.add(normalized);
    }
  }
  if (found.size === 0) {
    throw new Error('MISSING_DTLS_FINGERPRINT: SDP lacks valid a=fingerprint:sha-256 line');
  }
  return Array.from(found).sort();
}

function buildChannelBindingTranscript({
  localSdp,
  remoteSdp,
  hostPub,
  helperPub,
  hostNonce,
  helperNonce,
}) {
  if (!hostPub || !helperPub || !hostNonce || !helperNonce) {
    throw new Error('MISSING_TRANSCRIPT_FIELD: hostPub, helperPub, hostNonce, and helperNonce are required');
  }
  const localFps = extractSdpDtlsFingerprints(localSdp);
  const remoteFps = extractSdpDtlsFingerprints(remoteSdp);
  const allDtls = Array.from(new Set([...localFps, ...remoteFps])).sort();

  const canonicalText = [
    'cybershield-support-binding-v1',
    `dtls:${allDtls.join(',')}`,
    `hostPub:${hostPub}`,
    `helperPub:${helperPub}`,
    `hostNonce:${hostNonce}`,
    `helperNonce:${helperNonce}`,
  ].join('\n');

  const transcriptBytes = Buffer.from(canonicalText, 'utf8');
  const transcriptHashHex = crypto.createHash('sha256').update(transcriptBytes).digest('hex');

  return {
    transcriptBytes,
    transcriptHashHex,
    dtlsFingerprints: allDtls,
  };
}

function deriveSixDigitSas(transcriptBytes) {
  const buf = Buffer.isBuffer(transcriptBytes)
    ? transcriptBytes
    : Buffer.from(String(transcriptBytes || ''), 'utf8');
  const digest = crypto.createHash('sha256').update(buf).digest();
  // First 20 bits of SHA-256(transcript)
  const bits20 = ((digest[0] << 12) | (digest[1] << 4) | (digest[2] >> 4)) >>> 0;
  const codeNum = bits20 % 1000000;
  const raw = String(codeNum).padStart(6, '0');
  return {
    raw,
    formatted: `${raw.slice(0, 3)} ${raw.slice(3)}`,
  };
}

function createHelloMessage({ role, name, identity }) {
  if (role !== 'host' && role !== 'helper') {
    throw new Error(`Invalid HELLO role: ${role}`);
  }
  if (!identity || !identity.publicKeyDerB64Url || !identity.nonce) {
    throw new Error('Ephemeral identity required for HELLO');
  }
  return {
    type: 'HELLO',
    v: 1,
    role,
    name: sanitizePeerName(name),
    pub: identity.publicKeyDerB64Url,
    nonce: identity.nonce,
  };
}

function createHelloAuthMessage({ transcriptBytes, identity, secretK }) {
  if (!identity || !identity.privateKey) {
    throw new Error('Ephemeral privateKey required for HELLO_AUTH');
  }
  const sig = crypto.sign(null, transcriptBytes, identity.privateKey).toString('base64url');
  let mac;
  if (secretK !== undefined && secretK !== null && secretK !== '') {
    const kBytes = Buffer.from(String(secretK), 'base64url');
    if (kBytes.length !== 16) {
      throw new Error('Invalid invite secret k length (expected 16 bytes)');
    }
    mac = crypto.createHmac('sha256', kBytes).update(transcriptBytes).digest('base64url');
  }
  return {
    type: 'HELLO_AUTH',
    v: 1,
    sig,
    ...(mac ? { mac } : {}),
  };
}

function verifyPeerHelloAuth({ transcriptBytes, remotePub, authMsg, secretK }) {
  if (!authMsg || authMsg.type !== 'HELLO_AUTH' || authMsg.v !== 1 || typeof authMsg.sig !== 'string') {
    return {
      ok: false,
      code: 'MALFORMED_HELLO_AUTH',
      error: 'Malformed HELLO_AUTH verification message',
      abortRequired: true,
    };
  }

  let pubKeyObj;
  try {
    pubKeyObj = crypto.createPublicKey({
      key: Buffer.from(String(remotePub || ''), 'base64url'),
      format: 'der',
      type: 'spki',
    });
    if (pubKeyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error('Expected Ed25519 public key');
    }
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_ED25519_PUBLIC_KEY',
      error: `Invalid peer Ed25519 public key: ${err.message}`,
      abortRequired: true,
    };
  }

  let sigOk = false;
  try {
    const sigBuf = Buffer.from(authMsg.sig, 'base64url');
    sigOk = crypto.verify(null, transcriptBytes, pubKeyObj, sigBuf);
  } catch (_) {
    sigOk = false;
  }

  if (!sigOk) {
    return {
      ok: false,
      code: 'INVALID_ED25519_SIGNATURE',
      error: 'Peer Ed25519 signature over channel-binding transcript failed verification',
      abortRequired: true,
    };
  }

  const sas = deriveSixDigitSas(transcriptBytes);

  if (secretK !== undefined && secretK !== null && secretK !== '') {
    let kBytes;
    try {
      kBytes = Buffer.from(String(secretK), 'base64url');
      if (kBytes.length !== 16) {
        throw new Error('Invalid k byte length');
      }
    } catch (_) {
      return {
        ok: false,
        code: 'INVALID_INVITE_SECRET',
        error: 'Invalid invite secret k',
        abortRequired: true,
      };
    }

    if (typeof authMsg.mac !== 'string' || !authMsg.mac) {
      return {
        ok: false,
        code: 'CHANNEL_BINDING_HMAC_MISMATCH',
        error: 'Peer omitted required HMAC channel-binding proof',
        abortRequired: true,
      };
    }

    const expectedMac = crypto.createHmac('sha256', kBytes).update(transcriptBytes).digest();
    const actualMac = Buffer.from(authMsg.mac, 'base64url');
    if (actualMac.length !== expectedMac.length || !crypto.timingSafeEqual(actualMac, expectedMac)) {
      return {
        ok: false,
        code: 'CHANNEL_BINDING_HMAC_MISMATCH',
        error: 'Channel binding HMAC mismatch — DTLS fingerprint or peer identity may have been tampered',
        abortRequired: true,
      };
    }

    return {
      ok: true,
      mode: 'link',
      autoVerified: true,
      requiresSasConfirmation: false,
      sas,
      peerPub: remotePub,
    };
  }

  return {
    ok: true,
    mode: 'dictation',
    autoVerified: false,
    requiresSasConfirmation: true,
    sas,
    peerPub: remotePub,
  };
}

function verifyDtlsFingerprintContinuity({ expectedFingerprints, nextSdp }) {
  const expectedSet = new Set(
    (Array.isArray(expectedFingerprints) ? expectedFingerprints : [])
      .map((fp) => normalizeColonFingerprint(fp))
      .filter(Boolean)
  );
  if (expectedSet.size === 0) {
    return {
      ok: false,
      code: 'DTLS_FINGERPRINT_CHANGED',
      error: 'Missing baseline peer DTLS fingerprint for session continuity check.',
    };
  }

  let actualFingerprints;
  try {
    actualFingerprints = extractSdpDtlsFingerprints(nextSdp);
  } catch (_) {
    return {
      ok: false,
      code: 'DTLS_FINGERPRINT_CHANGED',
      error: 'Peer DTLS certificate changed unexpectedly during reconnection.',
    };
  }

  if (actualFingerprints.length === 0) {
    return {
      ok: false,
      code: 'DTLS_FINGERPRINT_CHANGED',
      error: 'Peer DTLS certificate changed unexpectedly during reconnection.',
    };
  }

  for (const fp of actualFingerprints) {
    if (!expectedSet.has(fp)) {
      return {
        ok: false,
        code: 'DTLS_FINGERPRINT_CHANGED',
        error: 'Peer DTLS certificate changed unexpectedly during reconnection.',
      };
    }
  }

  return { ok: true, fingerprints: actualFingerprints };
}

function buildAuditWitnessTranscript({
  sessionId,
  role,
  headSeq,
  headHash,
  eventCount,
  timestamp,
  pub,
}) {
  if (!sessionId || (role !== 'host' && role !== 'helper') || !headHash || !timestamp || !pub) {
    throw new Error('MISSING_WITNESS_FIELD: sessionId, role, headHash, timestamp, and pub are required');
  }
  const canonicalText = [
    'cybershield-audit-witness-v1',
    String(sessionId),
    String(role),
    String(Number(headSeq)),
    String(headHash),
    String(Number(eventCount)),
    String(timestamp),
    String(pub),
  ].join('\n');
  return Buffer.from(canonicalText, 'utf8');
}

function createAuditWitnessMessage({
  sessionId,
  role,
  headSeq,
  headHash,
  eventCount,
  timestamp,
  identity,
}) {
  if (!identity || !identity.privateKey || !identity.publicKeyDerB64Url) {
    throw new Error('Ephemeral identity privateKey and publicKeyDerB64Url required for AUDIT_WITNESS');
  }
  if (role !== 'host' && role !== 'helper') {
    throw new Error(`Invalid AUDIT_WITNESS role: ${role}`);
  }
  const cleanSeq = Math.max(0, Math.floor(Number(headSeq) || 0));
  const cleanCount = Math.max(0, Math.floor(Number(eventCount) || 0));
  const cleanTs = String(timestamp || new Date().toISOString());
  const cleanHash = String(headHash || 'GENESIS');
  const pub = String(identity.publicKeyDerB64Url);

  const transcript = buildAuditWitnessTranscript({
    sessionId: String(sessionId),
    role,
    headSeq: cleanSeq,
    headHash: cleanHash,
    eventCount: cleanCount,
    timestamp: cleanTs,
    pub,
  });
  const sig = crypto.sign(null, transcript, identity.privateKey).toString('base64url');
  return {
    type: 'AUDIT_WITNESS',
    v: 1,
    sessionId: String(sessionId),
    role,
    headSeq: cleanSeq,
    headHash: cleanHash,
    eventCount: cleanCount,
    timestamp: cleanTs,
    pub,
    sig,
  };
}

function verifyAuditWitnessMessage({ receipt, expectedPeerPub }) {
  if (
    !receipt ||
    receipt.type !== 'AUDIT_WITNESS' ||
    receipt.v !== 1 ||
    typeof receipt.sessionId !== 'string' ||
    !receipt.sessionId ||
    (receipt.role !== 'host' && receipt.role !== 'helper') ||
    !Number.isInteger(receipt.headSeq) ||
    receipt.headSeq < 0 ||
    !Number.isInteger(receipt.eventCount) ||
    receipt.eventCount < 0 ||
    typeof receipt.headHash !== 'string' ||
    !/^([a-f0-9]{64}|GENESIS)$/i.test(receipt.headHash) ||
    typeof receipt.timestamp !== 'string' ||
    !receipt.timestamp ||
    typeof receipt.pub !== 'string' ||
    !receipt.pub ||
    typeof receipt.sig !== 'string' ||
    !receipt.sig
  ) {
    return {
      ok: false,
      code: 'MALFORMED_AUDIT_WITNESS',
      error: 'Malformed AUDIT_WITNESS payload',
    };
  }

  if (!expectedPeerPub || receipt.pub !== expectedPeerPub) {
    return {
      ok: false,
      code: 'WITNESS_PEER_PUB_MISMATCH',
      error: 'Witness public key does not match the session channel-bound peer public key',
    };
  }

  let pubKeyObj;
  let peerPubFp;
  try {
    const der = Buffer.from(expectedPeerPub, 'base64url');
    pubKeyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (pubKeyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error('Expected Ed25519 key');
    }
    peerPubFp = crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_ED25519_PUBLIC_KEY',
      error: `Invalid peer Ed25519 public key: ${err.message}`,
    };
  }

  let sigOk = false;
  try {
    const transcript = buildAuditWitnessTranscript({
      sessionId: receipt.sessionId,
      role: receipt.role,
      headSeq: receipt.headSeq,
      headHash: receipt.headHash,
      eventCount: receipt.eventCount,
      timestamp: receipt.timestamp,
      pub: receipt.pub,
    });
    sigOk = crypto.verify(null, transcript, pubKeyObj, Buffer.from(receipt.sig, 'base64url'));
  } catch (_) {
    sigOk = false;
  }

  if (!sigOk) {
    return {
      ok: false,
      code: 'INVALID_WITNESS_SIGNATURE',
      error: 'Ed25519 signature verification failed for peer audit witness receipt',
    };
  }

  return {
    ok: true,
    sessionId: receipt.sessionId,
    role: receipt.role,
    headSeq: receipt.headSeq,
    headHash: receipt.headHash,
    eventCount: receipt.eventCount,
    timestamp: receipt.timestamp,
    peerPubFp,
    verified: true,
  };
}

module.exports = {
  sanitizePeerName,
  normalizeColonFingerprint,
  createEphemeralIdentity,
  extractSdpDtlsFingerprints,
  verifyDtlsFingerprintContinuity,
  buildChannelBindingTranscript,
  deriveSixDigitSas,
  createHelloMessage,
  createHelloAuthMessage,
  verifyPeerHelloAuth,
  buildAuditWitnessTranscript,
  createAuditWitnessMessage,
  verifyAuditWitnessMessage,
};
