const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const MACHINE_NAMES = {
  0x014c: 'x86 (32-bit)',
  0x8664: 'x64 (AMD64)',
  0xaa64: 'ARM64',
  0x01c4: 'ARMv7 Thumb-2'
};

const SUBSYSTEM_NAMES = {
  1: 'Native / Kernel Driver',
  2: 'Windows GUI',
  3: 'Windows Console (CUI)',
  7: 'POSIX CUI',
  9: 'Windows CE GUI',
  10: 'EFI Application',
  11: 'EFI Boot Service Driver',
  12: 'EFI Runtime Driver'
};

const MAX_HEADER_READ_BYTES = 64 * 1024;
const MAX_SECTION_SCAN_BYTES = 16 * 1024 * 1024;
const SECTION_CHUNK_BYTES = 64 * 1024;

function computeSectionEntropyFromFd(fd, offset, rawSize, fileSize) {
  if (!rawSize || offset <= 0 || offset >= fileSize) return 0;
  const available = Math.min(rawSize, fileSize - offset, MAX_SECTION_SCAN_BYTES);
  if (available <= 0) return 0;

  const counts = new Uint32Array(256);
  const chunk = Buffer.allocUnsafe(Math.min(SECTION_CHUNK_BYTES, available));
  let pos = offset;
  let remaining = available;
  let totalRead = 0;

  while (remaining > 0) {
    const toRead = Math.min(chunk.length, remaining);
    const bytesRead = fs.readSync(fd, chunk, 0, toRead, pos);
    if (bytesRead <= 0) break;
    for (let i = 0; i < bytesRead; i += 1) {
      counts[chunk[i]] += 1;
    }
    pos += bytesRead;
    remaining -= bytesRead;
    totalRead += bytesRead;
  }

  if (totalRead === 0) return 0;
  let entropy = 0;
  for (let b = 0; b < 256; b += 1) {
    if (counts[b] === 0) continue;
    const p = counts[b] / totalRead;
    entropy -= p * Math.log2(p);
  }
  return Math.round(entropy * 1000) / 1000;
}

async function queryAuthenticode(resolvedPath) {
  const psScript =
    'Get-AuthenticodeSignature -LiteralPath $env:CS_TARGET_PE | ' +
    'Select-Object @{N="Status";E={$_.Status.ToString()}},StatusMessage,' +
    '@{N="Subject";E={if($_.SignerCertificate){$_.SignerCertificate.Subject}else{$null}}},' +
    '@{N="Issuer";E={if($_.SignerCertificate){$_.SignerCertificate.Issuer}else{$null}}},' +
    '@{N="Thumbprint";E={if($_.SignerCertificate){$_.SignerCertificate.Thumbprint}else{$null}}} | ' +
    'ConvertTo-Json -Compress';

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    {
      env: { ...process.env, CS_TARGET_PE: resolvedPath },
      timeout: 8000,
      maxBuffer: 512 * 1024
    }
  );

  const parsed = JSON.parse(String(stdout || '{}').trim() || '{}');
  return {
    status: parsed.Status || 'Unknown',
    statusMessage: parsed.StatusMessage || null,
    subject: parsed.Subject || null,
    issuer: parsed.Issuer || null,
    thumbprint: parsed.Thumbprint || null
  };
}

/**
 * Inspect Windows PE headers, sections, entropy anomalies, and Authenticode signature.
 */
