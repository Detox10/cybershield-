import type { LaserPointerState, PendingClipboardOffer } from "@/components/cs2/types";

export const MAX_CLIPBOARD_CHARS = 16384;
export const MAX_CLIPBOARD_PREVIEW_CHARS = 160;
export const LASER_THROTTLE_MS = 33;
export const LASER_FADE_MS = 1500;

export interface PreparedClipboardPush {
  ok: true;
  text: string;
  charCount: number;
  truncated: boolean;
  sentAt: string;
}

export interface EmptyClipboardPush {
  ok: false;
  reason: "EMPTY";
}

export type PrepareClipboardPushResult = PreparedClipboardPush | EmptyClipboardPush;

export interface RedactedClipboardAuditPayload {
  direction: "sent" | "accepted";
  charCount: number;
  sha256Prefix: string;
}

export interface SupportLaserOp {
  op: "laser";
  d?: string;
  x: number;
  y: number;
  pulse?: boolean;
  s: number;
}

const SAFE_HEX_PREFIX_RE = /^[a-f0-9]{8,16}$/i;
const SAFE_DISPLAY_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function nextOfferId(charCount: number): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `clip-${Date.now()}-${charCount}`;
}

/**
 * Strip ASCII control characters and collapse newlines/tabs into a safe single-line plain preview.
 */
