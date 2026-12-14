const { app, BrowserWindow, ipcMain, protocol, net, desktopCapturer, session, shell, screen, powerMonitor, Notification, safeStorage, clipboard } = require('electron');
const tls = require('tls');
const { execFile } = require('child_process');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');
const { getStats, getProcesses, getNetworkConnections, setPollingPaused } = require('./backend/telemetry');
const { runDiagnostics, getExtendedInventory, executeSafeRemediation } = require('./backend/diagnostics');
const { securityStore } = require('./backend/securityStore');
const {
  analyzeFileContent,
  scanDirectory,
  quarantineVault,
  lookupVirusTotalHash,
} = require('./backend/extendedScanner');
const {
  auditNetworkSecurity,
  checkPasswordHibp,
  explainAlertWithAi,
} = require('./backend/securityTools');
const { initDb, getPrisma } = require('./backend/db');
const { persistenceStore } = require('./backend/persistenceStore');
const { EmailThreatEngine } = require('./backend/emailThreatEngine');
const { EmailStorage } = require('./backend/emailStorage');
const { getMailboxManager } = require('./backend/mailboxManager');
const { resourceGovernor } = require('./backend/resourceGovernor');
const { extensionBridge } = require('./backend/extensionBridge');
const { getSystemHealthMap } = require('./backend/systemHealth');
const { fleetManager } = require('./backend/fleetManager');
const { remoteSupportManager } = require('./backend/remoteSupportManager');
const { computePoolManager } = require('./backend/computePoolManager');
const { schedulerManager } = require('./backend/schedulerManager');
const { remediationManager } = require('./backend/remediationManager');
const { analyzePeFile } = require('./backend/peAnalyzer');
const { verifyPinnedFingerprint } = require('./backend/tlsManager');
const { isDangerousFilename, sha256HexBuffer } = require('./backend/coworkProtocol');
const { updateManager } = require('./backend/updateManager');
const { alertEngine } = require('./backend/alertEngine');
const {
  geoIpIndex,
  queryEventLogs,
  listStartupAndTasks,
  toggleStartupOrTask,
  checkWingetUpdates,
  runWingetUpgrade,
} = require('./backend/systemAdminTools');
const { generateWeeklyReport } = require('./backend/reportGenerator');
const { applyWindowContentProtection, getWindowSecurityStatus, isInputTargetingCyberShield } = require('./backend/windowSecurity');
const { RecipientPillManager } = require('./backend/recipientPillManager');
const {
  InputBridge,
  verifyInputHelperIntegrity,
  resolveInputHelperPaths,
  mapNormalizedToPhysicalPoint,
} = require('./backend/inputBridge');
const {
  applyWebRtcIpPolicy,
  resolveWebRtcIpPolicy,
  getSupportNetworkSettings,
  saveSupportNetworkSettings,
  testRelayHealth,
} = require('./backend/supportNetworkPolicy');
const {
  filePathSchema,
  dirScanSchema,
  blockIpSchema,
  killProcessSchema,
  allowlistSchema,
  blockSenderSchema,
  computeJobSchema,
  remoteSupportRequestSchema,
  backupPassphraseSchema,
  scheduleScanSchema,
  userSettingsSchema,
  alertIdSchema,
  alertSnoozeSchema,
  alertTestSchema,
  eventLogQuerySchema,
  startupToggleSchema,
  wingetUpgradeSchema,
  ipLookupSchema,
  supportInputLockSchema,
  supportInjectInputSchema,
  normalizeInputPayloadToV3,
  supportControlConsentSchema,
  supportStopSessionSchema,
  supportCreateInviteSchema,
  supportApproveSessionSchema,
  retentionPruneSchema,
  deepLinkResolutionSchema,
  fleetStartListenerSchema,
  fleetSetListenerSchema,
  fleetIdleConfigSchema,
  fleetGenerateCodeSchema,
  labsFlagsUpdateSchema,
  supportCreateV2InviteSchema,
  supportJoinV2Schema,
  supportSignalV2Schema,
  supportChannelHelloSchema,
  supportChannelAuthSchema,
  supportUpdateIcePathSchema,
  supportSessionIdOnlySchema,
  supportNetworkSettingsSchema,
  supportWebRtcPolicySchema,
  supportTestRelaySchema,
  supportReleaseAllInputSchema,
  supportReconnectEventSchema,
  supportSyncPillSchema,
  supportClipboardReadSchema,
  supportClipboardWriteSchema,
  supportClipboardAuditSchema,
  validateIpcPayload,
} = require('./backend/ipcValidation');
const {
  LABS_COMPUTE_POOL_KEY,
  isLabsComputeEnabled,
  evaluateComputePolicyLabsGate,
  evaluateComputeJobLabsGate,
  applyLabsComputeToggle,
} = require('./backend/labsGate');
const {
  extractDeepLinkFromArgv,
  parseDeepLinkUrl,
  redactDeepLinkForAudit,
} = require('./backend/deepLink');
const crypto = require('crypto');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow;
let pendingCaptureSelection = null;
let isWindowHidden = process.argv.includes('--start-minimized');
let alertLoopTimer = null;
let pendingDeepLink = null;
let pendingDeepLinkAuditQueued = null;
let rendererDeepLinkReady = false;
let labsComputePoolEnabled = false;
let inputBridgeEventsWired = false;

function getHostDisplayDescriptors() {
  try {
    const all = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay()?.id;
    return all.map((d, idx) => ({
      id: String(d.id),
      label: d.label || `Display ${idx + 1}`,
      bounds: d.bounds,
      scaleFactor: d.scaleFactor,
      rotation: d.rotation,
      primary: d.id === primaryId,
    }));
  } catch (_) {
    return [];
  }
}

const inputBridge = new InputBridge({
  appIsPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  appPath: __dirname,
  getDisplays: getHostDisplayDescriptors,
  dipToScreenPoint: (pt) => screen.dipToScreenPoint(pt),
});

const recipientPillManager = new RecipientPillManager({
  BrowserWindowCtor: BrowserWindow,
  pillHtmlPath: path.join(__dirname, 'backend', 'pill', 'pill.html'),
  preloadPillPath: path.join(__dirname, 'preload_pill.js'),
  applyContentProtection: applyWindowContentProtection,
});

function collectCyberShieldPids() {
  const pids = [process.pid];
  try {
    const metrics = app.getAppMetrics();
    if (Array.isArray(metrics)) {
      for (const m of metrics) {
        if (m && Number.isInteger(m.pid) && m.pid > 0 && !pids.includes(m.pid)) {
          pids.push(m.pid);
        }
      }
    }
  } catch (_) {}
  return pids;
}

function resolvePillWorkArea(displayId = null) {
  try {
    const all = screen.getAllDisplays();
    if (displayId) {
      const cleanId = String(displayId).trim();
      const matched = all.find((d) => String(d.id) === cleanId);
      if (matched && matched.workArea) return matched.workArea;
    }
    const primary = screen.getPrimaryDisplay();
    if (primary && primary.workArea) return primary.workArea;
  } catch (_) {}
  return { x: 0, y: 0, width: 1280, height: 720 };
}

function findActiveRecipientSession() {
  for (const s of remoteSupportManager.sessions.values()) {
    if (s && s.state === 'ACTIVE_VIEW_ONLY' && s.v2Role !== 'helper') {
      return s;
    }
  }
  return null;
}

function showOrUpdateRecipientPill(session, extra = {}) {
  if (!session || session.state !== 'ACTIVE_VIEW_ONLY' || session.v2Role === 'helper') {
    return { ok: false, reason: 'NO_ACTIVE_RECIPIENT_SESSION' };
  }
  const workArea = resolvePillWorkArea(extra.displayId || null);
  const res = recipientPillManager.show(
    {
      helperName: extra.helperName || session.operatorName || 'Remote Helper',
      remoteControlEnabled:
        extra.remoteControlEnabled !== undefined
          ? Boolean(extra.remoteControlEnabled)
          : Boolean(session.remoteControlAllowed),
      controlPaused: Boolean(extra.controlPaused),
      reconnecting: Boolean(extra.reconnecting),
      connectionPathLabel: extra.connectionPathLabel || '',
    },
    workArea
  );
  inputBridge.setExcludePids(collectCyberShieldPids());
  return res;
}

function wireInputBridgeEvents() {
  if (inputBridgeEventsWired) return;
  inputBridgeEventsWired = true;

  inputBridge.on('rate-cap-revoked', (evt) => {
    const revRes = remoteSupportManager.revokeControlForRateCap({
      count: evt?.count || 0,
      limit: evt?.limit || 0,
    });
    if (recipientPillManager.isOpen()) {
      recipientPillManager.update({ remoteControlEnabled: false });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('support:control-state-changed', {
          sessionId: revRes?.sessionId || null,
          remoteControlAllowed: false,
          controlEpoch: revRes?.controlEpoch ?? evt?.controlEpoch ?? null,
          reason: 'RATE_CAP_EXCEEDED',
        });
      } catch (_) {}
    }
  });

  inputBridge.on('control-pause-changed', (evt) => {
    if (recipientPillManager.isOpen()) {
      recipientPillManager.update({ controlPaused: Boolean(evt?.controlPaused) });
    }
    if (evt?.controlPaused) {
      remoteSupportManager.recordSecurityDrop('INPUT_PAUSED_SECURITY_DESKTOP', null, {
        code: evt.pauseReason || 'SECURE_DESKTOP',
        reason: evt.pauseMessage || 'Control paused: Windows security prompt is active',
      });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('support:control-pause-changed', {
          paused: Boolean(evt?.controlPaused),
          reason: evt?.pauseReason || null,
          message: evt?.pauseMessage || null,
        });
      } catch (_) {}
    }
  });

  inputBridge.on('input-dropped', (evt) => {
    remoteSupportManager.recordSecurityDrop('INPUT_BLOCKED', null, {
      code: evt?.reason || 'INPUT_BLOCKED',
      reason: `Helper dropped input (${evt?.reason || 'blocked'})`,
    });
  });

  inputBridge.on('watchdog-triggered', (evt) => {
    remoteSupportManager.recordSecurityDrop('INPUT_WATCHDOG_RELEASE', null, {
      code: evt?.reason || 'HEARTBEAT_TIMEOUT',
      reason: `Watchdog released ${evt?.released || 0} held input(s)`,
    });
  });

  inputBridge.on('helper-crashed', (evt) => {
    remoteSupportManager.recordSecurityDrop('INPUT_HELPER_CRASHED', null, {
      code: 'HELPER_CRASHED',
      reason: `Input helper exited unexpectedly (code=${evt?.code ?? 'null'}, restarts=${evt?.restartCount || 0})`,
    });
  });
}

function sanitizePendingDeepLink(pending) {
  if (!pending) return null;
  return {
    id: pending.id,
    action: pending.action,
    targetView: pending.targetView,
    summary: pending.summary,
    redactedDisplay: pending.redactedDisplay,
    tokenSource: pending.tokenSource,
    hasFragmentSecret: Boolean(pending.hasFragmentSecret),
    source: pending.source,
    receivedAt: pending.receivedAt,
  };
}

function recordRedactedDeepLinkAudit(item) {
  if (!item) return;
  if (!persistenceStore.isReady()) {
    pendingDeepLinkAuditQueued = item;
    return;
  }
  persistenceStore.appendPolicyAudit(item).catch(() => {});
}

function handleIncomingDeepLink(rawUrl, source = 'unknown') {
  const parsed = parseDeepLinkUrl(rawUrl);
  const redactedUrl = redactDeepLinkForAudit(rawUrl, parsed);
  if (!parsed.ok) {
    recordRedactedDeepLinkAudit({
      itemId: 'deep-link',
      status: 'REJECTED',
      actionLabel: 'DEEP_LINK_REJECTED',
      details: { source, redactedUrl, error: parsed.error },
    });
    return { ok: false, error: parsed.error };
  }

  pendingDeepLink = {
    ...parsed,
    source,
    receivedAt: new Date().toISOString(),
  };
  recordRedactedDeepLinkAudit({
    itemId: 'deep-link',
    status: 'ACKNOWLEDGED',
    actionLabel: `DEEP_LINK_RECEIVED: cybershield://${parsed.action}`,
    details: {
      id: parsed.id,
      action: parsed.action,
      source,
      redactedUrl,
      redactedDisplay: parsed.redactedDisplay,
    },
  });

  if (rendererDeepLinkReady && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('app:deep-link-pending', sanitizePendingDeepLink(pendingDeepLink));
    } catch (_) {}
  }
  return { ok: true, id: parsed.id };
}

