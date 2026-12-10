const { parentPort, workerData } = require('worker_threads');
const crypto = require('crypto');

const ALLOWED_WORKLOADS = new Set(['SHA256_BATCH_VERIFY', 'ENTROPY_INDICATOR_SCAN']);

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function decodePayloadBuffer(data, encoding) {
  const raw = typeof data === 'string' ? data : String(data ?? '');
  if (encoding === 'hex') {
    const clean = raw.replace(/\s+/g, '');
    if (/^[0-9a-fA-F]*$/.test(clean) && clean.length % 2 === 0) {
      return Buffer.from(clean, 'hex');
    }
  }
  if (encoding === 'base64') {
    return Buffer.from(raw, 'base64');
  }
  return Buffer.from(raw, 'utf8');
}

function computeShannonEntropy(buf) {
  if (!buf || buf.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < buf.length; i += 1) {
    counts[buf[i]] += 1;
  }
  const len = buf.length;
  let entropy = 0;
  for (let b = 0; b < 256; b += 1) {
    if (counts[b] === 0) continue;
    const p = counts[b] / len;
    entropy -= p * Math.log2(p);
  }
  return Math.round(entropy * 1000) / 1000;
}

function runSha256Batch(items) {
  let matchedCount = 0;
  let mismatchedCount = 0;
  const results = items.map((item, idx) => {
    const id = item && item.id ? String(item.id).slice(0, 64) : `item-${idx + 1}`;
    const text = item && item.data !== undefined ? String(item.data) : '';
    const computedHash = sha256Hex(Buffer.from(text, 'utf8'));
    const expected = item && typeof item.expectedHash === 'string' && item.expectedHash.trim()
      ? item.expectedHash.trim().toLowerCase()
      : null;
    const matched = expected ? computedHash === expected : null;
    if (matched === true) matchedCount += 1;
    if (matched === false) mismatchedCount += 1;
    return {
      id,
      byteLength: Buffer.byteLength(text, 'utf8'),
      sha256: computedHash,
      expectedHash: expected,
      matched
    };
  });

  const batchDigest = sha256Hex(Buffer.from(JSON.stringify(results), 'utf8'));
  return {
    workloadType: 'SHA256_BATCH_VERIFY',
    processedCount: results.length,
    matchedCount,
    mismatchedCount,
    batchDigest,
    items: results
  };
}

function runEntropyScan(items) {
  let flaggedCount = 0;
  const results = items.map((item, idx) => {
    const id = item && item.id ? String(item.id).slice(0, 64) : `item-${idx + 1}`;
    const buf = decodePayloadBuffer(item ? item.data : '', item ? item.encoding : 'utf8');
    const entropy = computeShannonEntropy(buf);
    const highEntropy = entropy >= 7.2;
    if (highEntropy) flaggedCount += 1;
    return {
      id,
      byteLength: buf.length,
      entropy,
      highEntropy,
      sha256: sha256Hex(buf)
    };
  });

  const batchDigest = sha256Hex(Buffer.from(JSON.stringify(results), 'utf8'));
  return {
    workloadType: 'ENTROPY_INDICATOR_SCAN',
    processedCount: results.length,
    flaggedCount,
    batchDigest,
    items: results
  };
}

function executeWorkload(data) {
  const workloadType = data && data.workloadType;
  if (!ALLOWED_WORKLOADS.has(workloadType)) {
    throw new Error(`Unsupported or disallowed compute workload: ${String(workloadType)}`);
  }

  const items = Array.isArray(data.items) ? data.items : [];
  if (workloadType === 'SHA256_BATCH_VERIFY') {
    return runSha256Batch(items);
  }
  return runEntropyScan(items);
}

if (parentPort) {
  try {
    const result = executeWorkload(workerData);
    parentPort.postMessage({ ok: true, result });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

module.exports = {
  executeWorkload,
  computeShannonEntropy,
  ALLOWED_WORKLOADS
};