export function formatClipboardPreview(
  text: string,
  maxChars: number = MAX_CLIPBOARD_PREVIEW_CHARS
): string {
  if (typeof text !== "string") return "";
  let normalized = "";
  let lastWasSpace = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 127 || code < 32) {
      if (!lastWasSpace && normalized.length > 0) {
        normalized += " ";
        lastWasSpace = true;
      }
      continue;
    }
    const ch = text[i];
    if (ch === " " || ch === "\u00a0") {
      if (!lastWasSpace && normalized.length > 0) {
        normalized += " ";
        lastWasSpace = true;
      }
      continue;
    }
    normalized += ch;
    lastWasSpace = false;
  }
  const trimmed = normalized.trim();
  const limit = Math.max(8, Math.floor(Number.isFinite(maxChars) ? maxChars : MAX_CLIPBOARD_PREVIEW_CHARS));
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit - 1)}…`;
}

/**
 * Prepare an explicit one-way clipboard push strictly capped at MAX_CLIPBOARD_CHARS.
 */
export function prepareClipboardPushPayload(
  rawText: string,
  nowIso?: string
): PrepareClipboardPushResult {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, reason: "EMPTY" };
  }
  const truncated = rawText.length > MAX_CLIPBOARD_CHARS;
  const text = truncated ? rawText.slice(0, MAX_CLIPBOARD_CHARS) : rawText;
  return {
    ok: true,
    text,
    charCount: text.length,
    truncated,
    sentAt: nowIso || new Date().toISOString(),
  };
}

/**
 * Validate an inbound 0:ctl clipboard-push offer without ever writing to the OS clipboard automatically.
 */
export function parseIncomingClipboardOffer(
  msg: Record<string, unknown> | null | undefined,
  senderRole: "helper" | "recipient",
  nowIso?: string
): PendingClipboardOffer | null {
  if (!msg || typeof msg !== "object") return null;
  if (msg.type !== "clipboard-push" && msg.kind !== "clipboard-push") return null;
  const raw = msg.text;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_CLIPBOARD_CHARS) {
    return null;
  }
  if (raw.trim().length === 0) return null;

  return {
    id: nextOfferId(raw.length),
    senderRole,
    text: raw,
    preview: formatClipboardPreview(raw),
    charCount: raw.length,
    truncated: Boolean(msg.truncated),
    receivedAt: typeof msg.sentAt === "string" && msg.sentAt.trim() ? msg.sentAt.trim() : nowIso || new Date().toISOString(),
  };
}

/**
 * Build a strictly redacted clipboard audit payload containing length and hash prefix ONLY.
 */
export function buildRedactedClipboardAudit({
  direction,
  charCount,
  sha256Prefix,
}: {
  direction: "sent" | "accepted";
  charCount: number;
  sha256Prefix?: string | null;
}): RedactedClipboardAuditPayload {
  const safeDir = direction === "accepted" ? "accepted" : "sent";
  const safeCount = Math.max(1, Math.min(MAX_CLIPBOARD_CHARS, Math.floor(Number(charCount) || 1)));
  const trimmedPrefix = typeof sha256Prefix === "string" ? sha256Prefix.trim().toLowerCase() : "";
  const safePrefix = SAFE_HEX_PREFIX_RE.test(trimmedPrefix) ? trimmedPrefix : "unavailable";
  return {
    direction: safeDir,
    charCount: safeCount,
    sha256Prefix: safePrefix,
  };
}

export async function computeUtf8Sha256PrefixBrowser(text: string): Promise<string> {
  try {
    if (typeof globalThis.crypto?.subtle?.digest === "function" && typeof TextEncoder !== "undefined") {
      const encoded = new TextEncoder().encode(text);
      const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return hex.slice(0, 12);
    }
  } catch {
    // WebCrypto unavailable
  }
  return "unavailable";
}

/**
 * Build a compact View-Only Helper Laser Pointer message routed strictly over 1:ptr.
 */
export function buildLaserPointerOp({
  displayId,
  x,
  y,
  pulse = false,
  seq,
}: {
  displayId?: string | null;
  x: number;
  y: number;
  pulse?: boolean;
  seq: number;
}): SupportLaserOp {
  const cleanDisplay =
    typeof displayId === "string" && SAFE_DISPLAY_ID_RE.test(displayId.trim()) ? displayId.trim() : undefined;
  const safeSeq = Math.max(0, Math.floor(Number.isFinite(seq) ? seq : 0));
  return {
    op: "laser",
    ...(cleanDisplay ? { d: cleanDisplay } : {}),
    x: clampUnit(x),
    y: clampUnit(y),
    pulse: Boolean(pulse),
    s: safeSeq,
  };
}

export function isValidLaserPointerOp(msg: unknown): msg is SupportLaserOp {
  if (!msg || typeof msg !== "object") return false;
  const m = msg as Record<string, unknown>;
  if (m.op !== "laser") return false;
  if (typeof m.x !== "number" || !Number.isFinite(m.x) || m.x < 0 || m.x > 1) return false;
  if (typeof m.y !== "number" || !Number.isFinite(m.y) || m.y < 0 || m.y > 1) return false;
  if (typeof m.s !== "number" || !Number.isInteger(m.s) || m.s < 0 || m.s > 1_000_000_000) return false;
  if (m.pulse !== undefined && typeof m.pulse !== "boolean") return false;
  if (m.d !== undefined && (typeof m.d !== "string" || !SAFE_DISPLAY_ID_RE.test(m.d))) return false;
  return true;
}

export function createLaserThrottle(intervalMs: number = LASER_THROTTLE_MS) {
  const stepMs = Math.max(1, Math.floor(Number.isFinite(intervalMs) ? intervalMs : LASER_THROTTLE_MS));
  let lastSentMs = -Infinity;
  return {
    shouldSend(nowMs: number = Date.now(), force: boolean = false): boolean {
      const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
      if (force || ts - lastSentMs >= stepMs) {
        lastSentMs = ts;
        return true;
      }
      return false;
    },
    reset() {
      lastSentMs = -Infinity;
    },
  };
}

export function createLaserSeqFilter() {
  let lastSeq = -1;
  return {
    accept(seq: number): boolean {
      if (!Number.isInteger(seq) || seq < 0) return false;
      if (seq <= lastSeq) return false;
      lastSeq = seq;
      return true;
    },
    reset() {
      lastSeq = -1;
    },
    getLastSeq(): number {
      return lastSeq;
    },
  };
}

export function isLaserPointerActive(
  state: LaserPointerState | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!state || !Number.isFinite(state.updatedAt)) return false;
  return nowMs - state.updatedAt <= LASER_FADE_MS;
}
