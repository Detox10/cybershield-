"use client";
import { useEffect, useState } from "react";

export function IpcProvider({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && (window as any).cybershield && !(window as any).__fetchOverridden) {
      (window as any).__fetchOverridden = true;
      const originalFetch = window.fetch;
      
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : (input as any).url;
        
        if (url && url.startsWith("/api/")) {
          const cy = (window as any).cybershield;
          let data = null;
          
          try {
            const method = init?.method?.toUpperCase() || "GET";
            let body = null;
            if (init?.body) {
              if (typeof init.body === "string") {
                try { body = JSON.parse(init.body); } catch (_) { body = init.body; }
              } else if (typeof FormData !== "undefined" && init.body instanceof FormData) {
                const fd = init.body as FormData;
                const file = fd.get("file") as File | null;
                const content = fd.get("content") as string | null;
                if (file) {
                  const text = await file.text();
                  body = { content: text, filename: file.name };
                } else if (content) {
                  body = { content };
                }
              }
            }

            if (url === "/api/telemetry") data = await cy.getStats();
            else if (url === "/api/db/scans" && method === "GET") data = await cy.getScans();
            else if (url === "/api/db/scans" && method === "POST") data = await cy.addScan(body);
            else if (url === "/api/db/timeline" && method === "GET") data = await cy.getTimeline();
            else if (url === "/api/db/timeline" && method === "POST") data = await cy.addTimelineEvent(body);
            else if (url === "/api/db/incidents" && method === "GET") data = await cy.getIncidents();
            else if (url === "/api/db/incidents" && method === "POST") data = await cy.addIncident(body);
            else if (url === "/api/system-diagnostics") data = await cy.diagnoseSystem();
            else if (url === "/api/system/extended-inventory" && method === "GET") data = await cy.getExtendedInventory();
            else if (url === "/api/system/remediate" && method === "POST") data = await cy.remediateSafe(body);
            else if (url === "/api/system/select-file" && method === "POST") data = await cy.selectFile?.();
            else if (url === "/api/system/health-map" && method === "GET") data = await cy.getSystemHealthMap();
            else if (url === "/api/system/update-status" && method === "GET") data = await cy.getUpdateStatus();
            else if (url === "/api/scanner/inspect-pe" && method === "POST") data = await cy.inspectPe(body?.filePath);
            else if (url === "/api/scanner/inspect-content" && method === "POST") data = await cy.inspectFileContent(body?.filePath);
            else if (url === "/api/scanner/scan-directory" && method === "POST") data = await cy.scanDirectory(body);
            else if (url === "/api/scanner/quarantine" && method === "GET") data = await cy.listQuarantine();
            else if (url === "/api/scanner/quarantine" && method === "POST") data = await cy.quarantineFile(body);
            else if (url === "/api/scanner/quarantine/restore" && method === "POST") data = await cy.restoreQuarantine(body?.id);
            else if (url === "/api/scanner/quarantine/delete" && method === "POST") data = await cy.deleteQuarantine(body?.id);
            else if (url === "/api/scanner/vt-lookup" && method === "POST") data = await cy.vtLookupHash(body);
            else if (url === "/api/security/network-audit" && method === "GET") data = await cy.auditNetworkSecurity();
            else if (url === "/api/security/hibp" && method === "POST") data = await cy.checkPasswordHibp(body);
            else if (url === "/api/security/explain-alert" && method === "POST") data = await cy.explainAlertWithAi(body);
            else if (url === "/api/settings/api-keys" && method === "GET") data = await cy.getApiKeysSummary();
            else if (url === "/api/settings/key-storage-status" && method === "GET") data = await cy.getKeyStorageStatus?.();
            else if (url === "/api/settings/api-keys" && method === "POST") data = await cy.saveApiKey(body);
            else if (url === "/api/settings/user" && method === "GET") data = await cy.getUserSettings();
            else if (url === "/api/settings/user" && method === "POST") data = await cy.updateUserSettings(body);
            else if (url === "/api/settings/labs" && method === "GET") data = await cy.getLabsFlags?.();
            else if (url === "/api/settings/labs" && method === "POST") data = await cy.setLabsFlags?.(body);
            else if (url === "/api/settings/audit-logs" && method === "GET") data = await cy.getAuditLogs();
            else if (url === "/api/persistence/verify-integrity" && method === "GET") data = await cy.verifyAuditIntegrity();
            else if (url === "/api/persistence/policy-audit" && method === "GET") data = await cy.getPolicyAudit();
            else if (url === "/api/persistence/policy-audit" && method === "POST") data = await cy.recordPolicyAction(body);
            else if (url === "/api/persistence/incident-meta" && method === "GET") data = await cy.getIncidentMeta();
            else if (url === "/api/persistence/incident-stage" && method === "POST") data = await cy.setIncidentStage(body);
            else if (url === "/api/persistence/incident-note" && method === "POST") data = await cy.addIncidentNote(body);
            else if (url === "/api/persistence/device-tags" && method === "GET") data = await cy.getDeviceTags();
            else if (url === "/api/persistence/device-tags" && method === "POST") data = await cy.setDeviceTag(body);
            else if (url === "/api/persistence/graph-views" && method === "GET") data = await cy.getGraphViews();
            else if (url === "/api/persistence/graph-views" && method === "POST") data = await cy.saveGraphView(body);
            else if (url === "/api/persistence/wipe" && method === "POST") data = await cy.deleteAllUserData();
            else if (url === "/api/email/analyze" && method === "POST") data = await cy.analyzeEmail(body);
            else if (url === "/api/email/history" && method === "GET") data = await cy.getEmailAnalyses();
            else if (url === "/api/email/mailboxes" && method === "GET") data = await cy.getMailboxAccounts();
            else if (url === "/api/email/mailboxes/configure" && method === "POST") data = await cy.configureMailbox(body);
            else if (url === "/api/email/mailboxes/sync" && method === "POST") data = await cy.syncMailbox(body?.id);
            else if (url === "/api/email/mailboxes/toggle" && method === "POST") data = await cy.toggleMailbox(body?.id, body?.isEnabled);
            else if (url === "/api/email/mailboxes/remove" && method === "POST") data = await cy.removeMailbox(body?.id);
            else if (url === "/api/governor" && method === "GET") data = await cy.getGovernorStatus();
            else if (url === "/api/governor/threshold" && method === "POST") data = await cy.setGovernorThreshold(body?.threshold);
            else if (url === "/api/governor/mode" && method === "POST") data = await cy.setGovernorMode(body?.mode);
            else if (url === "/api/governor/preferences" && method === "POST") data = await cy.updateGovernorPreferences(body);
            else if (url === "/api/extension/token" && method === "GET") data = await cy.getExtensionToken();
            else if (url === "/api/fleet/status" && method === "GET") data = await cy.getFleetStatus();
            else if (url === "/api/fleet/start-listener" && method === "POST") data = await cy.startFleetListener(body);
            else if (url === "/api/fleet/stop-listener" && method === "POST") data = await cy.stopFleetListener();
            else if (url === "/api/fleet/listener" && method === "POST") data = await cy.setFleetListener(body);
            else if (url === "/api/fleet/idle-config" && method === "POST") data = await cy.setFleetIdleAutoOff(body);
            else if (url === "/api/fleet/devices" && method === "GET") data = await cy.listFleetDevices();
            else if (url === "/api/fleet/enrollment-code" && method === "POST") data = await cy.generateEnrollmentCode(body);
            else if (url === "/api/fleet/revoke" && method === "POST") data = await cy.revokeFleetDevice(body?.deviceId);
            else if (url === "/api/fleet/diagnostics/request" && method === "POST") data = await cy.requestRemoteDiagnostics(body);
            else if (url === "/api/fleet/diagnostics/get" && method === "POST") data = await cy.getDeviceDiagnostics(body);
            else if (url === "/api/support/sources" && method === "GET") data = await cy.getSupportCaptureSources();
            else if (url === "/api/support/select-source" && method === "POST") data = await cy.selectSupportCaptureSource(body);
            else if (url === "/api/support/invite" && method === "POST") data = await cy.createSupportInvite(body);
            else if (url === "/api/support/inspect" && method === "POST") data = await cy.inspectSupportInvite(body);
            else if (url === "/api/support/approve" && method === "POST") data = await cy.approveSupportSession(body);
            else if (url === "/api/support/status" && method === "POST") data = await cy.getSupportSessionState(body);
            else if (url === "/api/support/signal" && method === "POST") data = await cy.postSupportSignal(body);
            else if (url === "/api/support/poll" && method === "POST") data = await cy.pollSupportSignals(body);
            else if (url === "/api/support/stop" && method === "POST") data = await cy.stopSupportSession(body);
            else if (url === "/api/support/history" && method === "GET") data = await cy.getSupportHistory();
            else if (url === "/api/support/v2/invite" && method === "POST") data = await cy.createSupportV2Invite(body);
            else if (url === "/api/support/v2/join" && method === "POST") data = await cy.joinSupportV2Invite(body);
            else if (url === "/api/support/v2/binding/begin" && method === "POST") data = await cy.beginSupportChannelBinding(body);
            else if (url === "/api/support/v2/binding/hello" && method === "POST") data = await cy.processSupportPeerHello(body);
            else if (url === "/api/support/v2/binding/auth" && method === "POST") data = await cy.processSupportPeerHelloAuth(body);
            else if (url === "/api/support/v2/signal" && method === "POST") data = await cy.sendSupportV2Signal(body);
            else if (url === "/api/support/v2/poll" && method === "POST") data = await cy.pollSupportV2Messages(body);
            else if (url === "/api/support/v2/turn" && method === "POST") data = await cy.fetchSupportV2Turn(body);
            else if (url === "/api/support/v2/ice-path" && method === "POST") data = await cy.updateSupportIcePath(body);
            else if (url === "/api/support/network-settings" && method === "GET") data = await cy.getSupportNetworkSettings();
            else if (url === "/api/support/network-settings" && method === "POST") data = await cy.setSupportNetworkSettings(body);
            else if (url === "/api/support/webrtc-policy" && method === "POST") data = await cy.setSupportWebRtcPolicy(body);
            else if (url === "/api/support/test-relay" && method === "POST") data = await cy.testSupportRelayHealth(body);
            else if (url === "/api/support/input-bridge-status" && method === "GET") data = await cy.getInputBridgeStatus();
            else if (url === "/api/support/displays" && method === "GET") data = await cy.getSupportDisplays();
            else if (url === "/api/support/v2/resume" && method === "POST") data = await cy.resumeV2Signaling(body);
            else if (url === "/api/support/release-all-input" && method === "POST") data = await cy.releaseAllSupportInput(body);
            else if (url === "/api/support/reconnect-event" && method === "POST") data = await cy.recordSupportReconnectEvent(body);
            else if (url === "/api/support/clipboard/read" && method === "POST") data = await cy.readSupportClipboardText(body);
            else if (url === "/api/support/clipboard/write" && method === "POST") data = await cy.writeSupportClipboardText(body);
            else if (url === "/api/support/clipboard/audit" && method === "POST") data = await cy.recordSupportClipboardAudit(body);
            else if (url === "/api/support/audit-witness/create" && method === "POST") data = await cy.createSupportAuditWitness(body);
            else if (url === "/api/support/audit-witness/record" && method === "POST") data = await cy.recordSupportPeerAuditWitness(body);
            else if (url === "/api/support/pill-sync" && method === "POST") data = await cy.syncRecipientPill(body);
            else if (url === "/api/support/remote-request" && method === "POST") data = await cy.remoteSupportRequest(body);
            else if (url === "/api/support/control" && method === "POST") data = await cy.setSupportControlConsent(body);
            else if (url === "/api/support/input-lock" && method === "POST") data = await cy.setInputLock?.(body);
            else if (url === "/api/security/ice-config" && method === "GET") data = await cy.getIceServersConfig();
            else if (url === "/api/compute/state" && method === "GET") data = await cy.getComputeState();
            else if (url === "/api/compute/policy" && method === "POST") data = await cy.setComputePolicy(body);
            else if (url === "/api/compute/submit" && method === "POST") data = await cy.submitComputeJob(body);
            else if (url === "/api/compute/retry" && method === "POST") data = await cy.retryComputeJob(body);
            else if (url === "/api/compute/cancel" && method === "POST") data = await cy.cancelComputeJob(body);
            else if (url === "/api/compute/emergency-stop" && method === "POST") data = await cy.emergencyStopCompute();
            else if (url === "/api/scheduler/scans" && method === "GET") data = await cy.listScheduledScans();
            else if (url === "/api/scheduler/scans" && method === "POST") data = await cy.configureScheduledScan(body);
            else if (url === "/api/scheduler/run-now" && method === "POST") data = await cy.runScheduledScanNow(body);
            else if (url === "/api/scheduler/retention" && method === "GET") data = await cy.getRetentionHistory();
            else if (url === "/api/scheduler/retention" && method === "POST") data = await cy.runRetentionPruneNow(body);
            else if (url === "/api/remediation/state" && method === "GET") data = await cy.getRemediationState();
            else if (url === "/api/remediation/block-ip" && method === "POST") data = await cy.blockIpFirewall(body);
            else if (url === "/api/remediation/unblock-ip" && method === "POST") data = await cy.unblockIpFirewall(body);
            else if (url === "/api/remediation/kill-process" && method === "POST") data = await cy.killProcessSafe(body);
            else if (url === "/api/remediation/allowlist" && method === "POST") data = await cy.addAllowlistEntry(body);
            else if (url === "/api/remediation/allowlist/remove" && method === "POST") data = await cy.removeAllowlistEntry(body);
            else if (url === "/api/remediation/block-sender" && method === "POST") data = await cy.blockEmailSender(body);
            else if (url === "/api/remediation/unblock-sender" && method === "POST") data = await cy.unblockEmailSender(body);
            else if (url === "/api/remediation/report-phishing" && method === "POST") data = await cy.reportPhishingEmail(body);
            else if (url === "/api/remediation/undo" && method === "POST") data = await cy.undoRemediationAction(body);
            else if (url === "/api/alerts/correlated" && method === "GET") data = await cy.listCorrelatedAlerts();
            else if (url === "/api/alerts/evaluate" && method === "POST") data = await cy.evaluateAlertsNow();
            else if (url === "/api/alerts/acknowledge" && method === "POST") data = await cy.acknowledgeCorrelatedAlert(body);
            else if (url === "/api/alerts/snooze" && method === "POST") data = await cy.snoozeCorrelatedAlert(body);
            else if (url === "/api/alerts/clear" && method === "POST") data = await cy.clearCorrelatedAlert(body);
            else if (url === "/api/alerts/clear-acknowledged" && method === "POST") data = await cy.clearAcknowledgedAlerts();
            else if (url === "/api/alerts/test" && method === "POST") data = await cy.testAlertChannel(body);
            else if (url === "/api/admin/event-logs" && method === "POST") data = await cy.getEventLogs(body);
            else if (url === "/api/admin/startup-tasks" && method === "GET") data = await cy.listStartupAndTasks();
            else if (url === "/api/admin/startup-tasks/toggle" && method === "POST") data = await cy.toggleStartupOrTask(body);
            else if (url === "/api/admin/winget" && method === "GET") data = await cy.checkWingetUpdates();
            else if (url === "/api/admin/winget/upgrade" && method === "POST") data = await cy.runWingetUpgrade(body);
            else if (url === "/api/geoip/status" && method === "GET") data = await cy.getGeoIpStatus();
            else if (url === "/api/geoip/select" && method === "POST") data = await cy.selectGeoIpCsv();
            else if (url === "/api/geoip/lookup" && method === "POST") data = await cy.lookupIpGeo(body);
            else if (url === "/api/report/weekly" && method === "POST") data = await cy.generateWeeklyReport();
            else if (url === "/api/vault/capability" && method === "GET") data = await cy.getVaultCapability();
            else if (url === "/api/app/deep-link" && method === "GET") data = await cy.getPendingDeepLink?.();
            else if (url === "/api/app/deep-link/resolve" && method === "POST") data = await cy.resolveDeepLink?.(body);
            else if (url.startsWith("/api/virustotal")) {
                data = await cy.analyzeFile(url);
            }
            else {
              console.warn("Unmapped IPC route:", url);
              data = { error: "Unmapped route" };
            }
            return new Response(JSON.stringify(data), { 
              status: 200, 
              headers: { "Content-Type": "application/json" } 
            });
          } catch (e: any) {
            console.error("IPC Error for", url, e);
            return new Response(JSON.stringify({ error: e.message }), { 
              status: 500, 
              headers: { "Content-Type": "application/json" } 
            });
          }
        }
        
        return originalFetch(input, init);
      };
    }
    setMounted(true);
  }, []);

  if (!mounted) return null;
  return <>{children}</>;
}