function registerCyberShieldProtocol() {
  if (process.env.CYBERSHIELD_DISABLE_PROTOCOL_REG === '1') return;
  if (process.argv.some((arg) => String(arg).startsWith('--user-data-dir='))) return;
  try {
    const userData = path.resolve(app.getPath('userData')).toLowerCase();
    const tempRoot = path.resolve(os.tmpdir()).toLowerCase();
    if (userData === tempRoot || userData.startsWith(tempRoot + path.sep)) return;
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('cybershield', process.execPath, [path.resolve(process.argv[1])]);
    } else {
      app.setAsDefaultProtocolClient('cybershield');
    }
  } catch (err) {
    console.warn('[DeepLink] Protocol registration warning:', err.message);
  }
}

if (gotSingleInstanceLock) {
  app.on('second-instance', (_event, commandLine) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
    const rawLink = extractDeepLinkFromArgv(commandLine);
    if (rawLink) {
      handleIncomingDeepLink(rawLink, 'second-instance');
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleIncomingDeepLink(url, 'open-url');
  });
}

function buildStrictCspHeader(outDir = path.join(__dirname, 'out')) {
  let scriptHashes = [];
  try {
    const manifestPath = path.join(outDir, 'csp-hashes.json');
    if (fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (Array.isArray(parsed?.hashes)) {
        scriptHashes = parsed.hashes.filter((h) => /^'sha256-[A-Za-z0-9+/=]+'$/.test(String(h)));
      }
    }
  } catch (_) {}

  const scriptSrc = scriptHashes.length > 0
    ? `'self' app: ${scriptHashes.join(' ')}`
    : `'self' app:`;

  return [
    "default-src 'self' app:",
    `script-src ${scriptSrc}`,
    "style-src 'self' app: 'unsafe-inline'",
    "img-src 'self' data: blob: app:",
    "font-src 'self' data: app:",
    "connect-src 'self' http://127.0.0.1:* http://localhost:*",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function createWindow() {
  const startMinimized = process.argv.includes('--start-minimized');
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: !startMinimized,
    title: 'CyberShield Command Center',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js')
    },
    autoHideMenuBar: true,
  });
  applyWindowContentProtection(mainWindow, 'mainWindow');
  mainWindow.webContents.setWebRTCIPHandlingPolicy(
    resolveWebRtcIpPolicy({ mode: 'idle', privacyRelayOnly: false })
  );

  const updateVisibility = (hidden) => {
    isWindowHidden = Boolean(hidden);
    setPollingPaused(isWindowHidden);
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('window:visibility-changed', { hidden: isWindowHidden });
      }
    } catch (_) {}
  };

  mainWindow.on('minimize', () => updateVisibility(true));
  mainWindow.on('hide', () => updateVisibility(true));
  mainWindow.on('restore', () => updateVisibility(false));
  mainWindow.on('show', () => updateVisibility(false));

  if (startMinimized) {
    setPollingPaused(true);
  }

  // Strict renderer containment: deny popups and block navigation outside app://-/
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!String(targetUrl || '').startsWith('app://-/')) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer] [L${level}] ${message} (${sourceId}:${line})`);
  });

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.error(`[Renderer Load Error] Code ${errorCode}: ${errorDescription} at ${validatedURL}`);
  });

  // Load the Next.js static export using the custom app protocol
  mainWindow.webContents.on('did-finish-load', () => {
    remoteSupportManager.clearInputLocks();
    rendererDeepLinkReady = true;
    if (pendingDeepLink && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('app:deep-link-pending', sanitizePendingDeepLink(pendingDeepLink));
      } catch (_) {}
    }
  });
  mainWindow.loadURL('app://-/');
  
  mainWindow.on('closed', function () {
    remoteSupportManager.clearInputLocks();
    rendererDeepLinkReady = false;
    mainWindow = null;
  });
}

const BLOCKED_SENSITIVE_SUFFIXES = [
  '.env',
  '.env.local',
  'authtoken.json',
  'extension_auth.json',
  'cybershield.db',
  '.mailbox_fallback.key',
  'mailboxes.json'
];

function validateReadableUserFile(filePath, { maxBytes }) {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    return { ok: false, error: 'Invalid file path' };
  }
  const resolvedPath = path.resolve(filePath);
  const lowerResolved = resolvedPath.toLowerCase();
  const baseName = path.basename(lowerResolved);

  try {
    const userDataDir = path.resolve(app.getPath('userData')).toLowerCase();
    if (lowerResolved === userDataDir || lowerResolved.startsWith(userDataDir + path.sep)) {
      return { ok: false, error: 'Access denied: internal CyberShield storage path is protected' };
    }
  } catch (_) {}

  if (BLOCKED_SENSITIVE_SUFFIXES.some((suffix) => baseName === suffix || lowerResolved.endsWith(suffix))) {
    return { ok: false, error: 'Access denied: sensitive configuration or database file cannot be scanned' };
  }

  if (!fs.existsSync(resolvedPath)) {
    return { ok: false, error: 'File not found' };
  }

  let stat;
  try {
    stat = fs.statSync(resolvedPath);
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }

  if (!stat.isFile()) {
    return { ok: false, error: 'Target must be a regular file' };
  }

  if (stat.size > maxBytes) {
    return {
      ok: false,
      error: `File exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB limit)`
    };
  }

  return { ok: true, resolvedPath, size: stat.size };
}

function setupIpc() {
  const prisma = getPrisma();

  const validateSender = (event) => {
    const url = event.senderFrame ? event.senderFrame.url : event.sender.getURL();
    if (!url.startsWith('app://')) {
      throw new Error('Unauthorized IPC sender');
    }
  };

  const validatePillSender = (event) => {
    const pillWebContentsId = recipientPillManager.getWebContentsId();
    if (!pillWebContentsId || !event?.sender || event.sender.id !== pillWebContentsId) {
      throw new Error('Unauthorized Pill IPC sender');
    }
  };

  ipcMain.handle('support-pill:pauseControl', async (event) => {
    validatePillSender(event);
    const session = findActiveRecipientSession();
    if (!session) {
      return { ok: false, error: 'No active recipient session' };
    }
    const res = remoteSupportManager.setControlConsent({
      sessionId: session.sessionId,
      remoteControlAllowed: false,
      allowLocalOwner: true,
    });
    if (res && res.ok) {
      inputBridge.revokeSync(res.controlEpoch);
      recipientPillManager.update({ remoteControlEnabled: false });
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.webContents.send('support:control-state-changed', {
            sessionId: session.sessionId,
            remoteControlAllowed: false,
            controlEpoch: res.controlEpoch,
            reason: 'RECIPIENT_PILL_PAUSE',
          });
          mainWindow.webContents.send('support:pill-action', {
            action: 'pause-control',
            sessionId: session.sessionId,
            controlEpoch: res.controlEpoch,
          });
        } catch (_) {}
      }
    }
    return res;
  });

  ipcMain.handle('support-pill:stopSharing', async (event) => {
    validatePillSender(event);
    const session = findActiveRecipientSession();
    pendingCaptureSelection = null;
    recipientPillManager.hideAndDestroy();

    let stopRes = { ok: true };
    if (session) {
      stopRes = remoteSupportManager.stopSession({
        sessionId: session.sessionId,
        allowLocalOwner: true,
        reason: 'RECIPIENT_PILL_STOP',
      });
    }
    inputBridge.revokeSync((session?.controlEpoch || 0) + 1);
    await inputBridge.shutdown().catch(() => {});

    const netSettings = await getSupportNetworkSettings(persistenceStore).catch(() => ({ privacyRelayOnly: false }));
    applyWebRtcIpPolicy(mainWindow?.webContents, {
      mode: 'idle',
      privacyRelayOnly: Boolean(netSettings.privacyRelayOnly),
    });

    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isVisible()) mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('support:pill-action', {
          action: 'stop-sharing',
          sessionId: session ? session.sessionId : null,
        });
      } catch (_) {}
    }
    return stopRes;
  });

  ipcMain.handle('support-pill:focusMain', async (event) => {
    validatePillSender(event);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
    return { ok: true };
  });

  ipcMain.handle('support:syncRecipientPill', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportSyncPillSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    if (!v.data.active) {
      return recipientPillManager.hideAndDestroy();
    }
    const session =
      (v.data.sessionId && remoteSupportManager.sessions.get(v.data.sessionId)) ||
      findActiveRecipientSession();
    if (!session || session.state !== 'ACTIVE_VIEW_ONLY' || session.v2Role === 'helper') {
      return recipientPillManager.hideAndDestroy();
    }
    return showOrUpdateRecipientPill(session, v.data);
  });

  ipcMain.handle('telemetry:getStats', async (event) => {
    validateSender(event);
    return await getStats();
  });

  ipcMain.handle('system:diagnostics', async (event) => {
    validateSender(event);
    return await runDiagnostics();
  });

  ipcMain.handle('system:extendedInventory', async (event) => {
    validateSender(event);
    return await getExtendedInventory();
  });

  ipcMain.handle('system:remediateSafe', async (event, payload) => {
    validateSender(event);
    const action = typeof payload === 'string' ? payload : payload?.action;
    const res = await executeSafeRemediation(action);
    securityStore.appendAuditLog({
      category: 'REMEDIATION',
      action: String(action || 'UNKNOWN'),
      details: res,
    });
    return res;
  });

  ipcMain.handle('system:selectDirectory', async (event) => {
    validateSender(event);
    const { dialog } = require('electron');
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Folder to Scan',
    });
    if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('system:getHealthMap', async (event) => {
    validateSender(event);
    return await getSystemHealthMap({
      isRendererActive: Boolean(mainWindow && !mainWindow.isDestroyed()),
      isIpcReady: true
    });
  });

  ipcMain.handle('system:getUpdateStatus', async (event) => {
    validateSender(event);
    return await updateManager.getStatus();
  });

  ipcMain.handle('system:getWindowSecurityStatus', async (event) => {
    validateSender(event);
    return getWindowSecurityStatus();
  });

  ipcMain.handle('system:getProcesses', async (event) => {
    validateSender(event);
    return await getProcesses();
  });

  ipcMain.handle('system:getNetworkConnections', async (event) => {
    validateSender(event);
    const conns = await getNetworkConnections();
    const geoLoaded = geoIpIndex.getStatus().loaded;
    if (!geoLoaded) return conns;
    return conns.map((c) => ({
      ...c,
      geo: geoIpIndex.lookup(c.remoteAddress),
    }));
  });

  ipcMain.handle('system:isWindowVisible', async (event) => {
    validateSender(event);
    return { visible: !isWindowHidden };
  });

  // --- Prompt 6: Correlated Alert Engine & Notification Channels ---
  const runAlertEvaluation = async () => {
    const [telemetryStats, diagnostics, connections, adminLists] = await Promise.all([
      getStats().catch(() => null),
      runDiagnostics().catch(() => null),
      getNetworkConnections().catch(() => []),
      listStartupAndTasks().catch(() => ({ startupItems: [], scheduledTasks: [] })),
    ]);
    return await alertEngine.processSnapshot({
      telemetryStats,
      diagnostics,
      connections,
      startupItems: adminLists.startupItems || [],
      scheduledTasks: adminLists.scheduledTasks || [],
    });
  };

  ipcMain.handle('alerts:list', async (event) => {
    validateSender(event);
    return await persistenceStore.listCorrelatedAlerts({ limit: 150 });
  });

  ipcMain.handle('alerts:evaluateNow', async (event) => {
    validateSender(event);
    const outcome = await runAlertEvaluation();
    const alerts = await persistenceStore.listCorrelatedAlerts({ limit: 150 });
    return { ok: true, ...outcome, alerts };
  });

  ipcMain.handle('alerts:acknowledge', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(alertIdSchema, payload);
    if (!v.ok) return v;
    const res = await persistenceStore.acknowledgeCorrelatedAlert(v.data.id);
    if (res.ok) {
      await persistenceStore.appendPolicyAudit({
        itemId: v.data.id,
        status: 'ACKNOWLEDGED',
        actionLabel: 'Acknowledged correlated security alert',
        details: { alertId: v.data.id },
      }).catch(() => {});
    }
    return res;
  });

  ipcMain.handle('alerts:snooze', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(alertSnoozeSchema, payload);
    if (!v.ok) return v;
    const res = await persistenceStore.snoozeCorrelatedAlert(v.data.id, v.data.minutes);
    if (res.ok) {
      await persistenceStore.appendPolicyAudit({
        itemId: v.data.id,
        status: 'SNOOZED',
        actionLabel: `Snoozed correlated alert (${v.data.minutes}m)`,
        details: { alertId: v.data.id, minutes: v.data.minutes },
      }).catch(() => {});
    }
    return res;
  });

  ipcMain.handle('alerts:clear', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(alertIdSchema, payload);
    if (!v.ok) return v;
    return await persistenceStore.clearCorrelatedAlert(v.data.id);
  });

  ipcMain.handle('alerts:clearAcknowledged', async (event) => {
    validateSender(event);
    return await persistenceStore.clearAcknowledgedCorrelatedAlerts();
  });

  ipcMain.handle('alerts:testChannel', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(alertTestSchema, payload);
    if (!v.ok) return v;
    return await alertEngine.testChannel(v.data.channel);
  });

  // --- Prompt 6: Windows Event Log, Startup/Tasks, winget Updater, Local GeoIP ---
  ipcMain.handle('admin:getEventLogs', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(eventLogQuerySchema, payload || {});
    if (!v.ok) return v;
    return await queryEventLogs(v.data);
  });

  ipcMain.handle('admin:listStartupAndTasks', async (event) => {
    validateSender(event);
    return await listStartupAndTasks();
  });

  ipcMain.handle('admin:toggleStartupOrTask', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(startupToggleSchema, payload);
    if (!v.ok) return v;
    return await toggleStartupOrTask(v.data, persistenceStore);
  });

  ipcMain.handle('admin:checkWingetUpdates', async (event) => {
    validateSender(event);
    return await checkWingetUpdates();
  });

  ipcMain.handle('admin:runWingetUpgrade', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(wingetUpgradeSchema, payload);
    if (!v.ok) return v;
    return await runWingetUpgrade(v.data.packageId, persistenceStore);
  });

  ipcMain.handle('geoip:getStatus', async (event) => {
    validateSender(event);
    return geoIpIndex.getStatus();
  });

  ipcMain.handle('geoip:selectCsv', async (event) => {
    validateSender(event);
    const { dialog } = require('electron');
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Local Offline GeoIP CSV Database',
      properties: ['openFile'],
      filters: [{ name: 'GeoIP CSV Files', extensions: ['csv'] }],
    });
    if (picked.canceled || !picked.filePaths?.[0]) {
      return { canceled: true };
    }
    const res = geoIpIndex.loadCsv(picked.filePaths[0]);
    if (res.ok) {
      securityStore.updateSettings({ geoIpCsvPath: res.path });
      await persistenceStore.setSetting('user_settings', securityStore.getSettings()).catch(() => {});
    }
    return res;
  });

  ipcMain.handle('geoip:lookupIp', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(ipLookupSchema, payload);
    if (!v.ok) return v;
    return geoIpIndex.lookup(v.data.ip);
  });

  ipcMain.handle('report:generateWeekly', async (event) => {
    validateSender(event);
    const diag = await runDiagnostics().catch(() => null);
    const outDir = path.join(app.getPath('userData'), 'reports');
    return await generateWeeklyReport({
      persistenceStore,
      prisma,
      diagnostics: diag,
      outputDir: outDir,
    });
  });

  ipcMain.handle('report:revealPdf', async (event, payload) => {
    validateSender(event);
    const rawPath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : '';
    if (!rawPath) return { ok: false, error: 'Missing report path' };
    const reportsRoot = path.resolve(path.join(app.getPath('userData'), 'reports'));
    const resolved = path.resolve(rawPath);
    if (!resolved.startsWith(reportsRoot + path.sep) || !fs.existsSync(resolved)) {
      return { ok: false, error: 'Report file not found inside reports directory' };
    }
    shell.showItemInFolder(resolved);
    return { ok: true };
  });

  ipcMain.handle('vault:getCapability', async (event) => {
    validateSender(event);
    return {
      available: false,
      algorithm: 'argon2id',
      reason:
        'Local Argon2id vault is disabled in this build because Electron v24.21.0 throws ERR_CRYPTO_ARGON2_NOT_SUPPORTED and MSVC C++ build tools are not present for native argon2 bindings. HIBP k-anonymity password breach checking remains active.',
    };
  });

  ipcMain.handle('db:getScans', async (event) => {
    validateSender(event);
    try {
      const scans = await prisma.scannedFileRecord.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50
      });
      return scans;
    } catch (e) {
      console.error(e);
      return [];
    }
  });

  ipcMain.handle('db:addScan', async (event, scan) => {
    validateSender(event);
    if (!scan || typeof scan !== 'object') return { success: false, error: 'Invalid payload' };
    try {
      const res = await prisma.scannedFileRecord.create({
        data: {
          id: String(scan.id || Date.now()),
          name: String(scan.name || 'Unknown'),
          size: String(scan.size || '0'),
          type: String(scan.type || 'Unknown'),
          sha256: String(scan.sha256 || ''),
          entropy: Number(scan.entropy || 0),
          isMalicious: Boolean(scan.isMalicious),
          severity: String(scan.severity || 'UNKNOWN'),
          positives: Number(scan.positives || 0),
          totalEngines: Number(scan.totalEngines || 0),
          verdict: String(scan.verdict || 'Unknown'),
          familyName: scan.familyName ? String(scan.familyName) : null,
          mitreTtp: scan.mitreTtp ? String(scan.mitreTtp) : null,
          quarantined: Boolean(scan.quarantined),
          timestamp: String(scan.timestamp || new Date().toISOString()),
          md5: scan.md5 ? String(scan.md5) : null,
          sha1: scan.sha1 ? String(scan.sha1) : null,
          originalPath: scan.originalPath ? String(scan.originalPath) : null,
          quarantineDate: scan.quarantineDate ? String(scan.quarantineDate) : null,
          engineResults: scan.engineResults ? String(scan.engineResults) : null
        }
      });
      return { success: true, data: res };
    } catch (e) {
      console.error(e);
      return { success: false, error: String(e) };
    }
  });

  ipcMain.handle('db:getTimeline', async (event) => {
    validateSender(event);
    try {
      const events = await prisma.cyberEvent.findMany({
        orderBy: { timestamp: 'desc' },
        take: 50
      });
      return events.map(ev => {
        let parsedEvidence = {};
        if (ev.evidence) {
          try { parsedEvidence = JSON.parse(ev.evidence); } catch (_) {}
        }
        const sev = String(ev.severity || '').toUpperCase();
        const uiType = parsedEvidence.type || (sev === 'CRITICAL' ? 'critical' : sev === 'WARNING' || sev === 'HIGH' ? 'warning' : 'info');
        return {
          ...ev,
          id: parsedEvidence.id || ev.eventId,
          time: parsedEvidence.time || new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          title: parsedEvidence.title || ev.type,
          description: parsedEvidence.description || ev.source,
          type: uiType
        };
      });
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('db:addTimelineEvent', async (event, newEvent) => {
    validateSender(event);
    if (!newEvent || typeof newEvent !== 'object') return { success: false, error: 'Invalid payload' };
    try {
      let agent = await prisma.agent.findFirst();
      if (!agent) {
        agent = await prisma.agent.create({
          data: { hostname: 'localhost', credentialSecret: 'local' }
        });
      }

      const rawType = String(newEvent.type || 'info').toLowerCase();
      const mappedSeverity = newEvent.severity
        ? String(newEvent.severity).toUpperCase()
        : (rawType === 'critical' ? 'CRITICAL' : rawType === 'warning' ? 'WARNING' : 'INFO');

      const serializedEvidence = newEvent.evidence
        ? String(newEvent.evidence)
        : JSON.stringify({
            time: newEvent.time || new Date().toLocaleTimeString(),
            title: newEvent.title || 'System Event',
            description: newEvent.description || '',
            type: rawType,
            structuredData: newEvent.structuredData || null
          });

      const res = await prisma.cyberEvent.create({
        data: {
          eventId: String(newEvent.eventId || newEvent.id || `evt-${crypto.randomUUID()}`),
          deviceId: String(newEvent.deviceId || agent.id),
          organizationId: String(newEvent.organizationId || 'local-org'),
          type: String(newEvent.title || newEvent.type || 'SYSTEM_EVENT'),
          severity: mappedSeverity,
          source: String(newEvent.source || newEvent.provider || 'CyberShield Desktop'),
          processName: newEvent.processName ? String(newEvent.processName) : null,
          commandLine: newEvent.commandLine ? String(newEvent.commandLine) : null,
          fileHash: newEvent.fileHash ? String(newEvent.fileHash) : null,
          networkInfo: newEvent.networkInfo ? String(newEvent.networkInfo) : null,
          evidence: serializedEvidence,
          status: String(newEvent.status || 'OPEN'),
          incidentId: newEvent.incidentId ? String(newEvent.incidentId) : null
        }
      });
      return { success: true, data: res };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  });

  ipcMain.handle('db:getIncidents', async (event) => {
    validateSender(event);
    try {
      const incidents = await prisma.incident.findMany({
        orderBy: { createdAt: 'desc' },
        take: 20
      });
      return incidents;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('db:addIncident', async (event, incident) => {
    validateSender(event);
    if (!incident || typeof incident !== 'object') return { success: false, error: 'Invalid payload' };
    try {
      const res = await prisma.incident.create({
        data: {
          id: incident.id ? String(incident.id) : `inc-${crypto.randomUUID()}`,
          title: String(incident.title || incident.threatName || 'Unknown Incident'),
          severity: String(incident.severity || 'LOW'),
          status: String(incident.status || 'INVESTIGATING'),
          cveTtp: incident.cveTtp ? String(incident.cveTtp) : null,
          targetHost: incident.targetHost ? String(incident.targetHost) : null,
          vector: incident.vector ? String(incident.vector) : null,
          aiSummary: (incident.aiSummary || incident.description)
            ? String(incident.aiSummary || incident.description)
            : null,
          aiSeverity: incident.aiSeverity ? String(incident.aiSeverity) : null,
          aiConfidence: incident.aiConfidence ? String(incident.aiConfidence) : null,
          aiEvidence: incident.aiEvidence ? String(incident.aiEvidence) : null
        }
      });
      await persistenceStore.upsertIncident({
        id: res.id,
        title: res.title,
        severity: res.severity,
        status: res.status,
        stage: 'NEW',
        vector: res.vector,
        targetHost: res.targetHost,
        description: res.aiSummary,
        sourceKind: 'incident',
      }).catch(() => {});
      return { success: true, data: res };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  });

  ipcMain.handle('scanner:hashFile', async (event, filePath) => {
    validateSender(event);
    const vPath = validateIpcPayload(filePathSchema, filePath);
    if (!vPath.ok) return { error: vPath.error };
    const check = validateReadableUserFile(vPath.data, { maxBytes: 250 * 1024 * 1024 });
    if (!check.ok) {
      return { error: check.error };
    }
    const permit = await resourceGovernor.acquireScanPermit();
    if (!permit.acquired) {
      return { error: permit.error || 'Scan deferred: system load limit reached' };
    }
    try {
      return await new Promise((resolve) => {
        try {
          const hash = crypto.createHash('sha256');
          const stream = fs.createReadStream(check.resolvedPath);
          stream.on('data', data => hash.update(data));
          stream.on('end', () => resolve({ hash: hash.digest('hex') }));
          stream.on('error', err => resolve({ error: String(err) }));
        } catch (e) {
          resolve({ error: String(e) });
        }
      });
    } finally {
      permit.release();
    }
  });

  ipcMain.handle('scanner:inspectPe', async (event, filePath) => {
    validateSender(event);
    const vPath = validateIpcPayload(filePathSchema, filePath);
    if (!vPath.ok) return { isPe: false, error: vPath.error };
    const check = validateReadableUserFile(vPath.data, { maxBytes: 100 * 1024 * 1024 });
    if (!check.ok) {
      return { isPe: false, error: check.error };
    }
    const permit = await resourceGovernor.acquireScanPermit();
    if (!permit.acquired) {
      return { isPe: false, error: permit.error || 'Inspection deferred: system load limit reached' };
    }
    try {
      return await analyzePeFile(check.resolvedPath);
    } catch (e) {
      return { isPe: false, error: String(e.message || e) };
    } finally {
      permit.release();
    }
  });

  ipcMain.handle('scanner:inspectContent', async (event, filePath) => {
    validateSender(event);
    const vPath = validateIpcPayload(filePathSchema, filePath);
    if (!vPath.ok) return { ok: false, error: vPath.error };
    const check = validateReadableUserFile(vPath.data, { maxBytes: 25 * 1024 * 1024 });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    const permit = await resourceGovernor.acquireScanPermit();
    if (!permit.acquired) {
      return { ok: false, error: permit.error || 'Content scan deferred by Resource Governor' };
    }
    try {
      return { ok: true, ...analyzeFileContent(check.resolvedPath) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    } finally {
      permit.release();
    }
  });

  ipcMain.handle('scanner:scanDirectory', async (event, payload) => {
    validateSender(event);
    const vDir = validateIpcPayload(dirScanSchema, payload);
    if (!vDir.ok) {
      return { ok: false, error: vDir.error };
    }
    const dirPath = vDir.data.dirPath;
    const resolvedDir = path.resolve(dirPath);
    try {
      const userDataDir = path.resolve(app.getPath('userData')).toLowerCase();
      if (resolvedDir.toLowerCase().startsWith(userDataDir)) {
        return { ok: false, error: 'Refusing to scan protected internal CyberShield storage' };
      }
    } catch (_) {}
    const permit = await resourceGovernor.acquireScanPermit();
    if (!permit.acquired) {
      return { ok: false, error: permit.error || 'Directory scan deferred by Resource Governor' };
    }
    try {
      const allowlistEntries = await persistenceStore.listAllowlistEntries({ activeOnly: true }).catch(() => []);
      return scanDirectory(resolvedDir, {
        maxFiles: Math.min(100, Math.max(1, Number(payload?.maxFiles) || 60)),
        validatePathFn: validateReadableUserFile,
        allowlistEntries,
      });
    } finally {
      permit.release();
    }
  });

  ipcMain.handle('scanner:quarantineFile', async (event, payload) => {
    validateSender(event);
    const filePath = typeof payload === 'string' ? payload : payload?.filePath;
    const check = validateReadableUserFile(filePath, { maxBytes: 50 * 1024 * 1024 });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    const res = quarantineVault.quarantineFile(check.resolvedPath, payload?.reason || 'User manual quarantine');
    securityStore.appendAuditLog({
      category: 'QUARANTINE',
      action: 'FILE_QUARANTINED',
      details: { ok: res.ok, fileName: path.basename(check.resolvedPath) },
    });
    return res;
  });

  ipcMain.handle('scanner:listQuarantine', async (event) => {
    validateSender(event);
    return quarantineVault.listQuarantined();
  });

  ipcMain.handle('scanner:restoreQuarantine', async (event, id) => {
    validateSender(event);
    const res = quarantineVault.restoreFile(String(id || ''));
    securityStore.appendAuditLog({
      category: 'QUARANTINE',
      action: 'FILE_RESTORED',
      details: { id, ok: res.ok },
    });
    return res;
  });

  ipcMain.handle('scanner:deleteQuarantine', async (event, id) => {
    validateSender(event);
    const res = quarantineVault.deleteQuarantined(String(id || ''));
    securityStore.appendAuditLog({
      category: 'QUARANTINE',
      action: 'FILE_DELETED',
      details: { id, ok: res.ok },
    });
    return res;
  });

  ipcMain.handle('scanner:vtLookup', async (event, payload) => {
    validateSender(event);
    const sha256 = typeof payload === 'string' ? payload : payload?.sha256;
    const apiKey = payload?.apiKey || securityStore.getDecryptedApiKey('virustotal');
    return await lookupVirusTotalHash(sha256, apiKey);
  });

  // --- SECURITY TOOLKIT & SETTINGS IPC HANDLERS ---
  ipcMain.handle('security:networkAudit', async (event) => {
    validateSender(event);
    return await auditNetworkSecurity();
  });

  ipcMain.handle('security:hibpCheck', async (event, payload) => {
    validateSender(event);
    const pwd = typeof payload === 'string' ? payload : payload?.password;
    return await checkPasswordHibp(pwd);
  });

  ipcMain.handle('security:explainAlert', async (event, payload) => {
    validateSender(event);
    const provider = payload?.provider === 'openai' ? 'openai' : 'gemini';
    const apiKey = payload?.apiKey || securityStore.getDecryptedApiKey(provider);
    return await explainAlertWithAi({ alert: payload?.alert || payload, apiKey, provider });
  });

  ipcMain.handle('settings:saveApiKey', async (event, payload) => {
    validateSender(event);
    return securityStore.saveApiKey(payload?.provider, payload?.apiKey);
  });

  ipcMain.handle('settings:getApiKeysSummary', async (event) => {
    validateSender(event);
    return {
      ...securityStore.getApiKeysSummary(),
      tlsKeyProtection: fleetManager.getTlsKeyProtection(),
    };
  });

  ipcMain.handle('settings:getKeyStorageStatus', async (event) => {
    validateSender(event);
    const summary = securityStore.getApiKeysSummary();
    return {
      apiKeystore: {
        keychainAvailable: Boolean(summary.keychainAvailable),
        storageMode: summary.keychainAvailable ? 'safeStorage' : 'aes-256-gcm-fallback',
        detail: summary.keychainAvailable
          ? 'Encrypted via OS safeStorage (DPAPI)'
          : 'OS safeStorage unavailable — encrypted via per-install fallback key (unprotected against same-user malware)',
      },
      tlsKey: fleetManager.getTlsKeyProtection(),
    };
  });

  ipcMain.handle('settings:getSettings', async (event) => {
    validateSender(event);
    return securityStore.getSettings();
  });

  ipcMain.handle('settings:updateSettings', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(userSettingsSchema, payload || {});
    if (!v.ok) return { ok: false, error: v.error };
    return securityStore.updateSettings(v.data);
  });

  ipcMain.handle('settings:getLabsFlags', async (event) => {
    validateSender(event);
    return {
      ok: true,
      computePoolEnabled: labsComputePoolEnabled,
    };
  });

  ipcMain.handle('settings:setLabsFlags', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(labsFlagsUpdateSchema, payload);
    if (!v.ok) return { ok: false, error: v.error };
    return await applyLabsComputeToggle({
      persistenceStore,
      computePoolManager,
      enabled: v.data.computePoolEnabled,
      onChanged: (flags) => {
        labsComputePoolEnabled = flags.computePoolEnabled;
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.webContents.send('settings:labs-changed', flags);
          } catch (_) {}
        }
      },
    });
  });

  ipcMain.handle('settings:getAuditLogs', async (event, limit) => {
    validateSender(event);
    return securityStore.getAuditLogs(limit);
  });

  ipcMain.handle('settings:exportBackup', async (event) => {
    validateSender(event);
    return securityStore.exportConfigBackup();
  });

  ipcMain.handle('settings:restoreBackup', async (event, payload) => {
    validateSender(event);
    return securityStore.restoreConfigBackup(payload);
  });

  ipcMain.handle('governor:getStats', async (event) => {
    validateSender(event);
    return resourceGovernor.getStatus();
  });

  ipcMain.handle('governor:setThreshold', async (event, threshold) => {
    validateSender(event);
    return resourceGovernor.setCpuThreshold(threshold);
  });

  ipcMain.handle('governor:setMode', async (event, mode) => {
    validateSender(event);
    return resourceGovernor.setMode(mode);
  });

  ipcMain.handle('governor:updatePreferences', async (event, prefs) => {
    validateSender(event);
    return resourceGovernor.updatePreferences(prefs);
  });

  ipcMain.handle('extension:getToken', async (event) => {
    validateSender(event);
    return { token: extensionBridge.getToken(), port: extensionBridge.port };
  });

  // --- MULTI-DEVICE FLEET IPC HANDLERS (OPT-IN LAN RECEIVER) ---
  ipcMain.handle('fleet:getStatus', async (event) => {
    validateSender(event);
    return await fleetManager.getStatus();
  });

  ipcMain.handle('fleet:startListener', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(fleetStartListenerSchema, payload || {});
    if (!v.ok) {
      return { success: false, running: false, error: v.error };
    }
    if (v.data?.idleAutoOffMinutes) {
      const cfg = fleetManager.setIdleAutoOffMinutes(v.data.idleAutoOffMinutes);
      await persistenceStore.setSetting('fleet_idle_auto_off_minutes', cfg.idleAutoOffMinutes).catch(() => {});
    }
    return await fleetManager.startListener(v.data || {});
  });

  ipcMain.handle('fleet:stopListener', async (event) => {
    validateSender(event);
    return await fleetManager.stopListener('manual_stop');
  });

  ipcMain.handle('fleet:setListener', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(fleetSetListenerSchema, payload);
    if (!v.ok) {
      return { success: false, running: false, error: v.error };
    }
    if (v.data.idleAutoOffMinutes) {
      const cfg = fleetManager.setIdleAutoOffMinutes(v.data.idleAutoOffMinutes);
      await persistenceStore.setSetting('fleet_idle_auto_off_minutes', cfg.idleAutoOffMinutes).catch(() => {});
    }
    return v.data.enabled
      ? await fleetManager.startListener({ port: v.data.port, host: v.data.host })
      : await fleetManager.stopListener('manual_stop');
  });

  ipcMain.handle('fleet:setIdleAutoOff', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(fleetIdleConfigSchema, payload);
    if (!v.ok) {
      return { ok: false, error: v.error };
    }
    const res = fleetManager.setIdleAutoOffMinutes(v.data.minutes);
    await persistenceStore.setSetting('fleet_idle_auto_off_minutes', res.idleAutoOffMinutes).catch(() => {});
    return res;
  });

  ipcMain.handle('fleet:listDevices', async (event) => {
    validateSender(event);
    return await fleetManager.listDevices();
  });

  ipcMain.handle('fleet:generateEnrollmentCode', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(fleetGenerateCodeSchema, payload || {});
    if (!v.ok) {
      return { error: v.error };
    }
    return fleetManager.generateEnrollmentCode(v.data || {});
  });

  ipcMain.handle('fleet:revokeDevice', async (event, deviceId) => {
    validateSender(event);
    return await fleetManager.revokeDevice(deviceId);
  });

  ipcMain.handle('fleet:requestDiagnostics', async (event, payload) => {
    validateSender(event);
    return await fleetManager.requestRemoteDiagnostics({
      deviceId: payload?.deviceId || payload,
      action: payload?.action || 'COLLECT_SYSTEM_DIAGNOSTICS',
      requestedBy: 'local-owner'
    });
  });

  ipcMain.handle('fleet:getDeviceDiagnostics', async (event, payload) => {
    validateSender(event);
    const deviceId = typeof payload === 'string' ? payload : payload?.deviceId;
    return await fleetManager.getDeviceDiagnostics(deviceId);
  });

  // --- ATTENDED CONSENT-BASED REMOTE SUPPORT IPC HANDLERS ---
  ipcMain.handle('support:getCaptureSources', async (event) => {
    validateSender(event);
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 }
      });
      return sources.map((s) => ({
        id: s.id,
        name: s.name,
        display_id: s.display_id ? String(s.display_id) : '',
        thumbnailDataUrl: s.thumbnail ? s.thumbnail.toDataURL() : ''
      }));
    } catch (err) {
      console.error('support:getCaptureSources error:', err);
      return [];
    }
  });

  ipcMain.handle('support:selectCaptureSource', async (event, payload) => {
    validateSender(event);
    const sourceId = typeof payload === 'string' ? payload.trim() : String(payload?.sourceId || '').trim();
    if (!sourceId) {
      pendingCaptureSelection = null;
      return { ok: false, error: 'Screen/window source ID is required' };
    }
    pendingCaptureSelection = {
      sourceId,
      expiresAt: Date.now() + 15000
    };
    return { ok: true };
  });

  ipcMain.handle('support:createInvite', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportCreateInviteSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    const res = remoteSupportManager.createInvite(v.data);
    if (res && res.ok) {
      res.tlsFingerprint = fleetManager.getTlsFingerprint();
    }
    return res;
  });

  ipcMain.handle('support:setControlConsent', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportControlConsentSchema, payload);
    if (!v.ok) return v;

    if (v.data.remoteControlAllowed) {
      inputBridge.setExcludePids(collectCyberShieldPids());

      const startRes = await inputBridge.start();
      if (!startRes.ok) {
        const sessionObj = remoteSupportManager.sessions.get(v.data.sessionId) || {
          sessionId: v.data.sessionId,
          operatorName: 'Helper',
          targetName: null,
          state: 'ACTIVE_VIEW_ONLY',
          viewOnly: true,
          remoteControlAllowed: false,
        };
        remoteSupportManager.recordAudit('INPUT_HELPER_INTEGRITY_FAILED', sessionObj, {
          reason: `${startRes.code}: ${startRes.error}`,
        });
        return {
          ok: false,
          status: 403,
          code: startRes.code || 'HELPER_INTEGRITY_FAILED',
          error: 'Remote control is unavailable because the local input helper failed integrity verification.',
        };
      }
    }

    const res = remoteSupportManager.setControlConsent({
      ...v.data,
      allowLocalOwner: true,
    });
    if (res && res.ok && res.remoteControlAllowed) {
      inputBridge.setEpoch(res.controlEpoch);
    }
    if (res && res.ok && recipientPillManager.isOpen()) {
      recipientPillManager.update({ remoteControlEnabled: Boolean(res.remoteControlAllowed) });
    }
    return res;
  });

  ipcMain.handle('support:setInputLock', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportInputLockSchema, payload);
    if (!v.ok) return v;
    return remoteSupportManager.setInputLock(v.data);
  });

  ipcMain.handle('support:getInputBridgeStatus', async (event) => {
    validateSender(event);
    const paths = resolveInputHelperPaths({
      appIsPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: __dirname,
    });
    const integrity = verifyInputHelperIntegrity(paths);
    return {
      ok: true,
      ...inputBridge.getState(),
      integrity: {
        ok: Boolean(integrity.ok),
        code: integrity.code || null,
        sha256: integrity.sha256 || null,
      },
    };
  });

  ipcMain.handle('support:getDisplays', async (event) => {
    validateSender(event);
    return getHostDisplayDescriptors();
  });

  ipcMain.handle('support:injectInput', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportInjectInputSchema, payload);
    if (!v.ok) {
      return { ok: false, dropped: true, reason: 'INVALID_PAYLOAD', error: v.error };
    }
    const norm = normalizeInputPayloadToV3(v.data);
    if (!norm.ok) {
      return { ok: false, dropped: true, reason: 'INVALID_PAYLOAD', error: norm.error };
    }

    const targetSessionId =
      norm.sessionId ||
      Array.from(remoteSupportManager.sessions.values()).find(
        (s) => s && s.state === 'ACTIVE_VIEW_ONLY' && s.remoteControlAllowed
      )?.sessionId ||
      '';

    const gate = remoteSupportManager.canInjectInput({
      sessionId: targetSessionId,
      targetToken: norm.targetToken || undefined,
      controlEpoch: norm.controlEpoch,
    });
    if (!gate.allowed) {
      if (gate.code === 'STALE_CONTROL_EPOCH' || gate.code === 'INPUT_LOCKED_FOR_CONSENT_DIALOG') {
        remoteSupportManager.recordSecurityDrop('INPUT_BLOCKED', gate.session, {
          code: gate.code,
          reason: gate.reason,
        });
      }
      return {
        ok: false,
        status: 403,
        dropped: true,
        reason: gate.code || 'INPUT_BLOCKED',
        error: gate.reason || 'Input injection blocked',
      };
    }

    if (process.platform !== 'win32') {
      return { ok: false, error: 'Remote input injection requires Windows desktop host' };
    }

    const displays = getHostDisplayDescriptors();
    const windowStates = BrowserWindow.getAllWindows()
      .filter((w) => !w.isDestroyed() && w.isVisible())
      .map((w) => ({ bounds: w.getBounds(), focused: w.isFocused() }));
    const pillBounds = recipientPillManager.getBounds();
    if (pillBounds) {
      windowStates.push({ bounds: pillBounds, focused: false });
    }

    for (const v3Op of norm.ops) {
      let mapped = null;
      if (v3Op.x !== undefined && v3Op.y !== undefined) {
        mapped = mapNormalizedToPhysicalPoint({
          displayId: v3Op.d,
          x: v3Op.x,
          y: v3Op.y,
          displays,
          dipToScreenPoint: (pt) => screen.dipToScreenPoint(pt),
        });
        if (!mapped.ok) {
          return {
            ok: false,
            status: 400,
            dropped: true,
            reason: mapped.code || 'INVALID_DISPLAY',
            error: mapped.error,
          };
        }
      }

      const targetCheck = isInputTargetingCyberShield({
        kind: v3Op.op,
        screenX: mapped ? mapped.dipPoint.x : undefined,
        screenY: mapped ? mapped.dipPoint.y : undefined,
        windowStates,
        marginPx: 4,
      });
      if (targetCheck.blocked) {
        remoteSupportManager.recordSecurityDrop('INPUT_BLOCKED', gate.session, {
          code: targetCheck.reason,
          reason: `Dropped ${v3Op.op} input targeting CyberShield window bounds/focus`,
        });
        return {
          ok: false,
          status: 403,
          dropped: true,
          reason: targetCheck.reason,
          error: 'Remote input cannot interact with CyberShield windows',
        };
      }

      const bridgedOp = mapped
        ? { ...v3Op, px: mapped.px, py: mapped.py }
        : v3Op;
      const dispRes = inputBridge.dispatchInput(bridgedOp);
      if (!dispRes.ok) {
        return {
          ok: false,
          status: 403,
          dropped: true,
          autoRevoked: Boolean(dispRes.autoRevoked),
          reason: dispRes.reason || 'INPUT_BLOCKED',
          error: dispRes.error || dispRes.reason || 'Input dispatch failed',
        };
      }
    }

    return { ok: true };
  });

  ipcMain.handle('support:pickSavePath', async (event, payload) => {
    validateSender(event);
    const { dialog } = require('electron');
    const cleanName = path.basename(String(payload?.fileName || 'received-file.bin')).replace(/[<>:"/\\|?*]/g, '_');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Choose Safe Destination for Received File',
      defaultPath: cleanName,
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    return { canceled: false, savePath: result.filePath };
  });

  ipcMain.handle('support:writeAndScanReceivedFile', async (event, payload) => {
    validateSender(event);
    const savePath = typeof payload?.savePath === 'string' ? path.resolve(payload.savePath) : '';
    if (!savePath) return { ok: false, error: 'Save path is required' };
    try {
      const userDataDir = path.resolve(app.getPath('userData')).toLowerCase();
      if (savePath.toLowerCase().startsWith(userDataDir)) {
        return { ok: false, error: 'Refusing to write transferred file inside CyberShield internal userData directory' };
      }
    } catch (_) {}

    const base64 = typeof payload?.bytesBase64 === 'string' ? payload.bytesBase64 : '';
    const buf = Buffer.from(base64, 'base64');
    const maxBytes = (Number(payload?.maxTransferMb) || securityStore.getSettings().maxTransferMb || 50) * 1024 * 1024;
    if (buf.length > maxBytes) {
      return { ok: false, error: `Transferred payload exceeds configured ${Math.round(maxBytes / (1024 * 1024))} MB limit` };
    }

    const actualSha256 = sha256HexBuffer(buf);
    const expectedSha256 = String(payload?.expectedSha256 || '').trim().toLowerCase();
    if (!expectedSha256 || actualSha256 !== expectedSha256) {
      return {
        ok: false,
        actualSha256,
        expectedSha256,
        error: 'SHA-256 verification failed: refusing to write corrupted file',
      };
    }

    fs.writeFileSync(savePath, buf);
    const dangerous = isDangerousFilename(savePath);
    const [peInfo, contentInfo] = await Promise.all([
      analyzePeFile(savePath).catch(() => null),
      Promise.resolve().then(() => analyzeFileContent(savePath)).catch(() => null),
    ]);

    await persistenceStore.appendPolicyAudit({
      itemId: `support-xfer-${actualSha256.slice(0, 12)}`,
      status: dangerous || (peInfo?.classification === 'SUSPICIOUS_PE') || (contentInfo?.yaraMatches?.length > 0) ? 'QUARANTINE_QUEUED' : 'ACKNOWLEDGED',
      actionLabel: `Received & scanned remote support file (${path.basename(savePath)})`,
      details: { savePath, sha256: actualSha256, dangerousExtension: dangerous, peClass: peInfo?.classification || 'NON_PE' },
    }).catch(() => {});

    return {
      ok: true,
      savePath,
      sha256: actualSha256,
      sizeBytes: buf.length,
      dangerousExtension: dangerous,
      peInfo,
      contentInfo,
    };
  });

  ipcMain.handle('support:revealInFolder', async (event, payload) => {
    validateSender(event);
    const target = typeof payload === 'string' ? payload : payload?.filePath;
    if (!target || typeof target !== 'string') return { ok: false, error: 'Missing path' };
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) return { ok: false, error: 'File does not exist' };
    if (isDangerousFilename(resolved) && !payload?.allowDangerousReveal) {
      return { ok: false, blockedDangerous: true, error: 'Dangerous executable extension blocked from quick-open. Inspect or quarantine first.' };
    }
    shell.showItemInFolder(resolved);
    return { ok: true };
  });

  ipcMain.handle('support:exportPdfReport', async (event, payload) => {
    validateSender(event);
    const { dialog } = require('electron');
    const [sessions, auditRows, integrity] = await Promise.all([
      persistenceStore.listRemoteSupportSessions(50),
      persistenceStore.listRemoteSupportAudit(100),
      persistenceStore.verifyAuditIntegrity(),
    ]);
    const pick = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Remote Support Audit Report (PDF)',
      defaultPath: `cybershield-support-report-${new Date().toISOString().slice(0, 10)}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };

    const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Segoe UI,sans-serif;padding:28px;color:#0f172a;font-size:12px}
      h1{font-size:18px;margin-bottom:4px} .meta{color:#475569;margin-bottom:16px}
      table{width:100%;border-collapse:collapse;margin-top:12px} th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;font-size:10px}
      th{background:#f1f5f9} code{font-family:Consolas,monospace;font-size:9px}
    </style></head><body>
      <h1>CyberShield Remote Support Session & Audit Report</h1>
      <div class="meta">Generated: ${esc(new Date().toISOString())} · Sessions: ${sessions.length} · Audit Hash Chain Valid: <strong>${integrity.valid ? 'VERIFIED' : 'TAMPER DETECTED'}</strong></div>
      <h2>Sessions (${sessions.length})</h2>
      <table><thead><tr><th>Session</th><th>Operator</th><th>Target</th><th>State</th><th>Scope</th><th>Created</th></tr></thead><tbody>
      ${sessions.map((s) => `<tr><td><code>${esc(s.sessionId.slice(0, 12))}</code></td><td>${esc(s.operatorName)}</td><td>${esc(s.targetName || '—')}</td><td>${esc(s.state)}</td><td>${s.remoteControlAllowed ? 'View + Input' : 'View-Only'}</td><td>${esc(s.createdAt)}</td></tr>`).join('')}
      </tbody></table>
      <h2>Tamper-Evident Audit Chain (${auditRows.length} entries)</h2>
      <table><thead><tr><th>Seq</th><th>Event</th><th>Session</th><th>Time</th><th>Row SHA-256 Hash</th></tr></thead><tbody>
      ${auditRows.map((a) => `<tr><td>${a.seq}</td><td>${esc(a.event)}</td><td><code>${esc(a.sessionId.slice(0, 10))}</code></td><td>${esc(a.timestamp)}</td><td><code>${esc(a.rowHash)}</code></td></tr>`).join('')}
      </tbody></table>
    </body></html>`;

    const pdfWin = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
    });
    applyWindowContentProtection(pdfWin, 'support-pdf-export');
    try {
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdfBuf = await pdfWin.webContents.printToPDF({ printBackground: true });
      fs.writeFileSync(pick.filePath, pdfBuf);
      return { ok: true, filePath: pick.filePath };
    } finally {
      if (!pdfWin.isDestroyed()) pdfWin.destroy();
    }
  });

  ipcMain.handle('security:getIceConfig', async (event) => {
    validateSender(event);
    return securityStore.getIceServersConfig();
  });

  ipcMain.handle('support:inspectInvite', async (event, payload) => {
    validateSender(event);
    return remoteSupportManager.inspectInvite(payload || {});
  });

  ipcMain.handle('support:approveSession', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportApproveSessionSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    const res = remoteSupportManager.approveSession(v.data);
    if (res && res.ok) {
      const session = remoteSupportManager.sessions.get(res.sessionId);
      showOrUpdateRecipientPill(session);
    }
    return res;
  });

  ipcMain.handle('support:getSessionState', async (event, payload) => {
    validateSender(event);
    return remoteSupportManager.getSessionState(payload || {});
  });

  ipcMain.handle('support:postSignal', async (event, payload) => {
    validateSender(event);
    return remoteSupportManager.postSignal(payload || {});
  });

  ipcMain.handle('support:pollSignals', async (event, payload) => {
    validateSender(event);
    return remoteSupportManager.pollSignals(payload || {});
  });

  ipcMain.handle('support:stopSession', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportStopSessionSchema, payload);
    if (!v.ok) return v;
    pendingCaptureSelection = null;
    const stopRes = remoteSupportManager.stopSession({
      ...v.data,
      allowLocalOwner: true
    });
    if (!findActiveRecipientSession()) {
      recipientPillManager.hideAndDestroy();
    }
    if (!remoteSupportManager.hasActiveSession()) {
      await inputBridge.shutdown().catch(() => {});
      const netSettings = await getSupportNetworkSettings(persistenceStore).catch(() => ({ privacyRelayOnly: false }));
      applyWebRtcIpPolicy(mainWindow?.webContents, {
        mode: 'idle',
        privacyRelayOnly: Boolean(netSettings.privacyRelayOnly),
      });
    }
    return stopRes;
  });

  ipcMain.handle('support:getHistory', async (event) => {
    validateSender(event);
    return remoteSupportManager.getAuditHistory();
  });

  ipcMain.handle('support:createV2Invite', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportCreateV2InviteSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    const data = { ...v.data };
    const netSettings = await getSupportNetworkSettings(persistenceStore).catch(() => ({
      privacyRelayOnly: false,
      relayUrl: '',
    }));
    const hideLan = Boolean(data.privacyMode || netSettings.privacyRelayOnly);
    if (!hideLan && (!data.lanCandidates || data.lanCandidates.length === 0)) {
      const fleetStatus = typeof fleetManager.getStatus === 'function' ? await fleetManager.getStatus() : null;
      if (fleetStatus && fleetStatus.running) {
        const lanIps =
          Array.isArray(fleetStatus.hostAddresses) && fleetStatus.hostAddresses.length > 0
            ? fleetStatus.hostAddresses
            : fleetStatus.boundHost
              ? [fleetStatus.boundHost]
              : [];
        if (lanIps.length > 0) {
          data.lanCandidates = lanIps.slice(0, 4).map((ip) => ({
            ip,
            port: fleetStatus.port || 18495,
          }));
        }
      }
    }
    if (!hideLan && !data.certFp && typeof fleetManager.getTlsFingerprint === 'function') {
      data.certFp = fleetManager.getTlsFingerprint() || null;
    }
    const res = await remoteSupportManager.createCrossNetworkInvite(data);
    if (res && res.ok) {
      const applied = applyWebRtcIpPolicy(mainWindow?.webContents, {
        mode: res.privacyRelayOnly ? 'privacy_relay' : (res.transport === 'lan' ? 'lan' : 'internet'),
        privacyRelayOnly: Boolean(res.privacyRelayOnly),
      });
      res.webrtcIpPolicy = applied.policy;
    }
    return res;
  });

  ipcMain.handle('support:joinV2Invite', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportJoinV2Schema, payload);
    if (!v.ok) return { ...v, status: 400 };
    const res = await remoteSupportManager.joinCrossNetworkInvite(v.data);
    if (res && res.ok) {
      const applied = applyWebRtcIpPolicy(mainWindow?.webContents, {
        mode: res.privacyRelayOnly ? 'privacy_relay' : (res.transport === 'lan' ? 'lan' : 'internet'),
        privacyRelayOnly: Boolean(res.privacyRelayOnly),
      });
      res.webrtcIpPolicy = applied.policy;
    }
    return res;
  });

  ipcMain.handle('support:beginChannelBinding', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportChannelHelloSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.beginChannelBinding(v.data);
  });

  ipcMain.handle('support:processPeerHello', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportChannelAuthSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.processPeerHello(v.data);
  });

  ipcMain.handle('support:processPeerHelloAuth', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportChannelAuthSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.processPeerHelloAuth(v.data);
  });

  ipcMain.handle('support:sendV2Signal', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportSignalV2Schema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.sendSignalingMessage(v.data);
  });

  ipcMain.handle('support:pollV2Messages', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportSessionIdOnlySchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.pollV2Messages(v.data);
  });

  ipcMain.handle('support:fetchV2Turn', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportSessionIdOnlySchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.fetchSessionTurnCredentials(v.data);
  });

  ipcMain.handle('support:updateIcePath', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportUpdateIcePathSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.updateIcePath(v.data);
  });

  ipcMain.handle('support:resumeV2Signaling', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportSessionIdOnlySchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.resumeV2Signaling(v.data);
  });

  ipcMain.handle('support:releaseAllInput', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportReleaseAllInputSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return inputBridge.releaseAll(v.data.reason);
  });

  ipcMain.handle('support:recordReconnectEvent', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportReconnectEventSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.recordReconnectOutcome(v.data);
  });

  ipcMain.handle('support:readClipboardText', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportClipboardReadSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    const raw = typeof clipboard?.readText === 'function' ? String(clipboard.readText() || '') : '';
    if (raw.trim().length === 0) {
      return { ok: true, empty: true, text: '', charCount: 0, truncated: false, sha256Prefix: null };
    }
    const truncated = raw.length > 16384;
    const text = truncated ? raw.slice(0, 16384) : raw;
    const sha256Prefix = sha256HexBuffer(Buffer.from(text, 'utf8')).slice(0, 12);
    return {
      ok: true,
      empty: false,
      text,
      charCount: text.length,
      truncated,
      sha256Prefix,
    };
  });

  ipcMain.handle('support:writeClipboardText', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportClipboardWriteSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    if (typeof clipboard?.writeText !== 'function') {
      return { ok: false, status: 503, error: 'System clipboard unavailable' };
    }
    clipboard.writeText(v.data.text);
    const sha256Prefix = sha256HexBuffer(Buffer.from(v.data.text, 'utf8')).slice(0, 12);
    return {
      ok: true,
      charCount: v.data.text.length,
      sha256Prefix,
    };
  });

  ipcMain.handle('support:recordClipboardAudit', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportClipboardAuditSchema, payload);
    if (!v.ok) return { ...v, status: 400 };
    return remoteSupportManager.recordClipboardAudit(v.data);
  });

  ipcMain.handle('support:getNetworkSettings', async (event) => {
    validateSender(event);
    const settings = await getSupportNetworkSettings(persistenceStore);
    return { ok: true, ...settings };
  });

  ipcMain.handle('support:setNetworkSettings', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportNetworkSettingsSchema, payload || {});
    if (!v.ok) return { ...v, status: 400 };
    const saved = await saveSupportNetworkSettings(persistenceStore, v.data);
    if (!saved.ok) return { ...saved, status: 400 };
    const mode = !remoteSupportManager.hasActiveSession() ? 'idle' : (saved.privacyRelayOnly ? 'privacy_relay' : 'internet');
    const applied = applyWebRtcIpPolicy(mainWindow?.webContents, {
      mode,
      privacyRelayOnly: saved.privacyRelayOnly,
    });
    return {
      ok: true,
      ...saved,
      effectiveIpPolicy: applied.policy,
    };
  });

  ipcMain.handle('support:setWebRtcPolicy', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportWebRtcPolicySchema, payload || {});
    if (!v.ok) return { ...v, status: 400 };
    const netSettings = await getSupportNetworkSettings(persistenceStore);
    const privacyRelayOnly =
      v.data.privacyRelayOnly !== undefined ? Boolean(v.data.privacyRelayOnly) : Boolean(netSettings.privacyRelayOnly);
    return applyWebRtcIpPolicy(mainWindow?.webContents, {
      mode: v.data.mode,
      privacyRelayOnly,
    });
  });

  ipcMain.handle('support:testRelayHealth', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(supportTestRelaySchema, payload || {});
    if (!v.ok) return { ...v, status: 400 };
    const netSettings = await getSupportNetworkSettings(persistenceStore);
    const targetUrl = v.data.relayUrl !== undefined ? v.data.relayUrl : netSettings.relayUrl;
    return testRelayHealth(targetUrl, {
      relayEnabled: netSettings.relayEnabled,
    });
  });

  ipcMain.handle('support:remoteRequest', async (event, payload) => {
    validateSender(event);
    const vReq = validateIpcPayload(remoteSupportRequestSchema, payload || {});
    if (!vReq.ok) {
      return { ok: false, status: 400, data: { ok: false, error: vReq.error } };
    }

    const isPrivateOrLoopbackHost = (hostname) => {
      if (!hostname || typeof hostname !== 'string') return false;
      const lower = hostname.trim().toLowerCase();
      if (lower === 'localhost') return true;
      const m = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
      if (!m) return false;
      const octets = m.slice(1).map((n) => Number(n));
      if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
      const [a, b] = octets;
      if (a === 127) return true; // 127.0.0.0/8 loopback
      if (a === 10) return true; // 10.0.0.0/8 private
      if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
      if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
      if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
      return false;
    };

    let targetUrl;
    try {
      targetUrl = new URL(String(payload?.baseUrl || '').trim());
    } catch (_) {
      return { ok: false, status: 400, data: { ok: false, error: 'Invalid baseUrl for LAN support relay' } };
    }

    if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
      return { ok: false, status: 400, data: { ok: false, error: 'Only HTTP/HTTPS targets are allowed' } };
    }

    if (!isPrivateOrLoopbackHost(targetUrl.hostname)) {
      return {
        ok: false,
        status: 403,
        data: { ok: false, error: 'Access denied: remote support relay permits localhost or RFC 1918 LAN addresses only' }
      };
    }

    const endpoint = String(payload?.endpoint || '').trim();
    if (!endpoint.startsWith('/api/support/') || endpoint.includes('..') || endpoint.includes('\\')) {
      return {
        ok: false,
        status: 400,
        data: { ok: false, error: 'Invalid remote support endpoint path' }
      };
    }

    const method = String(payload?.method || 'POST').toUpperCase();
    if (method !== 'POST' && method !== 'GET') {
      return { ok: false, status: 400, data: { ok: false, error: 'Unsupported HTTP method' } };
    }

    const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
    const jsonBody = method === 'POST' ? JSON.stringify(payload?.body || {}) : '';
    if (Buffer.byteLength(jsonBody, 'utf8') > 64 * 1024) {
      return { ok: false, status: 413, data: { ok: false, error: 'Request payload exceeds 64 KB limit' } };
    }

    const transport = targetUrl.protocol === 'https:' ? https : http;
    const isHttps = targetUrl.protocol === 'https:';
    const pinnedFp = typeof payload?.tlsFingerprint === 'string' ? payload.tlsFingerprint.trim() : '';
    if (isHttps && !pinnedFp) {
      return {
        ok: false,
        status: 400,
        data: { ok: false, error: 'TLS_PIN_REQUIRED: Host SHA-256 TLS fingerprint is required for HTTPS LAN connection' },
      };
    }
    const fullPath = `${endpoint}${targetUrl.search || ''}`;

    return await new Promise((resolve) => {
      const reqOpts = {
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: fullPath,
        method,
        headers: {
          ...(method === 'POST'
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(jsonBody, 'utf8')
              }
            : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      };

      if (isHttps) {
        reqOpts.createConnection = (opts, onConnect) => {
          const sock = tls.connect(
            {
              host: opts.host,
              port: opts.port,
              servername: /^\d{1,3}(\.\d{1,3}){3}$/.test(opts.host) ? undefined : opts.host,
              rejectUnauthorized: false,
            },
            () => {
              try {
                const peerCert = sock.getPeerCertificate(true);
                if (!verifyPinnedFingerprint(peerCert, pinnedFp)) {
                  const err = new Error('TLS_PIN_MISMATCH: Remote host certificate fingerprint did not match pinned key');
                  sock.destroy(err);
                  return;
                }
                onConnect(null, sock);
              } catch (err) {
                sock.destroy(err);
              }
            }
          );
          return sock;
        };
      }

      const req = transport.request(
        reqOpts,
        (res) => {
          const MAX_RESP_BYTES = 64 * 1024;
          let raw = '';
          let byteCount = 0;
          let exceeded = false;

          res.on('data', (chunk) => {
            if (exceeded) return;
            byteCount += Buffer.byteLength(chunk);
            if (byteCount > MAX_RESP_BYTES) {
              exceeded = true;
              req.destroy();
              resolve({
                ok: false,
                status: 502,
                data: { ok: false, error: 'Remote support response exceeded 64 KB limit' }
              });
              return;
            }
            raw += chunk.toString('utf8');
          });

          res.on('end', () => {
            if (exceeded) return;
            let parsed = null;
            try {
              parsed = raw ? JSON.parse(raw) : {};
            } catch (_) {
              parsed = { ok: false, error: 'Invalid JSON response from remote host' };
            }
            const status = res.statusCode || 500;
            resolve({ ok: status >= 200 && status < 300, status, data: parsed });
          });
        }
      );

      req.setTimeout(10000, () => {
        req.destroy(new Error('Remote support LAN request timed out after 10s'));
      });

      req.on('error', (err) => {
        resolve({
          ok: false,
          status: 502,
          data: { ok: false, error: String(err.message || err) }
        });
      });

      if (method === 'POST' && jsonBody) {
        req.write(jsonBody);
      }
      req.end();
    });
  });

  // --- BOUNDED DISTRIBUTED COMPUTE POOL IPC HANDLERS ---
  ipcMain.handle('compute:getState', async (event) => {
    validateSender(event);
    return {
      ...computePoolManager.getState(),
      labsEnabled: labsComputePoolEnabled,
    };
  });

  ipcMain.handle('compute:setPolicy', async (event, payload) => {
    validateSender(event);
    const gate = evaluateComputePolicyLabsGate({
      labsEnabled: labsComputePoolEnabled,
      payload,
    });
    if (!gate.allowed) {
      return gate.response;
    }
    return {
      ...computePoolManager.setPolicy(payload || {}),
      labsEnabled: labsComputePoolEnabled,
    };
  });

  ipcMain.handle('compute:submitJob', async (event, payload) => {
    validateSender(event);
    const gate = evaluateComputeJobLabsGate({ labsEnabled: labsComputePoolEnabled });
    if (!gate.allowed) {
      return gate.response;
    }
    const vJob = validateIpcPayload(computeJobSchema, payload || {});
    if (!vJob.ok) {
      return { ok: false, status: 400, error: vJob.error };
    }
    const req = vJob.data;
    if (req.workloadType === 'FILE_HASH_MANIFEST' && Array.isArray(req.items) && req.items[0]?.directoryPath) {
      const targetDir = path.resolve(String(req.items[0].directoryPath));
      try {
        const userDataDir = path.resolve(app.getPath('userData')).toLowerCase();
        if (targetDir.toLowerCase() === userDataDir || targetDir.toLowerCase().startsWith(userDataDir + path.sep)) {
          return { ok: false, status: 403, error: 'Refusing to generate manifest inside internal CyberShield userData directory' };
        }
      } catch (_) {}
    }
    return computePoolManager.submitJob(req);
  });

  ipcMain.handle('compute:retryJob', async (event, payload) => {
    validateSender(event);
    const gate = evaluateComputeJobLabsGate({ labsEnabled: labsComputePoolEnabled });
    if (!gate.allowed) {
      return gate.response;
    }
    const jobId = typeof payload === 'string' ? payload : payload?.jobId;
    return computePoolManager.retryJob(jobId);
  });

  ipcMain.handle('compute:cancelJob', async (event, payload) => {
    validateSender(event);
    const jobId = typeof payload === 'string' ? payload : payload?.jobId;
    return computePoolManager.cancelJob(jobId);
  });

  ipcMain.handle('compute:emergencyStop', async (event) => {
    validateSender(event);
    return computePoolManager.emergencyStop();
  });

  // --- PROMPT 4: BACKGROUND SCHEDULER & RETENTION PRUNING ---
  ipcMain.handle('scheduler:listScans', async (event) => {
    validateSender(event);
    return await schedulerManager.listSchedules();
  });

  ipcMain.handle('scheduler:configureScan', async (event, payload) => {
    validateSender(event);
    const vSched = validateIpcPayload(scheduleScanSchema, payload || {});
    if (!vSched.ok) return { ok: false, error: vSched.error };
    const req = vSched.data;
    if (req.folderPath) {
      const resolvedDir = path.resolve(String(req.folderPath));
      try {
        const userDataDir = path.resolve(app.getPath('userData')).toLowerCase();
        if (resolvedDir.toLowerCase().startsWith(userDataDir)) {
          return { ok: false, error: 'Refusing to schedule scans inside internal CyberShield storage directory' };
        }
      } catch (_) {}
    }
    return await schedulerManager.configureSchedule(req);
  });

  ipcMain.handle('scheduler:deleteScan', async (event, payload) => {
    validateSender(event);
    const id = typeof payload === 'string' ? payload : payload?.id;
    return await schedulerManager.deleteSchedule(id);
  });

  ipcMain.handle('scheduler:runNow', async (event, payload) => {
    validateSender(event);
    const id = typeof payload === 'string' ? payload : payload?.id;
    return await schedulerManager.runScheduleNow(id);
  });

  ipcMain.handle('scheduler:runRetentionNow', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(retentionPruneSchema, payload || {});
    if (!v.ok) return { ok: false, error: v.error };
    return await schedulerManager.runRetentionNow(v.data);
  });

  ipcMain.handle('scheduler:getRetentionHistory', async (event, limit) => {
    validateSender(event);
    return await persistenceStore.listRetentionHistory(limit || 30);
  });

  // --- PROMPT 4: CONSENT-GATED OS REMEDIATION ENGINE ---
  ipcMain.handle('remediation:getState', async (event) => {
    validateSender(event);
    return await remediationManager.getState();
  });

  ipcMain.handle('remediation:blockIp', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(blockIpSchema, payload || {});
    if (!v.ok) return { ok: false, statusCode: 400, error: v.error };
    return await remediationManager.blockIp(v.data);
  });

  ipcMain.handle('remediation:unblockIp', async (event, payload) => {
    validateSender(event);
    return await remediationManager.unblockIp(payload || {});
  });

  ipcMain.handle('remediation:inspectProcess', async (event, payload) => {
    validateSender(event);
    const pid = typeof payload === 'number' ? payload : payload?.pid;
    return await remediationManager.inspectProcessForKill(pid);
  });

  ipcMain.handle('remediation:killProcess', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(killProcessSchema, payload || {});
    if (!v.ok) return { ok: false, statusCode: 400, error: v.error };
    return await remediationManager.killProcess(v.data);
  });

  ipcMain.handle('remediation:addAllowlist', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(allowlistSchema, payload || {});
    if (!v.ok) return { ok: false, statusCode: 400, error: v.error };
    return await remediationManager.addAllowlist(v.data);
  });

  ipcMain.handle('remediation:removeAllowlist', async (event, payload) => {
    validateSender(event);
    return await remediationManager.removeAllowlist(payload || {});
  });

  ipcMain.handle('remediation:blockSender', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(blockSenderSchema, payload || {});
    if (!v.ok) return { ok: false, statusCode: 400, error: v.error };
    return await remediationManager.blockSender(v.data);
  });

  ipcMain.handle('remediation:unblockSender', async (event, payload) => {
    validateSender(event);
    return await remediationManager.unblockSender(payload || {});
  });

  ipcMain.handle('remediation:reportPhishing', async (event, payload) => {
    validateSender(event);
    return await remediationManager.reportPhishing(payload || {});
  });

  ipcMain.handle('remediation:undoAction', async (event, payload) => {
    validateSender(event);
    const id = typeof payload === 'string' ? payload : payload?.actionId;
    return await remediationManager.undoAction(id);
  });

  ipcMain.handle('vt:analyze', async (event, hash) => {
    validateSender(event);
    // Optional integration, skip for local-only functionality.
    return { error: 'VirusTotal API disabled for standalone mode.' };
  });

  // --- EMAIL THREAT DETECTION IPC HANDLERS ---
  ipcMain.handle('email:analyzeEml', async (event, payload) => {
    validateSender(event);
    try {
      let content = '';
      if (typeof payload === 'string') {
        content = payload;
      } else if (payload && payload.content) {
        content = payload.content;
      } else if (payload && payload.filePath) {
        const check = validateReadableUserFile(payload.filePath, { maxBytes: 25 * 1024 * 1024 });
        if (!check.ok) {
          return { success: false, error: check.error };
        }
        content = fs.readFileSync(check.resolvedPath);
      } else {
        return { success: false, error: 'No EML content or file path provided' };
      }

      const analysis = await EmailThreatEngine.analyzeEmail(content);
      const saved = await EmailStorage.saveAnalysis(analysis);
      return { success: true, analysis: saved };
    } catch (e) {
      console.error("email:analyzeEml error:", e);
      return { success: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('email:getAnalyses', async (event) => {
    validateSender(event);
    try {
      const records = await EmailStorage.getPastAnalyses();
      return records;
    } catch (e) {
      console.error("email:getAnalyses error:", e);
      return [];
    }
  });

  ipcMain.handle('email:getMailboxAccounts', async (event) => {
    validateSender(event);
    try {
      return getMailboxManager().getAccountsSummary();
    } catch (e) {
      console.error("email:getMailboxAccounts error:", e);
      return [];
    }
  });

  ipcMain.handle('email:configureMailbox', async (event, config) => {
    validateSender(event);
    try {
      return await getMailboxManager().configureAccount(config);
    } catch (e) {
      console.error("email:configureMailbox error:", e);
      return { error: String(e.message || e) };
    }
  });

  ipcMain.handle('email:toggleMailbox', async (event, { id, isEnabled }) => {
    validateSender(event);
    try {
      return getMailboxManager().toggleAccount(id, isEnabled);
    } catch (e) {
      console.error("email:toggleMailbox error:", e);
      return { error: String(e.message || e) };
    }
  });

  ipcMain.handle('email:removeMailbox', async (event, id) => {
    validateSender(event);
    try {
      return getMailboxManager().removeAccount(id);
    } catch (e) {
      console.error("email:removeMailbox error:", e);
      return { error: String(e.message || e) };
    }
  });

  ipcMain.handle('email:syncMailbox', async (event, id) => {
    validateSender(event);
    try {
      return await getMailboxManager().syncAccount(id);
    } catch (e) {
      console.error("email:syncMailbox error:", e);
      return { success: false, error: String(e.message || e) };
    }
  });

  // --- VERSIONED SQLITE PERSISTENCE, TAMPER-EVIDENT AUDIT & ENCRYPTED BACKUP ---
  ipcMain.handle('persistence:migrateLocalStorage', async (event, payload) => {
    validateSender(event);
    return await persistenceStore.migrateLocalStoragePayload(payload || {});
  });

  ipcMain.handle('persistence:verifyAuditIntegrity', async (event) => {
    validateSender(event);
    return await persistenceStore.verifyAuditIntegrity();
  });

  ipcMain.handle('persistence:getPolicyAudit', async (event, limit) => {
    validateSender(event);
    return await persistenceStore.listPolicyAuditMapAndHistory(limit || 100);
  });

  ipcMain.handle('persistence:recordPolicyAction', async (event, payload) => {
    validateSender(event);
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Invalid policy payload' };
    return await persistenceStore.appendPolicyAudit(payload);
  });

  ipcMain.handle('persistence:getIncidentMeta', async (event) => {
    validateSender(event);
    const [stagesMap, stageHistory, notesMap] = await Promise.all([
      persistenceStore.getIncidentStagesMap(),
      persistenceStore.listIncidentStageHistory(100),
      persistenceStore.getIncidentNotesMap(),
    ]);
    return { stagesMap, stageHistory, notesMap };
  });

  ipcMain.handle('persistence:setIncidentStage', async (event, payload) => {
    validateSender(event);
    return await persistenceStore.setIncidentStage(payload || {});
  });

  ipcMain.handle('persistence:addIncidentNote', async (event, payload) => {
    validateSender(event);
    return await persistenceStore.addIncidentNote(payload || {});
  });

  ipcMain.handle('persistence:getDeviceTags', async (event) => {
    validateSender(event);
    return await persistenceStore.getDeviceTagsMap();
  });

  ipcMain.handle('persistence:setDeviceTag', async (event, payload) => {
    validateSender(event);
    return await persistenceStore.setDeviceTag(payload || {});
  });

  ipcMain.handle('persistence:getGraphViews', async (event) => {
    validateSender(event);
    return await persistenceStore.listGraphViewsMap();
  });

  ipcMain.handle('persistence:saveGraphView', async (event, payload) => {
    validateSender(event);
    return await persistenceStore.saveGraphView(payload || {});
  });

  ipcMain.handle('persistence:exportCsBackup', async (event, payload) => {
    validateSender(event);
    const vPass = validateIpcPayload(backupPassphraseSchema, payload);
    if (!vPass.ok) return { ok: false, error: vPass.error };
    const passphrase = vPass.data;
    const enc = await persistenceStore.exportEncryptedBackup(passphrase);
    if (!enc.ok) return enc;

    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Encrypted CyberShield Backup',
      defaultPath: `cybershield-backup-${new Date().toISOString().slice(0, 10)}.csbackup`,
      filters: [{ name: 'CyberShield Encrypted Backup', extensions: ['csbackup'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(result.filePath, enc.content, { encoding: 'utf8', mode: 0o600 });
    await persistenceStore.appendPolicyAudit({
      itemId: 'system-backup',
      status: 'ACKNOWLEDGED',
      actionLabel: 'Exported encrypted .csbackup archive',
      details: {
        fileName: path.basename(result.filePath),
        formatVersion: enc.formatVersion || 2,
        kdf: enc.kdf?.algorithm || 'scrypt',
      },
    });
    return { ok: true, filePath: result.filePath };
  });

  ipcMain.handle('persistence:importCsBackup', async (event, payload) => {
    validateSender(event);
    const vPass = validateIpcPayload(backupPassphraseSchema, payload);
    if (!vPass.ok) return { ok: false, error: vPass.error };
    const passphrase = vPass.data;

    const { dialog } = require('electron');
    const pick = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Encrypted CyberShield Backup (.csbackup)',
      properties: ['openFile'],
      filters: [{ name: 'CyberShield Encrypted Backup', extensions: ['csbackup', 'json'] }],
    });
    if (pick.canceled || !pick.filePaths?.[0]) return { ok: false, canceled: true };

    const check = validateReadableUserFile(pick.filePaths[0], { maxBytes: 25 * 1024 * 1024 });
    if (!check.ok) return { ok: false, error: check.error };

    const raw = fs.readFileSync(check.resolvedPath, 'utf8');
    const res = await persistenceStore.restoreEncryptedBackup(raw, passphrase);
    if (res.ok) {
      await computePoolManager.loadFromPersistence().catch(() => {});
      await remoteSupportManager.loadFromPersistence().catch(() => {});
    }
    return res;
  });

  ipcMain.handle('persistence:deleteAllData', async (event) => {
    validateSender(event);
    const res = await persistenceStore.deleteAllUserData();
    computePoolManager.clearInMemoryHistory();
    remoteSupportManager.clearInMemoryState();
    return res;
  });

  ipcMain.handle('app:getPendingDeepLink', async (event) => {
    validateSender(event);
    return sanitizePendingDeepLink(pendingDeepLink);
  });

  ipcMain.handle('app:resolveDeepLink', async (event, payload) => {
    validateSender(event);
    const v = validateIpcPayload(deepLinkResolutionSchema, payload);
    if (!v.ok) return { ok: false, error: v.error };
    const { id, decision } = v.data;
    if (!pendingDeepLink || pendingDeepLink.id !== id) {
      return { ok: false, error: 'Pending deep link not found or already resolved' };
    }
    const current = pendingDeepLink;
    pendingDeepLink = null;
    const eventLabel = decision === 'review' ? 'DEEP_LINK_REVIEW_OPENED' : 'DEEP_LINK_DISMISSED';
    await persistenceStore
      .appendPolicyAudit({
        itemId: 'deep-link',
        status: decision === 'review' ? 'ACKNOWLEDGED' : 'IGNORED',
        actionLabel: `${eventLabel}: cybershield://${current.action}`,
        details: {
          id: current.id,
          action: current.action,
          decision,
          source: current.source,
          redactedDisplay: current.redactedDisplay,
        },
      })
      .catch(() => {});
    return {
      ok: true,
      decision,
      action: current.action,
      targetView: current.targetView,
      token: decision === 'review' ? current.token : undefined,
    };
  });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  registerCyberShieldProtocol();
  const coldDeepLink = extractDeepLinkFromArgv(process.argv);
  if (coldDeepLink) {
    handleIncomingDeepLink(coldDeepLink, 'cold-start');
  }
  fleetManager.safeStorage = safeStorage;
  persistenceStore.setSafeStorage(safeStorage);
  persistenceStore.setAnchorDir(app.getPath('userData'));
  fleetManager.auditLogger = (entry) => persistenceStore.appendPolicyAudit(entry);
  fleetManager.onStatusChanged = (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('fleet:listener-status-changed', status);
      } catch (_) {}
    }
  };
  remoteSupportManager.onV2Event((evt) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('support:v2-event', evt);
      } catch (_) {}
    }
    if (
      evt &&
      (evt.event === 'bye' || evt.event === 'room_burned' || evt.event === 'auth_fail' || evt.event === 'tls_pin_mismatch') &&
      !remoteSupportManager.hasActiveSession()
    ) {
      recipientPillManager.hideAndDestroy();
      inputBridge.shutdown().catch(() => {});
      getSupportNetworkSettings(persistenceStore)
        .then((s) =>
          applyWebRtcIpPolicy(mainWindow?.webContents, {
            mode: 'idle',
            privacyRelayOnly: Boolean(s.privacyRelayOnly),
          })
        )
        .catch(() => {});
    }
  });
  remoteSupportManager.attachInputBridge(inputBridge);
  wireInputBridgeEvents();
  const prismaInstance = initDb();
  try {
    await persistenceStore.init(prismaInstance);
    const savedIdleMin = await persistenceStore.getSetting('fleet_idle_auto_off_minutes', null);
    if (savedIdleMin !== null && Number.isFinite(Number(savedIdleMin))) {
      fleetManager.setIdleAutoOffMinutes(Number(savedIdleMin));
    }
    if (pendingDeepLinkAuditQueued) {
      await persistenceStore.appendPolicyAudit(pendingDeepLinkAuditQueued).catch(() => {});
      pendingDeepLinkAuditQueued = null;
    }
    await computePoolManager.loadFromPersistence();
    const rawLabsCompute = await persistenceStore.getSetting(LABS_COMPUTE_POOL_KEY, '0');
    labsComputePoolEnabled = isLabsComputeEnabled(rawLabsCompute);
    if (!labsComputePoolEnabled) {
      computePoolManager.setPolicy({ enabled: false });
    }
    await remoteSupportManager.loadFromPersistence();
    const supportNet = await getSupportNetworkSettings(persistenceStore);
    applyWebRtcIpPolicy(mainWindow?.webContents, {
      mode: 'idle',
      privacyRelayOnly: Boolean(supportNet.privacyRelayOnly),
    });
  } catch (err) {
    console.error('PersistenceStore initialization error:', err);
  }
  remediationManager.setOpenExternalFn((url) => shell.openExternal(url));
  schedulerManager.setHooks({
    validatePathFn: validateReadableUserFile,
    getRetentionDaysFn: () => securityStore.getSettings().retentionDays || 30,
    isSupportSessionActive: () => remoteSupportManager.hasActiveSession(),
    getSystemIdleTime: () => {
      try {
        return powerMonitor.getSystemIdleTime();
      } catch (_) {
        return 0;
      }
    },
    onWeeklyReportFn: async () => {
      const settings = securityStore.getSettings();
      if (!settings.weeklyReportEnabled) return false;
      const diag = await runDiagnostics().catch(() => null);
      const outDir = path.join(app.getPath('userData'), 'reports');
      const rep = await generateWeeklyReport({
        persistenceStore,
        prisma: getPrisma(),
        diagnostics: diag,
        outputDir: outDir,
      });
      return Boolean(rep && rep.ok);
    },
    recordScanFn: async (item) => {
      try {
        const dbClient = getPrisma();
        if (!dbClient) return;
        await dbClient.scannedFileRecord.create({
          data: {
            id: `sched-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            name: String(item.name || 'file'),
            size: `${item.size || 0} B`,
            type: String(item.magicType || 'Scheduled Scan'),
            sha256: String(item.sha256 || ''),
            entropy: Number(item.entropy || 0),
            isMalicious: Boolean(item.suspicious),
            severity: item.suspicious ? 'HIGH' : 'CLEAN',
            positives: item.yaraMatches ? item.yaraMatches.length : 0,
            totalEngines: 1,
            verdict: item.allowlisted
              ? 'Allowlisted'
              : item.suspicious
              ? `Flagged (${(item.yaraMatches || []).map((y) => y.id).join(', ') || 'High Entropy'})`
              : 'Clean (Scheduled)',
            quarantined: false,
            timestamp: new Date().toISOString(),
            originalPath: item.path ? String(item.path) : null,
          },
        });
      } catch (_) {}
    },
    onThreatDetected: ({ schedule, summary }) => {
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: 'CyberShield Scheduled Scan Alert',
            body: `${summary.flaggedCount} suspicious file(s) detected in ${path.basename(schedule.folderPath) || schedule.folderPath}`,
          }).show();
        }
      } catch (_) {}
    },
  });
  schedulerManager.start({ tickIntervalMs: 60000, runCatchupNow: true });
  resourceGovernor.setElectronApp(app);
  try {
    computePoolManager.setPowerProvider({
      isOnBatteryPower: () => powerMonitor.isOnBatteryPower(),
      getSystemIdleTime: () => powerMonitor.getSystemIdleTime(),
    });
    powerMonitor.on('on-battery', () => computePoolManager.onPowerStateChanged());
    powerMonitor.on('on-ac', () => computePoolManager.onPowerStateChanged());
    computePoolManager.startGateMonitor(3000);
  } catch (err) {
    console.warn('Could not bind Electron powerMonitor to ComputePoolManager:', err.message);
  }
  try {
    extensionBridge.start();
  } catch (err) {
    console.warn("Could not start extension bridge:", err.message);
  }

  try {
    const savedGeoCsv = securityStore.getSettings().geoIpCsvPath;
    if (savedGeoCsv && fs.existsSync(savedGeoCsv)) {
      geoIpIndex.loadCsv(savedGeoCsv);
    }
  } catch (_) {}

  alertEngine.setDesktopNotifier(({ title, body }) => {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
  });
  alertLoopTimer = setInterval(() => {
    if (isWindowHidden) return;
    Promise.all([
      getStats().catch(() => null),
      runDiagnostics().catch(() => null),
      getNetworkConnections().catch(() => []),
    ])
      .then(([telemetryStats, diagnostics, connections]) =>
        alertEngine.processSnapshot({ telemetryStats, diagnostics, connections })
      )
      .catch(() => {});
  }, 60000);
  if (alertLoopTimer.unref) alertLoopTimer.unref();
  
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
    '.woff2': 'font/woff2'
  };

  protocol.handle('app', async (request) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(request.url);
    } catch (err) {
      return new Response('Bad Request', { status: 400 });
    }
    
    // Pathname starts with a slash, e.g., '/_next/static/...'
    let urlPath = decodeURIComponent(parsedUrl.pathname);
    let filePath = path.join(__dirname, 'out', urlPath);
    
    if (urlPath === '/' || !path.extname(urlPath)) {
      if (fs.existsSync(filePath + '.html')) {
        filePath = filePath + '.html';
      } else {
        filePath = path.join(__dirname, 'out', 'index.html');
      }
    }
    
    try {
      const data = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = mime[ext] || 'application/octet-stream';
      return new Response(data, {
        headers: { 'Content-Type': contentType }
      });
    } catch (err) {
      console.error("Failed to read file", filePath, err);
      return new Response('Not Found', { status: 404 });
    }
  });

  setupIpc();

  // Enforce hash-locked Content-Security-Policy on app:// static export responses (ZERO 'unsafe-inline' in script-src)
  const strictCsp = buildStrictCspHeader(path.join(__dirname, 'out'));
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['app://*/*'] },
    (details, callback) => {
      const responseHeaders = { ...(details.responseHeaders || {}) };
      responseHeaders['Content-Security-Policy'] = [strictCsp];
      callback({ responseHeaders });
    }
  );

  // Require explicit user-selected desktopCapturer source; never silently auto-capture.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const selection = pendingCaptureSelection;
    pendingCaptureSelection = null;

    if (!selection || !selection.sourceId || Date.now() > selection.expiresAt) {
      callback({});
      return;
    }

    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const matched = sources.find((s) => s.id === selection.sourceId);
      if (!matched) {
        callback({});
        return;
      }
      callback({ video: matched });
    } catch (err) {
      console.error('setDisplayMediaRequestHandler error:', err);
      callback({});
    }
  });

  createWindow();

  app.on('activate', function () {
    if (mainWindow === null) createWindow();
  });
});

app.on('window-all-closed', function () {
  try {
    if (alertLoopTimer) clearInterval(alertLoopTimer);
    recipientPillManager.hideAndDestroy();
    inputBridge.shutdown().catch(() => {});
    extensionBridge.stop();
    fleetManager.stopListener();
    schedulerManager.stop();
    computePoolManager.stopGateMonitor();
    computePoolManager.emergencyStop();
  } catch (_) {}
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', function () {
  recipientPillManager.hideAndDestroy();
  inputBridge.shutdown().catch(() => {});
});

app.on('will-quit', function () {
  try {
    recipientPillManager.hideAndDestroy();
    inputBridge.shutdown().catch(() => {});
    extensionBridge.stop();
    fleetManager.stopListener();
    schedulerManager.stop();
    computePoolManager.stopGateMonitor();
    computePoolManager.emergencyStop();
  } catch (_) {}
});
