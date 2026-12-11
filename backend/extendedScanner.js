const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const YARA_RULES = [
  {
    id: 'CS_RULE_EICAR_TEST',
    name: 'EICAR Anti-Virus Test Signature',
    severity: 'HIGH',
    description: 'Standard benign EICAR antivirus verification string detected.',
    patterns: [/X5O!P%@AP\[4\\PZX54\(P\^\)7CC\)7\}\$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!\$H\+H\*/],
  },
  {
    id: 'CS_RULE_POWERSHELL_ENCODED',
    name: 'Encoded PowerShell Execution',
    severity: 'HIGH',
    description: 'Contains encoded command flags or hidden window PowerShell execution markers.',
    patterns: [/powershell(\.exe)?\s+.*-(enc|encodedcommand)\b/i, /-windowstyle\s+hidden/i],
  },
  {
    id: 'CS_RULE_PROCESS_INJECTION_API',
    name: 'Memory Injection Win32 Imports',
    severity: 'MEDIUM',
    description: 'References process memory allocation/injection Win32 APIs.',
    patterns: [/VirtualAllocEx/, /WriteProcessMemory/, /CreateRemoteThread/, /NtUnmapViewOfSection/],
  },
  {
    id: 'CS_RULE_AMSI_TAMPER',
    name: 'AMSI / ETW Tampering Indicator',
    severity: 'HIGH',
    description: 'References Windows Defender AMSI buffer or initialization symbols.',
    patterns: [/AmsiScanBuffer/, /amsiInitFailed/, /EtwEventWrite/],
  },
  {
    id: 'CS_RULE_RUNKEY_PERSIST',
    name: 'Registry Run-Key Persistence',
    severity: 'MEDIUM',
    description: 'References Windows Run/RunOnce autostart registry paths.',
    patterns: [/Software\\Microsoft\\Windows\\CurrentVersion\\Run(Once)?/i],
  },
  {
    id: 'CS_RULE_UPX_PACKER',
    name: 'UPX Binary Packer Header',
    severity: 'LOW',
    description: 'Executable contains UPX packer section signatures.',
    patterns: [/UPX0/, /UPX1/, /UPX!/],
  },
];

function computeByteEntropy(buffer) {
  if (!buffer || buffer.length === 0) return 0;
  const freq = new Uint32Array(256);
  for (let i = 0; i < buffer.length; i += 1) {
    freq[buffer[i]] += 1;
  }
  const len = buffer.length;
  let entropy = 0;
  for (let i = 0; i < 256; i += 1) {
    if (freq[i] === 0) continue;
    const p = freq[i] / len;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

function detectMagicType(buffer) {
  if (!buffer || buffer.length < 4) return 'Unknown/Small';
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return 'Windows PE (MZ)';
  if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) return 'ELF Binary';
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) return 'PDF Document';
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) return 'ZIP / OOXML Archive';
  if (buffer[0] === 0x23 && buffer[1] === 0x21) return 'Shell Script (#!)';
  return 'Generic Data';
}

function extractSuspiciousStrings(text, maxItems = 25) {
  const hits = new Set();
  const urlMatches = text.match(/https?:\/\/[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]{6,120}/g) || [];
  for (const u of urlMatches.slice(0, 10)) hits.add(`URL: ${u}`);

  const ipMatches = text.match(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g) || [];
  for (const ip of ipMatches.slice(0, 8)) {
    if (!ip.startsWith('0.') && !ip.startsWith('127.0.0.')) {
      hits.add(`IPv4: ${ip}`);
    }
  }

  const indicators = [
    /Invoke-Expression/gi,
    /DownloadString\s*\(/gi,
    /FromBase64String/gi,
    /cmd\.exe\s+\/c/gi,
    /schtasks\s+\/create/gi,
    /reg\s+add/gi,
  ];
  for (const re of indicators) {
    const m = text.match(re);
    if (m && m.length > 0) hits.add(`Indicator: ${m[0]}`);
  }
  return Array.from(hits).slice(0, maxItems);
}

function inspectBufferContent(buffer, fileName = 'unknown') {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4 * 1024 * 1024));
  const asciiText = sample.toString('latin1');
  const yaraMatches = [];

  for (const rule of YARA_RULES) {
    if (rule.patterns.some((re) => re.test(asciiText))) {
      yaraMatches.push({
        id: rule.id,
        name: rule.name,
        severity: rule.severity,
        description: rule.description,
      });
    }
  }

  const entropy = computeByteEntropy(sample);
  const suspiciousStrings = extractSuspiciousStrings(asciiText);
  const magicType = detectMagicType(sample);

  return {
    fileName,
    magicType,
    entropy,
    highEntropy: entropy >= 7.2,
    yaraMatches,
    suspiciousStrings,
  };
}