async function analyzePeFile(filePath, { skipAuthenticode = false } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    return { isPe: false, classification: 'NOT_PE', reason: 'Invalid file path' };
  }

  const resolvedPath = path.resolve(filePath);
  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) {
    return { isPe: false, classification: 'NOT_PE', reason: 'Target is not a regular file' };
  }

  const fileSize = stat.size;
  if (fileSize < 64) {
    return { isPe: false, classification: 'NOT_PE', reason: 'Not a Windows PE binary' };
  }

  const fd = fs.openSync(resolvedPath, 'r');
  try {
    const initialLen = Math.min(fileSize, MAX_HEADER_READ_BYTES);
    const headerBuf = Buffer.allocUnsafe(initialLen);
    fs.readSync(fd, headerBuf, 0, initialLen, 0);

    // 1. DOS Header magic ("MZ")
    if (headerBuf.readUInt16LE(0) !== 0x5a4d) {
      return { isPe: false, classification: 'NOT_PE', reason: 'Not a Windows PE binary' };
    }

    const eLfanew = headerBuf.readUInt32LE(0x3c);
    if (eLfanew < 64 || eLfanew + 24 > fileSize) {
      return {
        isPe: false,
        classification: 'NOT_PE',
        reason: 'Truncated or invalid DOS e_lfanew header offset'
      };
    }

    // Ensure buffer covers e_lfanew + COFF + Optional Header + Section Headers
    let peBuf = headerBuf;
    let peBase = eLfanew;
    if (eLfanew + 260 > peBuf.length) {
      const readLen = Math.min(MAX_HEADER_READ_BYTES, fileSize - eLfanew);
      if (readLen < 24) {
        return { isPe: false, classification: 'NOT_PE', reason: 'Truncated PE header' };
      }
      peBuf = Buffer.allocUnsafe(readLen);
      fs.readSync(fd, peBuf, 0, readLen, eLfanew);
      peBase = 0;
    }

    // 2. PE\0\0 Signature
    if (peBuf.readUInt32LE(peBase) !== 0x00004550) {
      return { isPe: false, classification: 'NOT_PE', reason: 'Missing PE\\0\\0 signature' };
    }

    // 3. COFF File Header (20 bytes)
    const coffOff = peBase + 4;
    if (coffOff + 20 > peBuf.length) {
      return { isPe: false, classification: 'NOT_PE', reason: 'Truncated COFF header' };
    }
    const machine = peBuf.readUInt16LE(coffOff);
    const numberOfSections = peBuf.readUInt16LE(coffOff + 2);
    const timeDateStamp = peBuf.readUInt32LE(coffOff + 4);
    const sizeOfOptionalHeader = peBuf.readUInt16LE(coffOff + 16);
    const characteristics = peBuf.readUInt16LE(coffOff + 18);

    // 4. Optional Header
    const optOff = coffOff + 20;
    if (sizeOfOptionalHeader < 96 || optOff + sizeOfOptionalHeader > peBuf.length) {
      return { isPe: false, classification: 'NOT_PE', reason: 'Missing or truncated PE Optional Header' };
    }

    const optMagic = peBuf.readUInt16LE(optOff);
    if (optMagic !== 0x10b && optMagic !== 0x20b) {
      return { isPe: false, classification: 'NOT_PE', reason: 'Unsupported PE Optional Header magic' };
    }

    const format = optMagic === 0x20b ? 'PE32+' : 'PE32';
    const addressOfEntryPoint = peBuf.readUInt32LE(optOff + 16);
    const subsystemCode = peBuf.readUInt16LE(optOff + 68);
    const dllCharacteristics = peBuf.readUInt16LE(optOff + 70);

    const securityFlags = {
      aslr: Boolean(dllCharacteristics & 0x0040),
      highEntropyVa: Boolean(dllCharacteristics & 0x0020),
      depNx: Boolean(dllCharacteristics & 0x0100),
      cfg: Boolean(dllCharacteristics & 0x4000),
      noSeh: Boolean(dllCharacteristics & 0x0400)
    };

    const dataDirOff = optMagic === 0x20b ? optOff + 112 : optOff + 96;
    let certRva = 0;
    let certSize = 0;
    if (sizeOfOptionalHeader >= (dataDirOff - optOff) + 40 && dataDirOff + 40 <= peBuf.length) {
      certRva = peBuf.readUInt32LE(dataDirOff + 32);
      certSize = peBuf.readUInt32LE(dataDirOff + 36);
    }
    const hasCertificateTable = certRva > 0 && certSize > 0;

    // 5. Section Table
    const secTableOff = optOff + sizeOfOptionalHeader;
    const boundedSections = Math.min(numberOfSections, 96);
    const neededSecBytes = boundedSections * 40;
    let secBuf = peBuf;
    let secBase = secTableOff;

    if (secTableOff + neededSecBytes > peBuf.length) {
      const secAbsStart = eLfanew + 4 + 20 + sizeOfOptionalHeader;
      if (secAbsStart + neededSecBytes > fileSize) {
        return { isPe: false, classification: 'NOT_PE', reason: 'Truncated PE Section Table' };
      }
      secBuf = Buffer.allocUnsafe(neededSecBytes);
      fs.readSync(fd, secBuf, 0, neededSecBytes, secAbsStart);
      secBase = 0;
    }

    const sections = [];
    for (let i = 0; i < boundedSections; i += 1) {
      const off = secBase + i * 40;
      const nameRaw = secBuf.slice(off, off + 8).toString('ascii').replace(/\0.*$/, '');
      const name = nameRaw || `.sec${i}`;
      const virtualSize = secBuf.readUInt32LE(off + 8);
      const virtualAddress = secBuf.readUInt32LE(off + 12);
      const rawSize = secBuf.readUInt32LE(off + 16);
      const rawPointer = secBuf.readUInt32LE(off + 20);
      const secChars = secBuf.readUInt32LE(off + 36);

      const readable = Boolean(secChars & 0x40000000);
      const writable = Boolean(secChars & 0x80000000);
      const executable = Boolean(secChars & 0x20000000);
      const isWritableExecutable = writable && executable;
      const entropy = computeSectionEntropyFromFd(fd, rawPointer, rawSize, fileSize);

      sections.push({
        name,
        virtualSize,
        virtualAddress: `0x${virtualAddress.toString(16)}`,
        rawSize,
        entropy,
        readable,
        writable,
        executable,
        isWritableExecutable
      });
    }

    // 6. Authenticode signature verification
    let authenticode;
    if (process.platform === 'win32' && !skipAuthenticode) {
      try {
        authenticode = await queryAuthenticode(resolvedPath);
      } catch (err) {
        authenticode = {
          status: hasCertificateTable ? 'VerificationError' : 'NotSigned',
          statusMessage: String(err && err.message ? err.message : err),
          subject: null,
          issuer: null,
          thumbprint: null
        };
      }
    } else {
      authenticode = {
        status: hasCertificateTable ? 'Unverified' : 'NotSigned',
        statusMessage: hasCertificateTable
          ? 'Certificate Table present (Authenticode verification skipped)'
          : 'No Certificate Table present in PE header',
        subject: null,
        issuer: null,
        thumbprint: null
      };
    }

    // 7. Indicators & Classification
    const indicators = [];
    const wxSections = sections.filter((s) => s.isWritableExecutable);
    const highEntropySections = sections.filter((s) => s.entropy >= 7.2);

    if (wxSections.length > 0) {
      indicators.push(
        `Writable + Executable (W+X) section detected: ${wxSections.map((s) => s.name).join(', ')}`
      );
    }
    if (highEntropySections.length > 0) {
      indicators.push(
        `High-entropy section (>= 7.2) detected: ${highEntropySections
          .map((s) => `${s.name} (${s.entropy})`)
          .join(', ')}`
      );
    }
    if (!securityFlags.aslr) {
      indicators.push('Dynamic Base (ASLR) flag disabled');
    }
    if (!securityFlags.depNx) {
      indicators.push('NX Compatibility (DEP) flag disabled');
    }
    if (!hasCertificateTable || authenticode.status === 'NotSigned') {
      indicators.push('Binary is unsigned (no valid Authenticode signature)');
    } else if (authenticode.status !== 'Valid' && authenticode.status !== 'Unverified') {
      indicators.push(`Authenticode verification issue: ${authenticode.status}`);
    }

    let classification = 'UNSIGNED_PE';
    const hasInvalidSig =
      authenticode.status !== 'Valid' &&
      authenticode.status !== 'NotSigned' &&
      authenticode.status !== 'Unverified';

    if (wxSections.length > 0 || highEntropySections.length > 0 || hasInvalidSig) {
      classification = 'SUSPICIOUS_PE';
    } else if (authenticode.status === 'Valid' && hasCertificateTable) {
      classification = 'CLEAN_SIGNED';
    }

    return {
      isPe: true,
      classification,
      format,
      machine: MACHINE_NAMES[machine] || `0x${machine.toString(16)}`,
      subsystem: SUBSYSTEM_NAMES[subsystemCode] || `Subsystem (${subsystemCode})`,
      isDll: Boolean(characteristics & 0x2000),
      compiledAt: timeDateStamp > 0 ? new Date(timeDateStamp * 1000).toISOString() : null,
      entryPoint: `0x${addressOfEntryPoint.toString(16)}`,
      hasCertificateTable,
      securityFlags,
      authenticode,
      sections,
      indicators
    };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = {
  analyzePeFile
};
