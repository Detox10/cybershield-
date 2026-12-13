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

module.exports = {
  applyWindowContentProtection,
  getWindowSecurityStatus,
  clearWindowSecurityRecordsForTests,
};