function analyzeFileContent(filePath) {
  const resolved = path.resolve(filePath);
  const stat = fs.statSync(resolved);
  const maxInspectBytes = 25 * 1024 * 1024;
  const readLen = Math.min(stat.size, maxInspectBytes);
  const fd = fs.openSync(resolved, 'r');
  try {
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, 0);
    return inspectBufferContent(buf, path.basename(resolved));
  } finally {
    fs.closeSync(fd);
  }
}

function checkAllowlistMatch(filePath, sha256, allowlistEntries = []) {
  if (!Array.isArray(allowlistEntries) || allowlistEntries.length === 0) return null;
  const resolved = filePath ? path.resolve(String(filePath)).toLowerCase() : '';
  const cleanHash = sha256 ? String(sha256).trim().toLowerCase() : '';
  for (const entry of allowlistEntries) {
    if (!entry || entry.active === false) continue;
    const kind = String(entry.kind || '').toUpperCase();
    const val = String(entry.value || '').trim().toLowerCase();
    if (!val) continue;
    if (kind === 'HASH' && cleanHash && cleanHash === val) {
      return entry;
    }
    if (kind === 'PATH' && resolved && (resolved === val || resolved.startsWith(val + path.sep))) {
      return entry;
    }
  }
  return null;
}

function scanDirectory(dirPath, { maxFiles = 100, validatePathFn = null, allowlistEntries = [] } = {}) {
  const resolvedRoot = path.resolve(dirPath);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return { ok: false, error: 'Target must be an existing directory' };
  }

  const queue = [resolvedRoot];
  const results = [];
  let skippedCount = 0;

  while (queue.length > 0 && results.length < maxFiles) {
    const currentDir = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (_) {
      skippedCount += 1;
      continue;
    }

    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.isSymbolicLink()) {
        skippedCount += 1;
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') {
          skippedCount += 1;
          continue;
        }
        queue.push(fullPath);
      } else if (entry.isFile()) {
        if (validatePathFn) {
          const check = validatePathFn(fullPath, { maxBytes: 25 * 1024 * 1024 });
          if (!check.ok) {
            skippedCount += 1;
            continue;
          }
        }
        try {
          const stat = fs.statSync(fullPath);
          if (stat.size > 25 * 1024 * 1024) {
            skippedCount += 1;
            continue;
          }
          const buf = fs.readFileSync(fullPath);
          const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
          const contentAnalysis = inspectBufferContent(buf, entry.name);
          const allowMatch = checkAllowlistMatch(fullPath, sha256, allowlistEntries);
          const suspicious =
            !allowMatch && (contentAnalysis.yaraMatches.length > 0 || contentAnalysis.entropy >= 7.4);

          results.push({
            name: entry.name,
            path: fullPath,
            size: stat.size,
            sha256,
            entropy: contentAnalysis.entropy,
            magicType: contentAnalysis.magicType,
            yaraMatches: contentAnalysis.yaraMatches,
            allowlisted: Boolean(allowMatch),
            allowlistReason: allowMatch ? allowMatch.reason || 'Allowlisted' : null,
            suspicious,
          });
        } catch (_) {
          skippedCount += 1;
        }
      }
    }
  }

  return {
    ok: true,
    rootPath: resolvedRoot,
    scannedCount: results.length,
    skippedCount,
    allowlistedCount: results.filter((r) => r.allowlisted).length,
    flaggedCount: results.filter((r) => r.suspicious).length,
    results,
  };
}

