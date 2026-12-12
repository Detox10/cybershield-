const { parentPort, workerData } = require('worker_threads');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ALLOWED_WORKLOADS = new Set([
  'SHA256_BATCH_VERIFY',
  'ENTROPY_INDICATOR_SCAN',
  'FILE_HASH_MANIFEST',
  'LOG_PATTERN_SCAN',
]);

const MAX_MANIFEST_FILES = 250;
const MAX_MANIFEST_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_LOG_LINES = 500;
const MAX_LOG_LINE_CHARS = 2048;

// Fixed ReDoS-safe compiled indicator patterns (user-supplied regexes are never accepted)
const LOG_SECURITY_RULES = Object.freeze([
  {
    id: 'AUTH_FAIL_SPIKE',
    severity: 'HIGH',
    pattern: /\b(failed password|authentication failure|invalid user|logon failure|event\s*id\s*:?\s*4625|unauthorized access)\b/i,
  },
  {
    id: 'ENCODED_POWERSHELL',
    severity: 'CRITICAL',
    pattern: /\b(powershell(?:\.exe)?\b[^\r\n]{0,160}\s-(?:enc|encodedcommand|e)\s+[A-Za-z0-9+/=]{12,}|-nop\s+-w\s+hidden)\b/i,
  },
  {
    id: 'SUSPICIOUS_SCRIPT_EXEC',
    severity: 'HIGH',
    pattern: /\b(certutil(?:\.exe)?\b[^\r\n]{0,100}-urlcache|bitsadmin(?:\.exe)?\b[^\r\n]{0,100}\/transfer|mshta(?:\.exe)?\s+https?:\/\/|invoke-expression|\biex\s*\()/i,
  },
  {
    id: 'SQLI_XSS_PROBE',
    severity: 'HIGH',
    pattern: /(?:\bunion\s+(?:all\s+)?select\b|\bor\s+1\s*=\s*1\b|<script\b|javascript:|onerror\s*=)/i,
  },
  {
    id: 'PRIV_ESC_KEYWORD',
    severity: 'CRITICAL',
    pattern: /\b(sudo\s+su\b|whoami\s+\/priv|secedit|mimikatz|lsass\.exe|procdump|net\s+user\s+\S+\s+\/add)\b/i,
  },
]);

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function sha256FileStreamSync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const chunkBuf = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(fd, chunkBuf, 0, chunkBuf.length, null);
      if (bytesRead > 0) {
        hash.update(bytesRead === chunkBuf.length ? chunkBuf : chunkBuf.subarray(0, bytesRead));
      }
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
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

function runFileHashManifest(items) {
  const first = items && items[0];
  const rawDir = first && typeof first.directoryPath === 'string' ? first.directoryPath.trim() : '';
  if (!rawDir) {
    throw new Error('FILE_HASH_MANIFEST requires an approved directoryPath');
  }

  const rootDir = path.resolve(rawDir);
  const rootStat = fs.lstatSync(rootDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error('FILE_HASH_MANIFEST target must be a real regular directory');
  }

  const results = [];
  const stack = [rootDir];
  let totalBytes = 0;
  let skippedCount = 0;
  let truncatedReason = null;

  while (stack.length > 0 && !truncatedReason) {
    const currentDir = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (_) {
      skippedCount += 1;
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        skippedCount += 1;
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) {
        skippedCount += 1;
        continue;
      }

      if (results.length >= MAX_MANIFEST_FILES) {
        truncatedReason = `Reached ${MAX_MANIFEST_FILES}-file cap`;
        break;
      }

      let st;
      try {
        st = fs.lstatSync(fullPath);
        if (st.isSymbolicLink() || !st.isFile()) {
          skippedCount += 1;
          continue;
        }
      } catch (_) {
        skippedCount += 1;
        continue;
      }

      if (totalBytes + st.size > MAX_MANIFEST_TOTAL_BYTES) {
        truncatedReason = 'Reached 500 MB cumulative size cap';
        break;
      }

      try {
        const digest = sha256FileStreamSync(fullPath);
        totalBytes += st.size;
        results.push({
          relativePath: path.relative(rootDir, fullPath).replace(/\\/g, '/'),
          sizeBytes: st.size,
          sha256: digest,
          modifiedAt: st.mtime ? st.mtime.toISOString() : null,
        });
      } catch (_) {
        skippedCount += 1;
      }
    }
  }

  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const batchDigest = sha256Hex(Buffer.from(JSON.stringify(results), 'utf8'));

  return {
    workloadType: 'FILE_HASH_MANIFEST',
    directoryPath: rootDir,
    processedCount: results.length,
    totalBytes,
    skippedCount,
    truncatedReason,
    batchDigest,
    items: results,
  };
}

function runLogPatternScan(items) {
  const bounded = Array.isArray(items) ? items.slice(0, MAX_LOG_LINES) : [];
  let flaggedCount = 0;
  let matchCount = 0;
  const results = [];

  for (let i = 0; i < bounded.length; i += 1) {
    const entry = bounded[i];
    const lineText = String(entry && entry.data !== undefined ? entry.data : entry ?? '').slice(0, MAX_LOG_LINE_CHARS);
    const lineNumber = entry && Number.isInteger(entry.lineNumber) ? entry.lineNumber : i + 1;
    const matchedRules = [];
    let highestSeverity = 'NONE';

    for (const rule of LOG_SECURITY_RULES) {
      if (rule.pattern.test(lineText)) {
        matchedRules.push({ ruleId: rule.id, severity: rule.severity });
        if (rule.severity === 'CRITICAL') highestSeverity = 'CRITICAL';
        else if (highestSeverity !== 'CRITICAL') highestSeverity = rule.severity;
      }
    }

    if (matchedRules.length > 0) {
      flaggedCount += 1;
      matchCount += matchedRules.length;
      results.push({
        id: entry && entry.id ? String(entry.id).slice(0, 64) : `line-${lineNumber}`,
        lineNumber,
        linePreview: lineText.slice(0, 180),
        severity: highestSeverity,
        matchedRules,
      });
    }
  }

  const batchDigest = sha256Hex(Buffer.from(JSON.stringify(results), 'utf8'));
  return {
    workloadType: 'LOG_PATTERN_SCAN',
    processedCount: bounded.length,
    flaggedCount,
    matchCount,
    batchDigest,
    items: results,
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
  if (workloadType === 'ENTROPY_INDICATOR_SCAN') {
    return runEntropyScan(items);
  }
  if (workloadType === 'FILE_HASH_MANIFEST') {
    return runFileHashManifest(items);
  }
  return runLogPatternScan(items);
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
  LOG_SECURITY_RULES,
  ALLOWED_WORKLOADS
};
