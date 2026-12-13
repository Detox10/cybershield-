import type {
  CaptureSourceItem,
  SupportControlPauseState,
  SupportDisplayInfo,
  SupportV3InputButton,
  SupportV3InputOp,
} from "@/components/cs2/types";

export const CONTROL_PAUSE_BANNER =
  "Control paused: Windows security prompt is active. Ask the person at the PC to respond.";

export const RATE_CAP_REVOKED_NOTICE =
  "Remote control was paused automatically because too many rapid input events arrived. You are back in View-Only mode.";

export const CTRL_ALT_DEL_NOTICE =
  "Windows blocks Ctrl+Alt+Del over remote sessions for security. Ask the person at the PC to press it directly.";

const SAFE_KEY_CODE_RE = /^[A-Za-z0-9]{1,32}$/;

export interface VideoContentNormResult {
  x: number;
  y: number;
  insideContent: boolean;
  valid: boolean;
}

export interface VideoRectInput {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Normalize pointer coordinates against the actual rendered video area inside an
 * `object-contain` container so letterbox/pillarbox margins do not skew clicks.
 */
export function computeVideoContentNormalizedPoint({
  clientX,
  clientY,
  rect,
  videoWidth = 0,
  videoHeight = 0,
}: {
  clientX: number;
  clientY: number;
  rect: VideoRectInput;
  videoWidth?: number;
  videoHeight?: number;
}): VideoContentNormResult {
  if (
    !rect ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY)
  ) {
    return { x: 0, y: 0, insideContent: false, valid: false };
  }

  let contentLeft = rect.left;
  let contentTop = rect.top;
  let contentWidth = rect.width;
  let contentHeight = rect.height;

  if (
    Number.isFinite(videoWidth) &&
    Number.isFinite(videoHeight) &&
    videoWidth > 0 &&
    videoHeight > 0
  ) {
    const containerRatio = rect.width / rect.height;
    const videoRatio = videoWidth / videoHeight;
    if (videoRatio > containerRatio) {
      contentWidth = rect.width;
      contentHeight = rect.width / videoRatio;
      contentLeft = rect.left;
      contentTop = rect.top + (rect.height - contentHeight) / 2;
    } else {
      contentHeight = rect.height;
      contentWidth = rect.height * videoRatio;
      contentTop = rect.top;
      contentLeft = rect.left + (rect.width - contentWidth) / 2;
    }
  }

  if (contentWidth <= 0 || contentHeight <= 0) {
    return { x: 0, y: 0, insideContent: false, valid: false };
  }

  const rawX = (clientX - contentLeft) / contentWidth;
  const rawY = (clientY - contentTop) / contentHeight;
  const insideContent = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;

  return {
    x: Math.max(0, Math.min(1, rawX)),
    y: Math.max(0, Math.min(1, rawY)),
    insideContent,
    valid: true,
  };
}

export function mapDomMouseButton(button: number): SupportV3InputButton | null {
  switch (button) {
    case 0:
      return "l";
    case 1:
      return "m";
    case 2:
      return "r";
    case 3:
      return "x1";
    case 4:
      return "x2";
    default:
      return null;
  }
}

export function isCtrlAltDelCombo({
  code,
  ctrlKey,
  altKey,
}: {
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
}): boolean {
  return Boolean(ctrlKey && altKey && code === "Delete");
}

function hasForbiddenControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 127) return true;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return true;
  }
  return false;
}

function hasNonAsciiChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 127) return true;
  }
  return false;
}

export function shouldUseUnicodeText({
  key,
  isDown,
  ctrlKey = false,
  altKey = false,
  metaKey = false,
  isComposing = false,
}: {
  key?: string;
  isDown: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
}): boolean {
  if (!isDown || isComposing || ctrlKey || altKey || metaKey) {
    return false;
  }
  if (typeof key !== "string" || key.length < 1 || key.length > 64) {
    return false;
  }
  if (hasForbiddenControlChar(key)) {
    return false;
  }
  return hasNonAsciiChar(key);
}

export interface KeyEventInput {
  code?: string;
  key?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
}

