/**
 * Centralized Electron BrowserWindow capture-protection & security state helper.
 * Applies OS-level window content protection (WDA_EXCLUDEFROMCAPTURE on Windows 10 2004+ / 11)
 * so CyberShield windows cannot be captured in screen shares or seen by remote helpers.
 */

const protectionRecords = new Map();

function applyWindowContentProtection(win, label = 'window') {
  const safeLabel = String(label || 'window');
  const now = new Date().toISOString();

  if (!win || typeof win.setContentProtection !== 'function') {
    const msg = `Window '${safeLabel}' does not expose setContentProtection API`;
    console.warn(`[WindowSecurity] ${msg}`);
    const entry = { label: safeLabel, applied: false, error: msg, updatedAt: now };
    protectionRecords.set(safeLabel, entry);
    return entry;
  }

  try {
    win.setContentProtection(true);
    const entry = { label: safeLabel, applied: true, error: null, updatedAt: now };
    protectionRecords.set(safeLabel, entry);
    return entry;
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    console.warn(`[WindowSecurity] Failed setContentProtection(true) on '${safeLabel}': ${msg}`);
    const entry = { label: safeLabel, applied: false, error: msg, updatedAt: now };
    protectionRecords.set(safeLabel, entry);
    return entry;
  }
}

function getWindowSecurityStatus() {
  const windows = [];
  let allProtected = true;
  for (const rec of protectionRecords.values()) {
    windows.push({ ...rec });
    if (!rec.applied) allProtected = false;
  }
  return {
    contentProtectionEnabled: windows.length > 0 && allProtected,
    platform: process.platform,
    windows,
  };
}

function clearWindowSecurityRecordsForTests() {
  protectionRecords.clear();
}

const POINTER_KINDS = new Set(['move', 'mv', 'btn', 'wh', 'click', 'dblclick', 'rightclick', 'mousedown', 'mouseup', 'wheel']);
const KEYBOARD_KINDS = new Set(['key', 'keydown', 'keyup', 'text', 'txt']);

/**
 * Self-approval defense: checks whether a remote input event would strike any visible
 * CyberShield window bounds (pointers) or type into a focused CyberShield window (keyboard).
 */
function isInputTargetingCyberShield({ kind, screenX, screenY, windowStates = [], marginPx = 4 } = {}) {
  const cleanKind = String(kind || '').trim().toLowerCase();
  const visibleWindows = Array.isArray(windowStates) ? windowStates : [];
  const margin = Math.max(0, Number(marginPx) || 0);

  if (KEYBOARD_KINDS.has(cleanKind)) {
    const anyFocused = visibleWindows.some((w) => w && w.focused === true);
    if (anyFocused) {
      return { blocked: true, reason: 'TARGET_IS_CYBERSHIELD_WINDOW' };
    }
    return { blocked: false };
  }

  if (POINTER_KINDS.has(cleanKind)) {
    const hasCoords = Number.isFinite(Number(screenX)) && Number.isFinite(Number(screenY));
    if (hasCoords) {
      const px = Number(screenX);
      const py = Number(screenY);
      for (const w of visibleWindows) {
        if (!w || !w.bounds) continue;
        const { x = 0, y = 0, width = 0, height = 0 } = w.bounds;
        if (width <= 0 || height <= 0) continue;
        if (
          px >= x - margin &&
          px <= x + width + margin &&
          py >= y - margin &&
          py <= y + height + margin
        ) {
          return { blocked: true, reason: 'TARGET_IS_CYBERSHIELD_WINDOW' };
        }
      }
    } else if (cleanKind === 'wheel' && visibleWindows.some((w) => w && w.focused === true)) {
      return { blocked: true, reason: 'TARGET_IS_CYBERSHIELD_WINDOW' };
    }
  }

  return { blocked: false };
}

module.exports = {
  applyWindowContentProtection,
  getWindowSecurityStatus,
  clearWindowSecurityRecordsForTests,
  isInputTargetingCyberShield,
};