class QuarantineVault {
  constructor(customBaseDir = null) {
    this.customBaseDir = customBaseDir;
  }

  getVaultRoot() {
    if (this.customBaseDir) return path.join(this.customBaseDir, 'quarantine');
    try {
      const { app } = require('electron');
      if (app && typeof app.getPath === 'function') {
        return path.join(app.getPath('userData'), 'quarantine');
      }
    } catch (_) {}
    return path.join(os.homedir(), '.cybershield', 'quarantine');
  }

  _ensureVault() {
    const root = this.getVaultRoot();
    const filesDir = path.join(root, 'vault');
    if (!fs.existsSync(filesDir)) fs.mkdirSync(filesDir, { recursive: true });
    return { root, filesDir, manifestPath: path.join(root, 'manifest.json') };
  }

  _readManifest() {
    const { manifestPath } = this._ensureVault();
    if (!fs.existsSync(manifestPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  _writeManifest(items) {
    const { manifestPath } = this._ensureVault();
    fs.writeFileSync(manifestPath, JSON.stringify(items, null, 2));
  }

  _isCriticalSystemPath(resolvedPath) {
    const lower = resolvedPath.toLowerCase();
    const blockedPrefixes = ['c:\\windows', 'c:\\program files', 'c:\\program files (x86)'];
    if (blockedPrefixes.some((p) => lower === p || lower.startsWith(p + '\\'))) return true;
    const vaultRoot = path.resolve(this.getVaultRoot()).toLowerCase();
    if (lower.startsWith(vaultRoot)) return true;
    return false;
  }

  quarantineFile(filePath, reason = 'User manual quarantine') {
    const resolved = path.resolve(String(filePath || ''));
    if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return { ok: false, error: 'Source file does not exist or is not a regular file' };
    }
    if (this._isCriticalSystemPath(resolved)) {
      return { ok: false, error: 'Refusing to quarantine protected OS or internal vault path' };
    }

    const stat = fs.statSync(resolved);
    if (stat.size > 50 * 1024 * 1024) {
      return { ok: false, error: 'File exceeds 50 MB quarantine vault limit' };
    }

    const { filesDir } = this._ensureVault();
    const rawBuf = fs.readFileSync(resolved);
    const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');

    // XOR neutralize bytes with deterministic vault byte so neutralized binary cannot execute accidentally
    const neutralized = Buffer.allocUnsafe(rawBuf.length);
    for (let i = 0; i < rawBuf.length; i += 1) {
      neutralized[i] = rawBuf[i] ^ 0xa5;
    }

    const id = `quar-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const vaultFileName = `${id}.csq`;
    const vaultFilePath = path.join(filesDir, vaultFileName);
    fs.writeFileSync(vaultFilePath, neutralized, { mode: 0o600 });
    fs.unlinkSync(resolved);

    const record = {
      id,
      fileName: path.basename(resolved),
      originalPath: resolved,
      vaultFileName,
      sha256,
      sizeBytes: stat.size,
      reason: String(reason || 'Manual Quarantine'),
      quarantinedAt: new Date().toISOString(),
    };

    const items = this._readManifest();
    items.unshift(record);
    this._writeManifest(items);
    return { ok: true, record };
  }

  listQuarantined() {
    return this._readManifest();
  }

  restoreFile(id) {
    const items = this._readManifest();
    const idx = items.findIndex((i) => i.id === id);
    if (idx === -1) return { ok: false, error: 'Quarantine entry not found' };

    const record = items[idx];
    const { filesDir } = this._ensureVault();
    const vaultFilePath = path.join(filesDir, record.vaultFileName);
    if (!fs.existsSync(vaultFilePath)) {
      return { ok: false, error: 'Quarantined payload missing on disk' };
    }
    if (fs.existsSync(record.originalPath)) {
      return { ok: false, error: 'A file already exists at original path; restore aborted to avoid overwrite' };
    }

    const encoded = fs.readFileSync(vaultFilePath);
    const restored = Buffer.allocUnsafe(encoded.length);
    for (let i = 0; i < encoded.length; i += 1) {
      restored[i] = encoded[i] ^ 0xa5;
    }

    const checkHash = crypto.createHash('sha256').update(restored).digest('hex');
    if (checkHash !== record.sha256) {
      return { ok: false, error: 'SHA-256 integrity mismatch during restore' };
    }

    const targetDir = path.dirname(record.originalPath);
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(record.originalPath, restored);
    fs.unlinkSync(vaultFilePath);

    items.splice(idx, 1);
    this._writeManifest(items);
    return { ok: true, restoredPath: record.originalPath };
  }

  deleteQuarantined(id) {
    const items = this._readManifest();
    const idx = items.findIndex((i) => i.id === id);
    if (idx === -1) return { ok: false, error: 'Quarantine entry not found' };
    const record = items[idx];
    const { filesDir } = this._ensureVault();
    const vaultFilePath = path.join(filesDir, record.vaultFileName);
    if (fs.existsSync(vaultFilePath)) fs.unlinkSync(vaultFilePath);
    items.splice(idx, 1);
    this._writeManifest(items);
    return { ok: true, deletedId: id };
  }
}

async function lookupVirusTotalHash(sha256, apiKey) {
  const cleanHash = String(sha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
    return { ok: false, error: 'Valid SHA-256 digest is required' };
  }
  const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!cleanKey) {
    return {
      ok: false,
      configured: false,
      error: 'VirusTotal API key not configured. Add your key in Settings -> Security Keys.',
    };
  }

  return await new Promise((resolve) => {
    const req = https.request(
      {
        hostname: 'www.virustotal.com',
        path: `/api/v3/files/${cleanHash}`,
        method: 'GET',
        headers: {
          'x-apikey': cleanKey,
          Accept: 'application/json',
        },
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          if (body.length < 128 * 1024) body += chunk.toString('utf8');
        });
        res.on('end', () => {
          if (res.statusCode === 404) {
            resolve({
              ok: true,
              found: false,
              sha256: cleanHash,
              message: 'Hash not present in VirusTotal database',
            });
            return;
          }
          if (res.statusCode === 401 || res.statusCode === 403) {
            resolve({ ok: false, error: 'VirusTotal rejected API key (HTTP ' + res.statusCode + ')' });
            return;
          }
          if (res.statusCode !== 200) {
            resolve({ ok: false, error: `VirusTotal returned HTTP ${res.statusCode}` });
            return;
          }
          try {
            const parsed = JSON.parse(body);
            const attrs = parsed?.data?.attributes || {};
            const stats = attrs.last_analysis_stats || {};
            const engines = attrs.last_analysis_results || {};
            const detections = Object.entries(engines)
              .filter(([, v]) => v && (v.category === 'malicious' || v.category === 'suspicious'))
              .slice(0, 12)
              .map(([engine, v]) => ({ engine, category: v.category, result: v.result }));
            resolve({
              ok: true,
              found: true,
              sha256: cleanHash,
              stats,
              reputation: attrs.reputation ?? 0,
              meaningfulName: attrs.meaningful_name || null,
              detections,
            });
          } catch (err) {
            resolve({ ok: false, error: 'Failed to parse VirusTotal response' });
          }
        });
      }
    );
    req.setTimeout(10000, () => {
      req.destroy(new Error('VirusTotal lookup timed out'));
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: `VirusTotal network error: ${String(err.message || err)}` });
    });
    req.end();
  });
}

const quarantineVault = new QuarantineVault();

module.exports = {
  YARA_RULES,
  computeByteEntropy,
  inspectBufferContent,
  analyzeFileContent,
  scanDirectory,
  checkAllowlistMatch,
  QuarantineVault,
  quarantineVault,
  lookupVirusTotalHash,
};