export type KeyBuildResult =
  | { ok: true; channel: "inp"; payload: SupportV3InputOp }
  | { ok: false; blocked?: boolean; reason: string; message?: string };

export function buildKeyOrTextOp({
  event,
  isDown,
  controlEpoch,
  seq,
}: {
  event: KeyEventInput;
  isDown: boolean;
  controlEpoch: number;
  seq?: number;
}): KeyBuildResult {
  if (!Number.isInteger(controlEpoch) || controlEpoch < 1) {
    return { ok: false, reason: "INVALID_EPOCH" };
  }

  if (
    isCtrlAltDelCombo({
      code: event?.code,
      ctrlKey: Boolean(event?.ctrlKey),
      altKey: Boolean(event?.altKey),
    })
  ) {
    return {
      ok: false,
      blocked: true,
      reason: "CTRL_ALT_DEL_BLOCKED",
      message: CTRL_ALT_DEL_NOTICE,
    };
  }

  if (
    shouldUseUnicodeText({
      key: event?.key,
      isDown,
      ctrlKey: Boolean(event?.ctrlKey),
      altKey: Boolean(event?.altKey),
      metaKey: Boolean(event?.metaKey),
      isComposing: Boolean(event?.isComposing),
    })
  ) {
    return {
      ok: true,
      channel: "inp",
      payload: {
        op: "txt",
        s: String(event.key),
        e: controlEpoch,
      },
    };
  }

  const cleanCode = typeof event?.code === "string" ? event.code.trim() : "";
  if (!SAFE_KEY_CODE_RE.test(cleanCode)) {
    return { ok: false, reason: "UNSUPPORTED_KEY_CODE" };
  }

  const op: SupportV3InputOp = {
    op: "key",
    code: cleanCode,
    dn: Boolean(isDown),
    e: controlEpoch,
    ...(typeof seq === "number" && Number.isInteger(seq) && seq >= 0 ? { s: seq } : {}),
  };

  return { ok: true, channel: "inp", payload: op };
}

export function buildPointerMoveOp({
  d,
  x,
  y,
  e,
  s,
}: {
  d?: string | null;
  x: number;
  y: number;
  e: number;
  s?: number;
}): Extract<SupportV3InputOp, { op: "mv" }> {
  return {
    op: "mv",
    ...(d ? { d } : {}),
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    e,
    ...(typeof s === "number" && Number.isInteger(s) && s >= 0 ? { s } : {}),
  };
}

export function buildMouseButtonOp({
  b,
  dn,
  d,
  x,
  y,
  e,
  s,
}: {
  b: SupportV3InputButton;
  dn: boolean;
  d?: string | null;
  x?: number;
  y?: number;
  e: number;
  s?: number;
}): Extract<SupportV3InputOp, { op: "btn" }> {
  const hasCoords = typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y);
  return {
    op: "btn",
    b,
    dn: Boolean(dn),
    ...(d ? { d } : {}),
    ...(hasCoords
      ? {
          x: Math.max(0, Math.min(1, x as number)),
          y: Math.max(0, Math.min(1, y as number)),
        }
      : {}),
    e,
    ...(typeof s === "number" && Number.isInteger(s) && s >= 0 ? { s } : {}),
  };
}

export function buildWheelOp({
  dx,
  dy,
  d,
  x,
  y,
  e,
  s,
}: {
  dx: number;
  dy: number;
  d?: string | null;
  x?: number;
  y?: number;
  e: number;
  s?: number;
}): Extract<SupportV3InputOp, { op: "wh" }> {
  const clampedDx = Math.max(-2400, Math.min(2400, Math.round(Number(dx) || 0)));
  const clampedDy = Math.max(-2400, Math.min(2400, Math.round(Number(dy) || 0)));
  const hasCoords = typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y);
  return {
    op: "wh",
    dx: clampedDx,
    dy: clampedDy,
    ...(d ? { d } : {}),
    ...(hasCoords
      ? {
          x: Math.max(0, Math.min(1, x as number)),
          y: Math.max(0, Math.min(1, y as number)),
        }
      : {}),
    e,
    ...(typeof s === "number" && Number.isInteger(s) && s >= 0 ? { s } : {}),
  };
}

