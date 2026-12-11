export const CHUNK_SIZE = 16 * 1024;
export const BUFFERED_LOW_THRESHOLD = 64 * 1024;

export const DANGEROUS_EXTENSIONS = new Set([
  ".exe",
  ".msi",
  ".bat",
  ".cmd",
  ".ps1",
  ".psm1",
  ".vbs",
  ".vbe",
  ".scr",
  ".dll",
  ".com",
  ".pif",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".hta",
  ".cpl",
]);

export function isDangerousFilename(fileName: string): boolean {
  const trimmed = String(fileName || "").trim().toLowerCase();
  const dot = trimmed.lastIndexOf(".");
  if (dot < 0) return false;
  return DANGEROUS_EXTENSIONS.has(trimmed.slice(dot));
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = new Uint8Array(bytes).buffer;
  const hashBuf = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function encodeChunkFrame(transferId: string, chunkIndex: number, payload: Uint8Array): Uint8Array {
  const idBytes = new TextEncoder().encode(transferId);
  if (idBytes.length === 0 || idBytes.length > 64) {
    throw new Error("Invalid transferId");
  }
  const out = new Uint8Array(2 + idBytes.length + 4 + payload.length);
  out[0] = 0x43; // 'C'
  out[1] = idBytes.length;
  out.set(idBytes, 2);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(2 + idBytes.length, chunkIndex >>> 0, false);
  out.set(payload, 2 + idBytes.length + 4);
  return out;
}

export function decodeChunkFrame(raw: ArrayBuffer | Uint8Array): {
  transferId: string;
  chunkIndex: number;
  payload: Uint8Array;
} {
  const buf = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (buf.length < 7 || buf[0] !== 0x43) {
    throw new Error("Invalid chunk frame header");
  }
  const idLen = buf[1];
  if (idLen === 0 || buf.length < 2 + idLen + 4) {
    throw new Error("Truncated chunk frame");
  }
  const transferId = new TextDecoder().decode(buf.subarray(2, 2 + idLen));
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const chunkIndex = view.getUint32(2 + idLen, false);
  const payload = buf.subarray(2 + idLen + 4);
  return { transferId, chunkIndex, payload };
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const sliceLen = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceLen) {
    const slice = bytes.subarray(i, i + sliceLen);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}
