const crypto = require('crypto');
const path = require('path');
const {
  SUPPORT_DATA_CHANNELS,
  createTransferChannelSpec,
  buildRtcConfiguration,
  classifyIceConnectionPath,
} = require('./supportNetworkPolicy');

const CHUNK_SIZE = 16 * 1024; // 16 KB chunks
const BUFFERED_LOW_THRESHOLD = 64 * 1024; // 64 KB backpressure watermark
const FRAME_MAGIC = 0x43; // 'C'

const DANGEROUS_EXTENSIONS = Object.freeze(
  new Set([
    '.exe',
    '.msi',
    '.bat',
    '.cmd',
    '.ps1',
    '.psm1',
    '.vbs',
    '.vbe',
    '.scr',
    '.dll',
    '.com',
    '.pif',
    '.js',
    '.jse',
    '.wsf',
    '.wsh',
    '.hta',
    '.cpl',
  ])
);

function isDangerousFilename(fileName) {
  if (typeof fileName !== 'string') return false;
  const ext = path.extname(fileName.trim()).toLowerCase();
  return DANGEROUS_EXTENSIONS.has(ext);
}

function sha256HexBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function encodeChunkFrame(transferId, chunkIndex, payloadBytes) {
  const idBuf = Buffer.from(String(transferId), 'utf8');
  if (idBuf.length === 0 || idBuf.length > 64) {
    throw new Error('Invalid transferId length');
  }
  const payload = Buffer.isBuffer(payloadBytes) ? payloadBytes : Buffer.from(payloadBytes);
  const header = Buffer.allocUnsafe(2 + idBuf.length + 4);
  header[0] = FRAME_MAGIC;
  header[1] = idBuf.length;
  idBuf.copy(header, 2);
  header.writeUInt32BE(chunkIndex >>> 0, 2 + idBuf.length);
  return Buffer.concat([header, payload]);
}

function decodeChunkFrame(rawBytes) {
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
  if (buf.length < 7 || buf[0] !== FRAME_MAGIC) {
    throw new Error('Malformed cowork chunk frame');
  }
  const idLen = buf[1];
  if (idLen === 0 || buf.length < 2 + idLen + 4) {
    throw new Error('Truncated cowork chunk frame');
  }
  const transferId = buf.subarray(2, 2 + idLen).toString('utf8');
  const chunkIndex = buf.readUInt32BE(2 + idLen);
  const payload = buf.subarray(2 + idLen + 4);
  return { transferId, chunkIndex, payload };
}

class ChunkedFileAssembler {
  constructor({ transferId, fileName, totalSize, totalChunks, expectedSha256 }) {
    this.transferId = String(transferId);
    this.fileName = String(fileName || 'received.bin');
    this.totalSize = Number(totalSize) || 0;
    this.totalChunks = Number(totalChunks) || 0;
    this.expectedSha256 = String(expectedSha256 || '').trim().toLowerCase();
    this.chunks = new Array(this.totalChunks);
    this.receivedCount = 0;
    this.receivedBytes = 0;
    this.cancelled = false;
  }

  addChunk(chunkIndex, bytes) {
    if (this.cancelled) return { ok: false, error: 'Transfer cancelled' };
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= this.totalChunks) {
      return { ok: false, error: `Invalid chunk index ${chunkIndex}` };
    }
    const chunkBuf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (!this.chunks[chunkIndex]) {
      this.chunks[chunkIndex] = chunkBuf;
      this.receivedCount += 1;
      this.receivedBytes += chunkBuf.length;
    }
    return {
      ok: true,
      receivedCount: this.receivedCount,
      receivedBytes: this.receivedBytes,
      complete: this.receivedCount === this.totalChunks,
    };
  }

  getNextExpectedIndex() {
    for (let i = 0; i < this.totalChunks; i += 1) {
      if (!this.chunks[i]) return i;
    }
    return this.totalChunks;
  }

  cancel() {
    this.cancelled = true;
    this.chunks = [];
  }

  finalizeAndVerify() {
    if (this.cancelled) {
      return { ok: false, error: 'Transfer was cancelled' };
    }
    if (this.receivedCount !== this.totalChunks) {
      return {
        ok: false,
        error: `Missing chunks: received ${this.receivedCount} of ${this.totalChunks}`,
        nextExpectedIndex: this.getNextExpectedIndex(),
      };
    }

    const full = Buffer.concat(this.chunks);
    if (full.length !== this.totalSize) {
      return {
        ok: false,
        error: `Size mismatch: expected ${this.totalSize} bytes, got ${full.length}`,
      };
    }

    const actualSha256 = sha256HexBuffer(full);
    if (!this.expectedSha256 || actualSha256 !== this.expectedSha256) {
      return {
        ok: false,
        actualSha256,
        expectedSha256: this.expectedSha256,
        error: 'SHA-256 verification failed: received file digest mismatch',
      };
    }

    return {
      ok: true,
      bytes: full,
      actualSha256,
      dangerousExtension: isDangerousFilename(this.fileName),
    };
  }
}

module.exports = {
  CHUNK_SIZE,
  BUFFERED_LOW_THRESHOLD,
  DANGEROUS_EXTENSIONS,
  isDangerousFilename,
  sha256HexBuffer,
  encodeChunkFrame,
  decodeChunkFrame,
  ChunkedFileAssembler,
  SUPPORT_DATA_CHANNELS,
  createTransferChannelSpec,
  buildRtcConfiguration,
  classifyIceConnectionPath,
};