export function getRouteChannelForOp(opName: SupportV3InputOp["op"]): "ptr" | "inp" {
  return opName === "mv" ? "ptr" : "inp";
}

export function createPointerSeqFilter() {
  let lastSeq = -1;
  let epoch = 0;

  return {
    accept(seq: number | undefined, currentEpoch: number): boolean {
      if (!Number.isInteger(currentEpoch) || currentEpoch < 1) {
        return false;
      }
      if (currentEpoch !== epoch) {
        epoch = currentEpoch;
        lastSeq = -1;
      }
      if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) {
        return false;
      }
      if (seq <= lastSeq) {
        return false;
      }
      lastSeq = seq;
      return true;
    },
    reset(nextEpoch = 0): void {
      epoch = Number.isInteger(nextEpoch) && nextEpoch > 0 ? nextEpoch : 0;
      lastSeq = -1;
    },
    getState() {
      return { epoch, lastSeq };
    },
  };
}

export function createHeldInputTracker() {
  const heldKeys = new Set<string>();
  const heldButtons = new Set<SupportV3InputButton>();

  return {
    trackKey(code: string, dn: boolean): void {
      const clean = typeof code === "string" ? code.trim() : "";
      if (!clean) return;
      if (dn) {
        heldKeys.add(clean);
      } else {
        heldKeys.delete(clean);
      }
    },
    trackButton(b: SupportV3InputButton, dn: boolean): void {
      if (dn) {
        heldButtons.add(b);
      } else {
        heldButtons.delete(b);
      }
    },
    releaseAll(controlEpoch: number): SupportV3InputOp[] {
      const ops: SupportV3InputOp[] = [];
      if (Number.isInteger(controlEpoch) && controlEpoch >= 1) {
        for (const b of Array.from(heldButtons)) {
          ops.push({ op: "btn", b, dn: false, e: controlEpoch });
        }
        for (const code of Array.from(heldKeys)) {
          ops.push({ op: "key", code, dn: false, e: controlEpoch });
        }
      }
      heldButtons.clear();
      heldKeys.clear();
      return ops;
    },
    clear(): void {
      heldButtons.clear();
      heldKeys.clear();
    },
    snapshot() {
      return {
        keys: Array.from(heldKeys),
        buttons: Array.from(heldButtons),
      };
    },
  };
}

export function matchCaptureSourceDisplay(
  sources: CaptureSourceItem[],
  sourceId: string,
  displays: SupportDisplayInfo[]
): {
  source: CaptureSourceItem | null;
  display: SupportDisplayInfo | null;
  displayId: string | null;
  label: string | null;
  disconnected: boolean;
} {
  const src = Array.isArray(sources) ? sources.find((s) => s.id === sourceId) || null : null;
  const list = Array.isArray(displays) ? displays : [];
  if (!src) {
    return { source: null, display: null, displayId: null, label: null, disconnected: false };
  }

  const rawDisplayId = typeof src.display_id === "string" ? src.display_id.trim() : "";
  if (rawDisplayId) {
    const matched = list.find((d) => String(d.id) === rawDisplayId) || null;
    if (!matched) {
      return {
        source: src,
        display: null,
        displayId: rawDisplayId,
        label: src.name || null,
        disconnected: true,
      };
    }
    return {
      source: src,
      display: matched,
      displayId: String(matched.id),
      label: matched.label || src.name || null,
      disconnected: false,
    };
  }

  if (src.id.startsWith("screen:") && list.length === 1) {
    const only = list[0];
    return {
      source: src,
      display: only,
      displayId: String(only.id),
      label: only.label || src.name || null,
      disconnected: false,
    };
  }

  const primary = list.find((d) => d.primary) || list[0] || null;
  return {
    source: src,
    display: primary,
    displayId: primary ? String(primary.id) : null,
    label: src.name || (primary ? primary.label : null),
    disconnected: false,
  };
}

export function formatControlPauseBanner(pauseState: SupportControlPauseState | null | undefined): string | null {
  if (!pauseState || !pauseState.paused) return null;
  return CONTROL_PAUSE_BANNER;
}
