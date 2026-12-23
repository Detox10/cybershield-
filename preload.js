const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('cybershield', {
  getPathForFile: (file) => {
    try {
      return webUtils && typeof webUtils.getPathForFile === 'function' ? webUtils.getPathForFile(file) : '';
    } catch (_) {
      return '';
    }
  },
  getStats: () => ipcRenderer.invoke('telemetry:getStats'),
  getScans: () => ipcRenderer.invoke('db:getScans'),
  getTimeline: () => ipcRenderer.invoke('db:getTimeline'),
  getIncidents: () => ipcRenderer.invoke('db:getIncidents'),
  addIncident: (incident) => ipcRenderer.invoke('db:addIncident', incident),
  addTimelineEvent: (event) => ipcRenderer.invoke('db:addTimelineEvent', event),
  addScan: (scan) => ipcRenderer.invoke('db:addScan', scan),
  analyzeFile: (filePath) => ipcRenderer.invoke('vt:analyze', filePath),
  diagnoseSystem: () => ipcRenderer.invoke('system:diagnostics'),
  getExtendedInventory: () => ipcRenderer.invoke('system:extendedInventory'),
  remediateSafe: (payload) => ipcRenderer.invoke('system:remediateSafe', payload),
  selectFile: () => ipcRenderer.invoke('system:selectFile'),
  selectDirectory: () => ipcRenderer.invoke('system:selectDirectory'),
  getSystemHealthMap: () => ipcRenderer.invoke('system:getHealthMap'),
  getUpdateStatus: () => ipcRenderer.invoke('system:getUpdateStatus'),
  hashFile: (filePath) => ipcRenderer.invoke('scanner:hashFile', filePath),
  inspectPe: (filePath) => ipcRenderer.invoke('scanner:inspectPe', filePath),
  inspectFileContent: (filePath) => ipcRenderer.invoke('scanner:inspectContent', filePath),
  scanDirectory: (payload) => ipcRenderer.invoke('scanner:scanDirectory', payload),
  quarantineFile: (payload) => ipcRenderer.invoke('scanner:quarantineFile', payload),
  listQuarantine: () => ipcRenderer.invoke('scanner:listQuarantine'),
  restoreQuarantine: (id) => ipcRenderer.invoke('scanner:restoreQuarantine', id),
  deleteQuarantine: (id) => ipcRenderer.invoke('scanner:deleteQuarantine', id),
  vtLookupHash: (payload) => ipcRenderer.invoke('scanner:vtLookup', payload),
  auditNetworkSecurity: () => ipcRenderer.invoke('security:networkAudit'),
  checkPasswordHibp: (payload) => ipcRenderer.invoke('security:hibpCheck', payload),
  explainAlertWithAi: (payload) => ipcRenderer.invoke('security:explainAlert', payload),
  saveApiKey: (payload) => ipcRenderer.invoke('settings:saveApiKey', payload),
  getApiKeysSummary: () => ipcRenderer.invoke('settings:getApiKeysSummary'),
  getKeyStorageStatus: () => ipcRenderer.invoke('settings:getKeyStorageStatus'),
  getUserSettings: () => ipcRenderer.invoke('settings:getSettings'),
  updateUserSettings: (payload) => ipcRenderer.invoke('settings:updateSettings', payload),
  getLabsFlags: () => ipcRenderer.invoke('settings:getLabsFlags'),
  setLabsFlags: (payload) => ipcRenderer.invoke('settings:setLabsFlags', payload),
  onLabsFlagsChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, flags) => cb(flags);
    ipcRenderer.on('settings:labs-changed', listener);
    return () => ipcRenderer.removeListener('settings:labs-changed', listener);
  },
  getAuditLogs: (limit) => ipcRenderer.invoke('settings:getAuditLogs', limit),
  exportConfigBackup: () => ipcRenderer.invoke('settings:exportBackup'),
  restoreConfigBackup: (payload) => ipcRenderer.invoke('settings:restoreBackup', payload),
  migrateLocalStorage: (payload) => ipcRenderer.invoke('persistence:migrateLocalStorage', payload),
  verifyAuditIntegrity: () => ipcRenderer.invoke('persistence:verifyAuditIntegrity'),
  getPolicyAudit: (limit) => ipcRenderer.invoke('persistence:getPolicyAudit', limit),
  recordPolicyAction: (payload) => ipcRenderer.invoke('persistence:recordPolicyAction', payload),
  getIncidentMeta: () => ipcRenderer.invoke('persistence:getIncidentMeta'),
  setIncidentStage: (payload) => ipcRenderer.invoke('persistence:setIncidentStage', payload),
  addIncidentNote: (payload) => ipcRenderer.invoke('persistence:addIncidentNote', payload),
  getDeviceTags: () => ipcRenderer.invoke('persistence:getDeviceTags'),
  setDeviceTag: (payload) => ipcRenderer.invoke('persistence:setDeviceTag', payload),
  getGraphViews: () => ipcRenderer.invoke('persistence:getGraphViews'),
  saveGraphView: (payload) => ipcRenderer.invoke('persistence:saveGraphView', payload),
  exportCsBackup: (payload) => ipcRenderer.invoke('persistence:exportCsBackup', payload),
  importCsBackup: (payload) => ipcRenderer.invoke('persistence:importCsBackup', payload),
  deleteAllUserData: () => ipcRenderer.invoke('persistence:deleteAllData'),
  getProcesses: () => ipcRenderer.invoke('system:getProcesses'),
  getNetworkConnections: () => ipcRenderer.invoke('system:getNetworkConnections'),
  analyzeEmail: (payload) => ipcRenderer.invoke('email:analyzeEml', payload),
  getEmailAnalyses: () => ipcRenderer.invoke('email:getAnalyses'),
  getMailboxAccounts: () => ipcRenderer.invoke('email:getMailboxAccounts'),
  configureMailbox: (config) => ipcRenderer.invoke('email:configureMailbox', config),
  toggleMailbox: (id, isEnabled) => ipcRenderer.invoke('email:toggleMailbox', { id, isEnabled }),
  removeMailbox: (id) => ipcRenderer.invoke('email:removeMailbox', id),
  syncMailbox: (id) => ipcRenderer.invoke('email:syncMailbox', id),
  getGovernorStatus: () => ipcRenderer.invoke('governor:getStats'),
  setGovernorThreshold: (threshold) => ipcRenderer.invoke('governor:setThreshold', threshold),
  setGovernorMode: (mode) => ipcRenderer.invoke('governor:setMode', mode),
  updateGovernorPreferences: (prefs) => ipcRenderer.invoke('governor:updatePreferences', prefs),
  getExtensionToken: () => ipcRenderer.invoke('extension:getToken'),
  getFleetStatus: () => ipcRenderer.invoke('fleet:getStatus'),
  startFleetListener: (payload) => ipcRenderer.invoke('fleet:startListener', payload),
  stopFleetListener: () => ipcRenderer.invoke('fleet:stopListener'),
  setFleetListener: (payload) => ipcRenderer.invoke('fleet:setListener', payload),
  setFleetIdleAutoOff: (payload) => ipcRenderer.invoke('fleet:setIdleAutoOff', payload),
  listFleetDevices: () => ipcRenderer.invoke('fleet:listDevices'),
  generateEnrollmentCode: (payload) => ipcRenderer.invoke('fleet:generateEnrollmentCode', payload),
  revokeFleetDevice: (deviceId) => ipcRenderer.invoke('fleet:revokeDevice', deviceId),
  requestRemoteDiagnostics: (payload) => ipcRenderer.invoke('fleet:requestDiagnostics', payload),
  getDeviceDiagnostics: (payload) => ipcRenderer.invoke('fleet:getDeviceDiagnostics', payload),
  onFleetStatusChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, status) => cb(status);
    ipcRenderer.on('fleet:listener-status-changed', listener);
    return () => ipcRenderer.removeListener('fleet:listener-status-changed', listener);
  },
  getSupportCaptureSources: () => ipcRenderer.invoke('support:getCaptureSources'),
  selectSupportCaptureSource: (payload) => ipcRenderer.invoke('support:selectCaptureSource', payload),
  createSupportInvite: (payload) => ipcRenderer.invoke('support:createInvite', payload),
  inspectSupportInvite: (payload) => ipcRenderer.invoke('support:inspectInvite', payload),
  approveSupportSession: (payload) => ipcRenderer.invoke('support:approveSession', payload),
  getSupportSessionState: (payload) => ipcRenderer.invoke('support:getSessionState', payload),
  postSupportSignal: (payload) => ipcRenderer.invoke('support:postSignal', payload),
  pollSupportSignals: (payload) => ipcRenderer.invoke('support:pollSignals', payload),
  stopSupportSession: (payload) => ipcRenderer.invoke('support:stopSession', payload),
  getSupportHistory: () => ipcRenderer.invoke('support:getHistory'),
  createSupportV2Invite: (payload) => ipcRenderer.invoke('support:createV2Invite', payload),
  joinSupportV2Invite: (payload) => ipcRenderer.invoke('support:joinV2Invite', payload),
  beginSupportChannelBinding: (payload) => ipcRenderer.invoke('support:beginChannelBinding', payload),
  processSupportPeerHello: (payload) => ipcRenderer.invoke('support:processPeerHello', payload),
  processSupportPeerHelloAuth: (payload) => ipcRenderer.invoke('support:processPeerHelloAuth', payload),
  sendSupportV2Signal: (payload) => ipcRenderer.invoke('support:sendV2Signal', payload),
  pollSupportV2Messages: (payload) => ipcRenderer.invoke('support:pollV2Messages', payload),
  fetchSupportV2Turn: (payload) => ipcRenderer.invoke('support:fetchV2Turn', payload),
  updateSupportIcePath: (payload) => ipcRenderer.invoke('support:updateIcePath', payload),
  getSupportNetworkSettings: () => ipcRenderer.invoke('support:getNetworkSettings'),
  setSupportNetworkSettings: (payload) => ipcRenderer.invoke('support:setNetworkSettings', payload),
  setSupportWebRtcPolicy: (payload) => ipcRenderer.invoke('support:setWebRtcPolicy', payload),
  testSupportRelayHealth: (payload) => ipcRenderer.invoke('support:testRelayHealth', payload),
  onSupportV2Event: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, evt) => cb(evt);
    ipcRenderer.on('support:v2-event', listener);
    return () => ipcRenderer.removeListener('support:v2-event', listener);
  },
  remoteSupportRequest: (payload) => ipcRenderer.invoke('support:remoteRequest', payload),
  setSupportControlConsent: (payload) => ipcRenderer.invoke('support:setControlConsent', payload),
  setInputLock: (payload) => ipcRenderer.invoke('support:setInputLock', payload),
  injectSupportInput: (payload) => ipcRenderer.invoke('support:injectInput', payload),
  getInputBridgeStatus: () => ipcRenderer.invoke('support:getInputBridgeStatus'),
  getSupportDisplays: () => ipcRenderer.invoke('support:getDisplays'),
  resumeV2Signaling: (payload) => ipcRenderer.invoke('support:resumeV2Signaling', payload),
  releaseAllSupportInput: (payload) => ipcRenderer.invoke('support:releaseAllInput', payload),
  recordSupportReconnectEvent: (payload) => ipcRenderer.invoke('support:recordReconnectEvent', payload),
  readSupportClipboardText: (payload) => ipcRenderer.invoke('support:readClipboardText', payload),
  writeSupportClipboardText: (payload) => ipcRenderer.invoke('support:writeClipboardText', payload),
  recordSupportClipboardAudit: (payload) => ipcRenderer.invoke('support:recordClipboardAudit', payload),
  createSupportAuditWitness: (payload) => ipcRenderer.invoke('support:createAuditWitness', payload),
  recordSupportPeerAuditWitness: (payload) => ipcRenderer.invoke('support:recordPeerAuditWitness', payload),
  syncRecipientPill: (payload) => ipcRenderer.invoke('support:syncRecipientPill', payload),
  onSupportPillAction: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('support:pill-action', listener);
    return () => ipcRenderer.removeListener('support:pill-action', listener);
  },
  onSupportControlPauseChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('support:control-pause-changed', listener);
    return () => ipcRenderer.removeListener('support:control-pause-changed', listener);
  },
  onSupportControlStateChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('support:control-state-changed', listener);
    return () => ipcRenderer.removeListener('support:control-state-changed', listener);
  },
  pickSupportSavePath: (payload) => ipcRenderer.invoke('support:pickSavePath', payload),
  writeAndScanReceivedFile: (payload) => ipcRenderer.invoke('support:writeAndScanReceivedFile', payload),
  revealSupportFile: (payload) => ipcRenderer.invoke('support:revealInFolder', payload),
  exportSupportPdfReport: (payload) => ipcRenderer.invoke('support:exportPdfReport', payload),
  getIceServersConfig: () => ipcRenderer.invoke('security:getIceConfig'),
  getComputeState: () => ipcRenderer.invoke('compute:getState'),
  setComputePolicy: (payload) => ipcRenderer.invoke('compute:setPolicy', payload),
  submitComputeJob: (payload) => ipcRenderer.invoke('compute:submitJob', payload),
  retryComputeJob: (payload) => ipcRenderer.invoke('compute:retryJob', payload),
  cancelComputeJob: (payload) => ipcRenderer.invoke('compute:cancelJob', payload),
  emergencyStopCompute: () => ipcRenderer.invoke('compute:emergencyStop'),
  listScheduledScans: () => ipcRenderer.invoke('scheduler:listScans'),
  configureScheduledScan: (payload) => ipcRenderer.invoke('scheduler:configureScan', payload),
  deleteScheduledScan: (payload) => ipcRenderer.invoke('scheduler:deleteScan', payload),
  runScheduledScanNow: (payload) => ipcRenderer.invoke('scheduler:runNow', payload),
  runRetentionPruneNow: (payload) => ipcRenderer.invoke('scheduler:runRetentionNow', payload),
  getRetentionHistory: (limit) => ipcRenderer.invoke('scheduler:getRetentionHistory', limit),
  getRemediationState: () => ipcRenderer.invoke('remediation:getState'),
  blockIpFirewall: (payload) => ipcRenderer.invoke('remediation:blockIp', payload),
  unblockIpFirewall: (payload) => ipcRenderer.invoke('remediation:unblockIp', payload),
  inspectProcessForKill: (payload) => ipcRenderer.invoke('remediation:inspectProcess', payload),
  killProcessSafe: (payload) => ipcRenderer.invoke('remediation:killProcess', payload),
  addAllowlistEntry: (payload) => ipcRenderer.invoke('remediation:addAllowlist', payload),
  removeAllowlistEntry: (payload) => ipcRenderer.invoke('remediation:removeAllowlist', payload),
  blockEmailSender: (payload) => ipcRenderer.invoke('remediation:blockSender', payload),
  unblockEmailSender: (payload) => ipcRenderer.invoke('remediation:unblockSender', payload),
  reportPhishingEmail: (payload) => ipcRenderer.invoke('remediation:reportPhishing', payload),
  undoRemediationAction: (payload) => ipcRenderer.invoke('remediation:undoAction', payload),
  listCorrelatedAlerts: () => ipcRenderer.invoke('alerts:list'),
  evaluateAlertsNow: () => ipcRenderer.invoke('alerts:evaluateNow'),
  acknowledgeCorrelatedAlert: (payload) => ipcRenderer.invoke('alerts:acknowledge', payload),
  snoozeCorrelatedAlert: (payload) => ipcRenderer.invoke('alerts:snooze', payload),
  clearCorrelatedAlert: (payload) => ipcRenderer.invoke('alerts:clear', payload),
  clearAcknowledgedAlerts: () => ipcRenderer.invoke('alerts:clearAcknowledged'),
  testAlertChannel: (payload) => ipcRenderer.invoke('alerts:testChannel', payload),
  getEventLogs: (payload) => ipcRenderer.invoke('admin:getEventLogs', payload),
  listStartupAndTasks: () => ipcRenderer.invoke('admin:listStartupAndTasks'),
  toggleStartupOrTask: (payload) => ipcRenderer.invoke('admin:toggleStartupOrTask', payload),
  checkWingetUpdates: () => ipcRenderer.invoke('admin:checkWingetUpdates'),
  runWingetUpgrade: (payload) => ipcRenderer.invoke('admin:runWingetUpgrade', payload),
  getGeoIpStatus: () => ipcRenderer.invoke('geoip:getStatus'),
  selectGeoIpCsv: () => ipcRenderer.invoke('geoip:selectCsv'),
  lookupIpGeo: (payload) => ipcRenderer.invoke('geoip:lookupIp', payload),
  generateWeeklyReport: () => ipcRenderer.invoke('report:generateWeekly'),
  revealWeeklyReport: (payload) => ipcRenderer.invoke('report:revealPdf', payload),
  getVaultCapability: () => ipcRenderer.invoke('vault:getCapability'),
  getWindowSecurityStatus: () => ipcRenderer.invoke('system:getWindowSecurityStatus'),
  isWindowVisible: () => ipcRenderer.invoke('system:isWindowVisible'),
  onWindowVisibilityChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('window:visibility-changed', listener);
    return () => ipcRenderer.removeListener('window:visibility-changed', listener);
  },
  getPendingDeepLink: () => ipcRenderer.invoke('app:getPendingDeepLink'),
  resolveDeepLink: (payload) => ipcRenderer.invoke('app:resolveDeepLink', payload),
  onDeepLinkPending: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('app:deep-link-pending', listener);
    return () => ipcRenderer.removeListener('app:deep-link-pending', listener);
  },
});
