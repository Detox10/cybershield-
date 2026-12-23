"use client";

import React, { useEffect, useState } from "react";
import {
  Sliders,
  Save,
  Sun,
  Moon,
  Laptop,
  RotateCcw,
  Cpu,
  Gauge,
  Activity,
  Sparkles,
  CheckCircle2,
  KeyRound,
  Download,
  Upload,
  Shield,
  Keyboard,
  History,
  ShieldCheck,
  AlertTriangle,
  Trash2,
  Lock,
  FlaskConical,
  Globe,
  Wifi,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import { downloadCsvFile, downloadJsonFile } from "@/lib/exportUtils";
import {
  ThemeManager,
  ThemeMode,
  GlassPerformanceMode,
} from "@/tokens/themeManager";
import {
  GlassButton,
  GlassCard,
  MetricCard,
  SegmentedControl,
  StatusPill,
  StructuredDataTree,
  glassToast,
} from "@/components/glass";

export const SettingsFlow: React.FC = () => {
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);
  const [performanceMode, setPerformanceMode] = useState<GlassPerformanceMode>("auto");

  // Detection & Resource Governor State
  const [entropyThreshold, setEntropyThreshold] = useState(7.5);
  const [ebpfInterval, setEbpfInterval] = useState(250);
  const [governorMode, setGovernorMode] = useState<"NORMAL" | "BALANCED" | "LOW_RESOURCE">("NORMAL");
  const [cpuThreshold, setCpuThreshold] = useState(70);
  const [processCpuBudget, setProcessCpuBudget] = useState(15);
  const [memThreshold, setMemThreshold] = useState(95);
  const [maxConcurrentScans, setMaxConcurrentScans] = useState(2);
  const [liveGovernorStatus, setLiveGovernorStatus] = useState<any>(null);

  // OS Keychain API Keys, Privacy & Audit State
  const [apiKeysSummary, setApiKeysSummary] = useState<any>(null);
  const [keyStorageStatus, setKeyStorageStatus] = useState<any>(null);
  const [vtKeyInput, setVtKeyInput] = useState("");
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [openaiKeyInput, setOpenaiKeyInput] = useState("");
  const [hibpKeyInput, setHibpKeyInput] = useState("");
  const [retentionDays, setRetentionDays] = useState(30);
  const [privacyMasking, setPrivacyMasking] = useState(false);
  const [stunUrl, setStunUrl] = useState("");
  const [turnUrl, setTurnUrl] = useState("");
  const [turnUsername, setTurnUsername] = useState("");
  const [turnCredInput, setTurnCredInput] = useState("");
  const [maxTransferMb, setMaxTransferMb] = useState(50);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [savingKeyProvider, setSavingKeyProvider] = useState<string | null>(null);

  // Tamper-Evident Audit Integrity, Encrypted .csbackup & Wipe Data State
  const fetchTelemetryData = useTelemetryStore((s) => s.fetchData);
  const [integrityReport, setIntegrityReport] = useState<any>(null);
  const [isVerifyingIntegrity, setIsVerifyingIntegrity] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState("");
  const [isProcessingBackup, setIsProcessingBackup] = useState(false);
  const [showWipeModal, setShowWipeModal] = useState(false);
  const [wipeConfirmText, setWipeConfirmText] = useState("");
  const [isWiping, setIsWiping] = useState(false);

  // Prompt 4: Scheduled Scans, Retention History, Allowlist & Blocked Senders
  const [retentionHistory, setRetentionHistory] = useState<any[]>([]);
  const [isPruning, setIsPruning] = useState(false);
  const [scheduledScans, setScheduledScans] = useState<any[]>([]);
  const [allowlistEntries, setAllowlistEntries] = useState<any[]>([]);
  const [blockedSenders, setBlockedSenders] = useState<any[]>([]);
  const [updateStatus, setUpdateStatus] = useState<any>(null);

  // Prompt 6: Notification Channels, GeoIP CSV & Weekly PDF Settings
  const [notifyDesktop, setNotifyDesktop] = useState(true);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecretInput, setWebhookSecretInput] = useState("");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [telegramTokenInput, setTelegramTokenInput] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPassInput, setSmtpPassInput] = useState("");
  const [smtpTo, setSmtpTo] = useState("");
  const [outboundAlertThresholdMbps, setOutboundAlertThresholdMbps] = useState(50);
  const [weeklyReportEnabled, setWeeklyReportEnabled] = useState(false);
  const [geoIpStatus, setGeoIpStatus] = useState<any>(null);
  const [testingChannel, setTestingChannel] = useState<string | null>(null);
  const [labsComputeEnabled, setLabsComputeEnabled] = useState<boolean>(false);
  const [labsLoaded, setLabsLoaded] = useState<boolean>(false);
  const [isUpdatingLabs, setIsUpdatingLabs] = useState<boolean>(false);

  // Phase 2.4: Remote Support Network & Privacy Settings
  const [supportRelayEnabled, setSupportRelayEnabled] = useState<boolean>(true);
  const [supportRelayUrl, setSupportRelayUrl] = useState<string>("");
  const [supportPrivacyRelayOnly, setSupportPrivacyRelayOnly] = useState<boolean>(false);
  const [supportEffectiveIpPolicy, setSupportEffectiveIpPolicy] = useState<string>("default_public_interface_only");
  const [isSavingSupportNet, setIsSavingSupportNet] = useState<boolean>(false);
  const [isTestingRelay, setIsTestingRelay] = useState<boolean>(false);
  const [relayTestResult, setRelayTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const handleVerifyIntegrity = async () => {
    setIsVerifyingIntegrity(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.verifyAuditIntegrity
        ? await cy.verifyAuditIntegrity()
        : await fetch("/api/persistence/verify-integrity").then((r) => r.json());
      setIntegrityReport(res);
      if (res?.valid) {
        glassToast.success(
          "Audit Log Integrity Verified",
          `Matches anchor — Policy (${res.policyAudit?.count ?? 0}) & Support (${res.remoteSupportAudit?.count ?? 0}) chains intact.`
        );
      } else {
        glassToast.error(
          "Audit Tamper / Tail Missing Detected",
          res?.anchorSummary || res?.policyAudit?.reason || res?.remoteSupportAudit?.reason || "Chain verification failed"
        );
      }
    } catch (err: any) {
      glassToast.error("Integrity Check Failed", String(err));
    } finally {
      setIsVerifyingIntegrity(false);
    }
  };

  const handleEncryptedBackup = async () => {
    if (backupPassphrase.length < 6) {
      glassToast.warning("Passphrase Too Short", "Enter at least 6 characters to encrypt the .csbackup archive.");
      return;
    }
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.exportCsBackup) {
      glassToast.error("Desktop Required", "Encrypted .csbackup export requires Electron desktop runtime.");
      return;
    }
    setIsProcessingBackup(true);
    try {
      const res = await cy.exportCsBackup({ passphrase: backupPassphrase });
      if (res?.canceled) return;
      if (res?.ok) {
        setBackupPassphrase("");
        glassToast.success("Encrypted .csbackup Exported", `Saved AES-256-GCM archive cleanly.`);
        await loadKeychainAndAudit();
      } else {
        glassToast.error("Backup Export Failed", res?.error || "Failed");
      }
    } finally {
      setIsProcessingBackup(false);
    }
  };

  const handleEncryptedRestore = async () => {
    if (!backupPassphrase) {
      glassToast.warning("Passphrase Required", "Enter the passphrase used when creating the .csbackup file.");
      return;
    }
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.importCsBackup) {
      glassToast.error("Desktop Required", "Encrypted .csbackup restore requires Electron desktop runtime.");
      return;
    }
    setIsProcessingBackup(true);
    try {
      const res = await cy.importCsBackup({ passphrase: backupPassphrase });
      if (res?.canceled) return;
      if (res?.ok) {
        setBackupPassphrase("");
        await fetchTelemetryData();
        await loadKeychainAndAudit();
        glassToast.success("Encrypted .csbackup Restored", "SQLite records restored and integrity audited.");
      } else {
        glassToast.error("Restore Rejected", res?.error || "Invalid passphrase or tampered file");
      }
    } finally {
      setIsProcessingBackup(false);
    }
  };

  const handleWipeAllData = async () => {
    if (wipeConfirmText.trim().toUpperCase() !== "DELETE") return;
    setIsWiping(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.deleteAllUserData
        ? await cy.deleteAllUserData()
        : await fetch("/api/persistence/wipe", { method: "POST" }).then((r) => r.json());
      if (res?.ok) {
        setShowWipeModal(false);
        setWipeConfirmText("");
        setIntegrityReport(null);
        await fetchTelemetryData();
        await loadKeychainAndAudit();
        glassToast.success("All Local Data Deleted", "SQLite tables cleared and fresh genesis audit record written.");
      } else {
        glassToast.error("Delete Failed", res?.error || "Unable to wipe local database");
      }
    } finally {
      setIsWiping(false);
    }
  };

  const loadKeychainAndAudit = async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.getApiKeysSummary) setApiKeysSummary(await cy.getApiKeysSummary());
      if (cy?.getKeyStorageStatus) setKeyStorageStatus(await cy.getKeyStorageStatus());
      if (cy?.getUserSettings) {
        const s = await cy.getUserSettings();
        if (s?.retentionDays) setRetentionDays(s.retentionDays);
        if (typeof s?.privacyMasking === "boolean") setPrivacyMasking(s.privacyMasking);
        if (typeof s?.stunUrl === "string") setStunUrl(s.stunUrl);
        if (typeof s?.turnUrl === "string") setTurnUrl(s.turnUrl);
        if (typeof s?.turnUsername === "string") setTurnUsername(s.turnUsername);
        if (s?.maxTransferMb) setMaxTransferMb(s.maxTransferMb);
        if (typeof s?.notifyDesktop === "boolean") setNotifyDesktop(s.notifyDesktop);
        if (typeof s?.webhookUrl === "string") setWebhookUrl(s.webhookUrl);
        if (typeof s?.telegramChatId === "string") setTelegramChatId(s.telegramChatId);
        if (typeof s?.smtpHost === "string") setSmtpHost(s.smtpHost);
        if (s?.smtpPort) setSmtpPort(s.smtpPort);
        if (typeof s?.smtpSecure === "boolean") setSmtpSecure(s.smtpSecure);
        if (typeof s?.smtpUser === "string") setSmtpUser(s.smtpUser);
        if (typeof s?.smtpTo === "string") setSmtpTo(s.smtpTo);
        if (s?.outboundAlertThresholdMbps) setOutboundAlertThresholdMbps(s.outboundAlertThresholdMbps);
        if (typeof s?.weeklyReportEnabled === "boolean") setWeeklyReportEnabled(s.weeklyReportEnabled);
      }
      if (cy?.getGeoIpStatus) {
        setGeoIpStatus(await cy.getGeoIpStatus());
      }
      if (cy?.getAuditLogs) {
        const logs = await cy.getAuditLogs(25);
        if (Array.isArray(logs)) setAuditLogs(logs);
      }
      if (cy?.getRetentionHistory) {
        const hist = await cy.getRetentionHistory(15);
        if (Array.isArray(hist)) setRetentionHistory(hist);
      }
      if (cy?.listScheduledScans) {
        const sc = await cy.listScheduledScans();
        if (Array.isArray(sc)) setScheduledScans(sc);
      }
      if (cy?.getRemediationState) {
        const rem = await cy.getRemediationState();
        if (rem) {
          setAllowlistEntries(Array.isArray(rem.allowlist) ? rem.allowlist : []);
          setBlockedSenders(Array.isArray(rem.blockedSenders) ? rem.blockedSenders : []);
        }
      }
      if (cy?.getUpdateStatus) {
        setUpdateStatus(await cy.getUpdateStatus());
      }
      if (cy?.getLabsFlags) {
        const labs = await cy.getLabsFlags();
        setLabsComputeEnabled(Boolean(labs?.computePoolEnabled));
      }
      if (cy?.getSupportNetworkSettings) {
        const sn = await cy.getSupportNetworkSettings();
        if (sn?.ok) {
          setSupportRelayEnabled(Boolean(sn.relayEnabled));
          setSupportRelayUrl(typeof sn.relayUrl === "string" ? sn.relayUrl : "");
          setSupportPrivacyRelayOnly(Boolean(sn.privacyRelayOnly));
          if (sn.effectiveIpPolicy) setSupportEffectiveIpPolicy(String(sn.effectiveIpPolicy));
        }
      }
    } catch (_) {}
  };

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.getLabsFlags) {
      cy.getLabsFlags()
        .then((labs: any) => {
          setLabsComputeEnabled(Boolean(labs?.computePoolEnabled));
          setLabsLoaded(true);
        })
        .catch(() => setLabsLoaded(true));
    } else {
      setLabsLoaded(true);
    }
    loadKeychainAndAudit();
    if (cy?.onLabsFlagsChanged) {
      return cy.onLabsFlagsChanged((flags: any) => {
        setLabsComputeEnabled(Boolean(flags?.computePoolEnabled));
        setLabsLoaded(true);
      });
    }
  }, []);

  const handleToggleLabsCompute = async () => {
    if (isUpdatingLabs) return;
    setIsUpdatingLabs(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const nextVal = !labsComputeEnabled;
      const res = cy?.setLabsFlags
        ? await cy.setLabsFlags({ computePoolEnabled: nextVal })
        : await fetch("/api/settings/labs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ computePoolEnabled: nextVal }),
          }).then((r) => r.json());
      if (res?.ok) {
        setLabsComputeEnabled(Boolean(res.computePoolEnabled));
        glassToast.info(
          res.computePoolEnabled ? "Labs: Compute Pool Enabled" : "Labs: Compute Pool Disabled",
          res.computePoolEnabled
            ? "Compute Pool is now visible in the sidebar."
            : "Compute Pool is hidden and all background workers were halted."
        );
        await loadKeychainAndAudit();
      } else {
        glassToast.error("Labs Setting Error", res?.error || "Unable to update Labs flag");
      }
    } finally {
      setIsUpdatingLabs(false);
    }
  };

  const handleUpdateSupportNetworkSettings = async (patch: {
    relayEnabled?: boolean;
    relayUrl?: string;
    privacyRelayOnly?: boolean;
  }) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.setSupportNetworkSettings) return;
    setIsSavingSupportNet(true);
    try {
      const res = await cy.setSupportNetworkSettings(patch);
      if (res?.ok) {
        setSupportRelayEnabled(Boolean(res.relayEnabled));
        setSupportRelayUrl(typeof res.relayUrl === "string" ? res.relayUrl : "");
        setSupportPrivacyRelayOnly(Boolean(res.privacyRelayOnly));
        if (res.effectiveIpPolicy) setSupportEffectiveIpPolicy(String(res.effectiveIpPolicy));
        glassToast.success(
          "Support Network Settings Saved",
          !res.relayEnabled
            ? "Internet relay disabled (local network only)."
            : res.privacyRelayOnly
              ? "Privacy Mode active: peer IP addresses hidden via relay."
              : "Protected network defaults active."
        );
        await loadKeychainAndAudit();
      } else {
        glassToast.error("Invalid Support Network Setting", res?.error || "Could not update network settings");
      }
    } finally {
      setIsSavingSupportNet(false);
    }
  };

  const handleTestRelayConnection = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.testSupportRelayHealth) return;
    setIsTestingRelay(true);
    setRelayTestResult(null);
    try {
      const res = await cy.testSupportRelayHealth({ relayUrl: supportRelayUrl.trim() });
      if (res?.ok) {
        const msg = `Connected cleanly (${res.latencyMs ?? 0}ms, relay ${res.version || "v1"})`;
        setRelayTestResult({ ok: true, message: msg });
        glassToast.success("Relay Reachable", msg);
      } else {
        const msg = res?.error || "Relay health check failed";
        setRelayTestResult({ ok: false, message: msg });
        glassToast.error("Relay Check Failed", msg);
      }
    } finally {
      setIsTestingRelay(false);
    }
  };

  const handleSaveApiKey = async (
    provider: "virustotal" | "gemini" | "openai" | "hibp" | "turn" | "smtp_pass" | "telegram_token" | "webhook_secret",
    value: string
  ) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.saveApiKey) return;
    setSavingKeyProvider(provider);
    try {
      const res = await cy.saveApiKey({ provider, apiKey: value });
      if (res?.ok) {
        glassToast.success(
          value.trim() ? `${provider.toUpperCase()} Secret Saved` : `${provider.toUpperCase()} Secret Cleared`,
          value.trim() ? `Encrypted via ${res.protection}` : "Removed from local keystore"
        );
        if (provider === "virustotal") setVtKeyInput("");
        if (provider === "gemini") setGeminiKeyInput("");
        if (provider === "openai") setOpenaiKeyInput("");
        if (provider === "hibp") setHibpKeyInput("");
        if (provider === "turn") setTurnCredInput("");
        if (provider === "smtp_pass") setSmtpPassInput("");
        if (provider === "telegram_token") setTelegramTokenInput("");
        if (provider === "webhook_secret") setWebhookSecretInput("");
        await loadKeychainAndAudit();
      } else {
        glassToast.error("Key Storage Error", res?.error || "Failed");
      }
    } finally {
      setSavingKeyProvider(null);
    }
  };

  const handleTestNotificationChannel = async (channel: "desktop" | "webhook" | "telegram" | "smtp") => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.testAlertChannel) return;
    setTestingChannel(channel);
    try {
      const res = await cy.testAlertChannel({ channel });
      if (res?.ok) {
        glassToast.success(`${channel.toUpperCase()} Test Sent`, res.message || `Status HTTP ${res.statusCode || 200}`);
      } else {
        glassToast.error(`${channel.toUpperCase()} Test Failed`, res?.error || "Delivery failed");
      }
    } finally {
      setTestingChannel(null);
    }
  };

  const handleDownloadBackup = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const backup = cy?.exportConfigBackup ? await cy.exportConfigBackup() : { exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cybershield-settings-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    glassToast.success("Config Backup Exported", "Saved settings backup JSON (keys remain safely masked).");
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.restoreConfigBackup ? await cy.restoreConfigBackup(parsed) : null;
      if (res?.ok) {
        glassToast.success("Settings Restored", "Applied configuration backup locally.");
        await loadKeychainAndAudit();
      } else {
        glassToast.error("Restore Failed", res?.error || "Invalid backup format");
      }
    } catch (err: any) {
      glassToast.error("Import Error", String(err));
    }
  };

  useEffect(() => {
    const currentTheme = ThemeManager.getTheme();
    setThemeMode(currentTheme.mode);
    setReducedMotion(Boolean(currentTheme.reducedMotion));
    setPerformanceMode(currentTheme.performanceMode || "auto");

    const savedEntropy = localStorage.getItem("cybershield_entropy_threshold");
    if (savedEntropy) setEntropyThreshold(Number.parseFloat(savedEntropy));
    const savedEbpf = localStorage.getItem("cybershield_ebpf_interval");
    if (savedEbpf) setEbpfInterval(Number.parseInt(savedEbpf, 10));
    const savedCpu = localStorage.getItem("cybershield_cpu_threshold");
    if (savedCpu) setCpuThreshold(Number.parseInt(savedCpu, 10));
    const savedMode = localStorage.getItem("cybershield_governor_mode") as any;
    if (savedMode) setGovernorMode(savedMode);
    const savedProcBudget = localStorage.getItem("cybershield_proc_budget");
    if (savedProcBudget) setProcessCpuBudget(Number.parseInt(savedProcBudget, 10));
    const savedMem = localStorage.getItem("cybershield_mem_threshold");
    if (savedMem) setMemThreshold(Number.parseInt(savedMem, 10));
    const savedConcurrency = localStorage.getItem("cybershield_scan_concurrency");
    if (savedConcurrency) setMaxConcurrentScans(Number.parseInt(savedConcurrency, 10));

    const fetchGov = async () => {
      try {
        const res = await fetch("/api/governor");
        if (res.ok) {
          const data = await res.json();
          setLiveGovernorStatus(data);
          if (data.mode && !savedMode) setGovernorMode(data.mode);
          if (data.cpuThreshold && !savedCpu) setCpuThreshold(data.cpuThreshold);
          if (data.processCpuBudget && !savedProcBudget) setProcessCpuBudget(data.processCpuBudget);
          if (data.memThreshold && !savedMem) setMemThreshold(data.memThreshold);
          if (data.maxConcurrentScans && !savedConcurrency) setMaxConcurrentScans(data.maxConcurrentScans);
        }
      } catch (_) {}
    };
    fetchGov();
    const interval = setInterval(fetchGov, 2500);
    return () => clearInterval(interval);
  }, []);

  const applyThemePatch = (patch: Partial<{ mode: ThemeMode; reducedMotion: boolean; performanceMode: GlassPerformanceMode }>) => {
    const cur = ThemeManager.getTheme();
    ThemeManager.applyTheme({
      ...cur,
      mode: patch.mode ?? themeMode,
      reducedMotion: patch.reducedMotion ?? reducedMotion,
      performanceMode: patch.performanceMode ?? performanceMode,
    });
  };

  const handleGovernorModeSelect = (nextMode: "NORMAL" | "BALANCED" | "LOW_RESOURCE") => {
    setGovernorMode(nextMode);
    if (nextMode === "LOW_RESOURCE" && performanceMode === "auto") {
      ThemeManager.syncGovernorLowResource(true);
    } else if (performanceMode === "auto") {
      ThemeManager.syncGovernorLowResource(false);
    }
  };

  const handleResetToDefaults = async () => {
    const defaultConf = ThemeManager.resetToDefault();
    setThemeMode(defaultConf.mode);
    setReducedMotion(false);
    setPerformanceMode("auto");
    setEntropyThreshold(7.5);
    setEbpfInterval(250);
    setCpuThreshold(70);
    setGovernorMode("NORMAL");
    setProcessCpuBudget(15);
    setMemThreshold(95);
    setMaxConcurrentScans(2);

    localStorage.setItem("cybershield_entropy_threshold", "7.5");
    localStorage.setItem("cybershield_ebpf_interval", "250");
    localStorage.setItem("cybershield_cpu_threshold", "70");
    localStorage.setItem("cybershield_governor_mode", "NORMAL");
    localStorage.setItem("cybershield_proc_budget", "15");
    localStorage.setItem("cybershield_mem_threshold", "95");
    localStorage.setItem("cybershield_scan_concurrency", "2");

    try {
      await fetch("/api/governor/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "NORMAL",
          cpuThreshold: 70,
          processCpuBudget: 15,
          memThreshold: 95,
          maxConcurrentScans: 2,
        }),
      });
    } catch (_) {}

    glassToast.info("Restored Default Preferences", "Light Glass & Normal Resource Governor active");
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("cybershield_entropy_threshold", entropyThreshold.toString());
    localStorage.setItem("cybershield_ebpf_interval", ebpfInterval.toString());
    localStorage.setItem("cybershield_cpu_threshold", cpuThreshold.toString());
    localStorage.setItem("cybershield_governor_mode", governorMode);
    localStorage.setItem("cybershield_proc_budget", processCpuBudget.toString());
    localStorage.setItem("cybershield_mem_threshold", memThreshold.toString());
    localStorage.setItem("cybershield_scan_concurrency", maxConcurrentScans.toString());

    try {
      await fetch("/api/governor/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: governorMode,
          cpuThreshold,
          processCpuBudget,
          memThreshold,
          maxConcurrentScans,
        }),
      });
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.updateUserSettings) {
        await cy.updateUserSettings({
          retentionDays,
          privacyMasking,
          stunUrl,
          turnUrl,
          turnUsername,
          maxTransferMb,
          cpuAlertThreshold: cpuThreshold,
          ramAlertThreshold: memThreshold,
          notifyDesktop,
          webhookUrl,
          telegramChatId,
          smtpHost,
          smtpPort,
          smtpSecure,
          smtpUser,
          smtpTo,
          outboundAlertThresholdMbps,
          weeklyReportEnabled,
        });
      }
      await loadKeychainAndAudit();
    } catch (_) {}

    applyThemePatch({ mode: themeMode, reducedMotion, performanceMode });
    glassToast.success("Preferences Saved", "Theme, accessibility, and Resource Governor updated.");
  };

  return (
    <form onSubmit={handleSaveConfig} className="space-y-4">
      {/* Live Resource Governor Metric Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Governor Mode"
          value={liveGovernorStatus?.mode || governorMode}
          delta={liveGovernorStatus?.isThrottled ? "Throttling Active" : "Operating Normally"}
          deltaTone={liveGovernorStatus?.isThrottled ? "warn" : "healthy"}
          icon={<Gauge className="w-4 h-4" />}
        />
        <MetricCard
          label="System CPU Load"
          value={
            liveGovernorStatus?.systemCpuPercent !== undefined
              ? `${liveGovernorStatus.systemCpuPercent}%`
              : null
          }
          delta={`Threshold: ${cpuThreshold}%`}
          icon={<Cpu className="w-4 h-4" />}
        />
        <MetricCard
          label="CyberShield Process Budget"
          value={
            liveGovernorStatus?.processCpuPercent !== undefined
              ? `${liveGovernorStatus.processCpuPercent}%`
              : null
          }
          delta={`${liveGovernorStatus?.processMemMb ?? "—"} MB working set`}
          icon={<Activity className="w-4 h-4" />}
        />
        <MetricCard
          label="Active Concurrent Scans"
          value={`${liveGovernorStatus?.activeScans ?? 0} / ${maxConcurrentScans}`}
          delta={`Queue: ${liveGovernorStatus?.queuedScans ?? 0} waiting`}
          icon={<Sliders className="w-4 h-4" />}
        />
      </div>

      {/* Appearance & Accessibility (Theme, Reduced Motion, Blur Performance Mode) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <GlassCard
          title="Glassmorphism Theme & Accessibility"
          subtitle="Unified across every page in Light Glass or Dark Glass"
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Color Theme
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Light Glass (pastel mint/lavender/sky) or Dark Glass
                </div>
              </div>
              <SegmentedControl<ThemeMode>
                ariaLabel="Theme mode"
                value={themeMode}
                onChange={(m) => {
                  setThemeMode(m);
                  applyThemePatch({ mode: m });
                }}
                options={[
                  { id: "light", label: "Light Glass" },
                  { id: "dark", label: "Dark Glass" },
                  { id: "system", label: "System" },
                ]}
              />
            </div>

            <div
              className="pt-3 border-t flex flex-wrap items-center justify-between gap-3"
              style={{ borderColor: "var(--cs-border-subtle)" }}
            >
              <div>
                <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                  <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                  <span>Blur / Performance Mode</span>
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Auto disables backdrop-filter blur (`0px`) whenever Resource Governor enters LOW_RESOURCE
                </div>
              </div>
              <SegmentedControl<GlassPerformanceMode>
                ariaLabel="Blur performance mode"
                value={performanceMode}
                onChange={(pm) => {
                  setPerformanceMode(pm);
                  applyThemePatch({ performanceMode: pm });
                }}
                options={[
                  { id: "auto", label: "Auto (Governor)" },
                  { id: "glass", label: "Full Blur" },
                  { id: "low-resource", label: "Opaque (0px)" },
                ]}
              />
            </div>

            <label
              className="pt-3 border-t flex items-center justify-between gap-3 cursor-pointer"
              style={{ borderColor: "var(--cs-border-subtle)" }}
            >
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Reduced Motion
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Disable spring animations and transitions across all glass surfaces
                </div>
              </div>
              <input
                type="checkbox"
                checked={reducedMotion}
                onChange={(e) => {
                  setReducedMotion(e.target.checked);
                  applyThemePatch({ reducedMotion: e.target.checked });
                }}
                className="w-4 h-4 accent-[#2F5BFF] cursor-pointer"
              />
            </label>
          </div>
        </GlassCard>

        {/* Resource Governor & Thresholds */}
        <GlassCard
          title="Resource Governor Policy"
          subtitle="Adaptive CPU/RAM throttling & scan concurrency limits"
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Governor Profile
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  LOW_RESOURCE reduces polling frequency and disables glass blur when in Auto mode
                </div>
              </div>
              <SegmentedControl<"NORMAL" | "BALANCED" | "LOW_RESOURCE">
                ariaLabel="Resource governor mode"
                value={governorMode}
                onChange={handleGovernorModeSelect}
                options={[
                  { id: "NORMAL", label: "Normal" },
                  { id: "BALANCED", label: "Balanced" },
                  { id: "LOW_RESOURCE", label: "Low Resource" },
                ]}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Host CPU Threshold</span>
                  <span className="font-mono font-bold">{cpuThreshold}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={95}
                  value={cpuThreshold}
                  onChange={(e) => setCpuThreshold(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Process CPU Soft Budget</span>
                  <span className="font-mono font-bold">{processCpuBudget}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={50}
                  value={processCpuBudget}
                  onChange={(e) => setProcessCpuBudget(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Memory Pressure Cap</span>
                  <span className="font-mono font-bold">{memThreshold}%</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={98}
                  value={memThreshold}
                  onChange={(e) => setMemThreshold(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Max Concurrent Scans</span>
                  <span className="font-mono font-bold">{maxConcurrentScans}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={4}
                  value={maxConcurrentScans}
                  onChange={(e) => setMaxConcurrentScans(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>
            </div>
          </div>
        </GlassCard>
      </div>

      {/* OS Keychain API Keys, Privacy & Retention */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7">
          <GlassCard
            title="OS Keychain API Integrations &amp; Key Protection"
            subtitle={
              apiKeysSummary?.keychainAvailable
                ? "Encrypted via Electron OS safeStorage (DPAPI). Secrets never return to UI in plaintext."
                : "OS safeStorage unavailable — fallback file protection active (unprotected against same-user malware)."
            }
          >
            <div className="space-y-3 text-xs">
              {/* Key-at-Rest Protection Status Summary (API Keystore + LAN TLS Private Key) */}
              <div className="p-3 rounded-2xl border cs-glass-subtle flex flex-wrap items-center justify-between gap-2" style={{ borderColor: "var(--cs-border-subtle)" }}>
                <div className="space-y-1">
                  <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    Local Key-at-Rest Protection Status
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                    API Keystore:{" "}
                    <strong>
                      {keyStorageStatus?.apiKeystore?.storageMode === "safeStorage" || apiKeysSummary?.keychainAvailable
                        ? "OS safeStorage (DPAPI)"
                        : "Fallback Keystore (Unprotected vs same-user malware)"}
                    </strong>{" "}
                    · LAN TLS Key:{" "}
                    <strong>
                      {(keyStorageStatus?.tlsKey?.storageMode || apiKeysSummary?.tlsKeyProtection?.storageMode) === "safeStorage"
                        ? "OS safeStorage (lan-key.enc)"
                        : (keyStorageStatus?.tlsKey?.storageMode || apiKeysSummary?.tlsKeyProtection?.storageMode) === "plaintext-fallback"
                        ? "Plaintext Fallback (lan-key.pem · Unprotected vs same-user malware)"
                        : "Checking..."}
                    </strong>
                  </div>
                </div>
                <StatusPill
                  tone={
                    (keyStorageStatus?.tlsKey?.protectedAtRest ?? apiKeysSummary?.tlsKeyProtection?.protectedAtRest) &&
                    Boolean(apiKeysSummary?.keychainAvailable)
                      ? "healthy"
                      : "warn"
                  }
                  label={
                    (keyStorageStatus?.tlsKey?.protectedAtRest ?? apiKeysSummary?.tlsKeyProtection?.protectedAtRest) &&
                    Boolean(apiKeysSummary?.keychainAvailable)
                      ? "safeStorage Active"
                      : "Fallback Active"
                  }
                />
              </div>
              {[
                {
                  id: "virustotal" as const,
                  label: "VirusTotal v3 Hash Lookup Key",
                  val: vtKeyInput,
                  setVal: setVtKeyInput,
                  placeholder: "Paste VirusTotal API key (optional)",
                },
                {
                  id: "gemini" as const,
                  label: "Google Gemini AI Explainer Key",
                  val: geminiKeyInput,
                  setVal: setGeminiKeyInput,
                  placeholder: "Paste Gemini API key (optional, offline fallback built-in)",
                },
                {
                  id: "openai" as const,
                  label: "OpenAI Alert Explainer Key",
                  val: openaiKeyInput,
                  setVal: setOpenaiKeyInput,
                  placeholder: "Paste OpenAI API key (optional)",
                },
                {
                  id: "hibp" as const,
                  label: "HaveIBeenPwned API Key (Optional Email Breach Check)",
                  val: hibpKeyInput,
                  setVal: setHibpKeyInput,
                  placeholder: "Paste HIBP API key (optional; k-anonymity password check is keyless)",
                },
                {
                  id: "turn" as const,
                  label: "TURN Server Credential (Keychain Protected)",
                  val: turnCredInput,
                  setVal: setTurnCredInput,
                  placeholder: "TURN password / HMAC secret (encrypted via safeStorage)",
                },
              ].map((item) => {
                const info = apiKeysSummary?.keys?.[item.id];
                return (
                  <div key={item.id} className="p-3 rounded-2xl cs-glass-subtle space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                        <KeyRound className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                        <span>{item.label}</span>
                      </span>
                      <StatusPill
                        tone={info?.configured ? "healthy" : "neutral"}
                        label={info?.configured ? `Configured (${info.last4})` : "Not Set"}
                      />
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={item.val}
                        onChange={(e) => item.setVal(e.target.value)}
                        placeholder={item.placeholder}
                        className="flex-1 h-8 px-3 rounded-xl border text-xs cs-glass"
                        style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                      />
                      <GlassButton
                        variant="primary"
                        size="sm"
                        loading={savingKeyProvider === item.id}
                        onClick={() => handleSaveApiKey(item.id, item.val)}
                      >
                        Save
                      </GlassButton>
                      {info?.configured && (
                        <GlassButton
                          variant="danger"
                          size="sm"
                          onClick={() => handleSaveApiKey(item.id, "")}
                        >
                          Clear
                        </GlassButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        </div>

        <div className="xl:col-span-5 space-y-4">
          <GlassCard title="Privacy, Retention &amp; Backup" subtitle="Local log retention &amp; portable config export">
            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Local Telemetry Retention (Days)</span>
                  <span className="font-mono font-bold">{retentionDays}d</span>
                </div>
                <input
                  type="range"
                  min={7}
                  max={180}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <div className="p-3 rounded-2xl cs-glass-subtle space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                      SQLite Auto-Pruning &amp; Scheduled Scans
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      Prunes scans, alerts, emails &amp; telemetry &gt; {retentionDays}d; open incidents &amp; audit chains preserved.
                    </div>
                  </div>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    loading={isPruning}
                    onClick={async () => {
                      setIsPruning(true);
                      try {
                        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                        const res = cy?.runRetentionPruneNow
                          ? await cy.runRetentionPruneNow({ retentionDays })
                          : await fetch("/api/scheduler/retention", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ retentionDays }),
                            }).then((r) => r.json());
                        if (res?.ok) {
                          glassToast.success("Retention Prune Complete", res.summary);
                          await loadKeychainAndAudit();
                        } else {
                          glassToast.error("Retention Prune Failed", res?.error || "Failed");
                        }
                      } finally {
                        setIsPruning(false);
                      }
                    }}
                  >
                    Run Retention Prune Now
                  </GlassButton>
                </div>
                {scheduledScans[0] && (
                  <div className="text-[11px] font-mono pt-1 border-t" style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-secondary)" }}>
                    Scheduled Folder ({scheduledScans[0].frequency}): {scheduledScans[0].nextRunAt ? `Next run ${new Date(scheduledScans[0].nextRunAt).toLocaleString()}` : "Paused"}
                  </div>
                )}
                {retentionHistory.length > 0 && (
                  <div className="text-[10px] font-mono space-y-1 pt-1 border-t" style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-muted)" }}>
                    <div>Last Prune: {new Date(retentionHistory[0].ranAt).toLocaleString()}</div>
                    <div>{retentionHistory[0].summary}</div>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-2xl cs-glass-subtle space-y-2 text-xs">
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  WebRTC STUN/TURN &amp; Co-Work Transfer Cap
                </div>
                <input
                  type="text"
                  value={stunUrl}
                  onChange={(e) => setStunUrl(e.target.value)}
                  placeholder="Optional STUN URL (e.g. stun:turn.example.com:3478)"
                  className="w-full h-8 px-2.5 rounded-xl border text-xs font-mono cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={turnUrl}
                    onChange={(e) => setTurnUrl(e.target.value)}
                    placeholder="Optional TURN URL (turns:...:5349)"
                    className="h-8 px-2.5 rounded-xl border text-xs font-mono cs-glass"
                    style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                  />
                  <input
                    type="text"
                    value={turnUsername}
                    onChange={(e) => setTurnUsername(e.target.value)}
                    placeholder="TURN Username"
                    className="h-8 px-2.5 rounded-xl border text-xs font-mono cs-glass"
                    style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between">
                    <span style={{ color: "var(--cs-text-secondary)" }}>Max Support File Transfer Size</span>
                    <span className="font-mono font-bold">{maxTransferMb} MB</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={250}
                    step={5}
                    value={maxTransferMb}
                    onChange={(e) => setMaxTransferMb(Number(e.target.value))}
                    className="w-full accent-[#2F5BFF] cursor-pointer"
                  />
                </label>
              </div>

              <div className="p-3 rounded-2xl cs-glass-subtle flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                    <Shield className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                    <span>Default Screen Privacy Masking</span>
                  </div>
                  <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    Auto-enable sensitive blur overlay during Attended Support
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={privacyMasking}
                  onChange={(e) => setPrivacyMasking(e.target.checked)}
                  className="w-4 h-4 accent-[#2F5BFF] cursor-pointer"
                />
              </div>

              <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                <div className="text-[11px] font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                  <Lock className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                  <span>Encrypted Full Data Backup (.csbackup · AES-256-GCM)</span>
                </div>
                <input
                  type="password"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  placeholder="Enter backup passphrase (min 6 chars)..."
                  className="w-full h-8 px-3 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <div className="flex flex-wrap gap-2">
                  <GlassButton
                    variant="primary"
                    size="sm"
                    loading={isProcessingBackup}
                    onClick={handleEncryptedBackup}
                    icon={<Download className="w-3.5 h-3.5" />}
                  >
                    Export .csbackup
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    loading={isProcessingBackup}
                    onClick={handleEncryptedRestore}
                    icon={<Upload className="w-3.5 h-3.5" />}
                  >
                    Restore .csbackup
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={handleDownloadBackup}
                  >
                    Config JSON
                  </GlassButton>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium cs-glass-elevated cursor-pointer">
                    <span>Import Config</span>
                    <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
                  </label>
                </div>
              </div>

              <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-2" style={{ borderColor: "var(--cs-border-subtle)" }}>
                <div>
                  <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    Offline GeoIP CSV Database
                  </div>
                  <div className="text-[11px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                    {geoIpStatus?.loaded
                      ? geoIpStatus.isStarter
                        ? `${geoIpStatus.count.toLocaleString()} built-in starter prefixes loaded (import a full GeoIP CSV for global coverage)`
                        : `${geoIpStatus.count.toLocaleString()} custom prefixes loaded (${geoIpStatus.path})`
                      : "No local GeoIP CSV loaded"}
                  </div>
                </div>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    const cy = (window as any).cybershield;
                    if (!cy?.selectGeoIpCsv) return;
                    const res = await cy.selectGeoIpCsv();
                    if (res?.canceled) return;
                    if (res?.ok) {
                      setGeoIpStatus(res);
                      glassToast.success("GeoIP CSV Loaded", `${res.count.toLocaleString()} prefixes indexed offline`);
                    } else {
                      glassToast.error("GeoIP Load Failed", res?.error || "Invalid CSV");
                    }
                  }}
                >
                  Load CSV
                </GlassButton>
              </div>

              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl cs-glass-subtle">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={weeklyReportEnabled}
                    onChange={(e) => setWeeklyReportEnabled(e.target.checked)}
                    className="accent-[#2F5BFF]"
                  />
                  <span>Auto-generate 7-day Security PDF Report weekly</span>
                </label>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  onClick={() => window.dispatchEvent(new CustomEvent("cs2:open-onboarding"))}
                >
                  Setup Wizard
                </GlassButton>
              </div>

              <div className="pt-2 border-t flex items-center justify-between gap-2" style={{ borderColor: "var(--cs-border-subtle)" }}>
                <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Erase SQLite telemetry, incidents, scans &amp; credits
                </span>
                <GlassButton
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setWipeConfirmText("");
                    setShowWipeModal(true);
                  }}
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                >
                  Delete all my data
                </GlassButton>
              </div>
              {updateStatus && (
                <div className="p-2.5 rounded-xl cs-glass-subtle flex items-center justify-between gap-2 text-[11px]">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Auto-Update &amp; Code Signing:</span>
                  <StatusPill
                    tone={updateStatus.autoUpdateEnabled ? "healthy" : "warn"}
                    label={updateStatus.notice || "Auto-update disabled: installer is unsigned"}
                  />
                </div>
              )}
            </div>
          </GlassCard>

          <GlassCard title="Keyboard Shortcuts" subtitle="Quick navigation controls">
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {[
                { key: "Ctrl + K", desc: "Command Palette Search" },
                { key: "Esc", desc: "Close Drawer / Modal" },
                { key: "← / →", desc: "Switch Segmented Tabs" },
                { key: "Drag", desc: "Reorder Widgets & Graph" },
              ].map((sc) => (
                <div key={sc.key} className="p-2.5 rounded-xl cs-glass-subtle flex items-center gap-2">
                  <Keyboard className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--cs-accent)" }} />
                  <div>
                    <div className="font-mono font-bold">{sc.key}</div>
                    <div style={{ color: "var(--cs-text-muted)" }}>{sc.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      </div>

      {/* Notification Channels & Real Alert Correlation Rules */}
      <GlassCard
        title="Alert Correlation Rules &amp; Notification Channels"
        subtitle="Real Desktop, Webhook (HMAC-SHA256), Telegram Bot, and SMTP TLS delivery; secrets encrypted via OS keychain"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-2xl cs-glass-subtle">
              <label className="flex items-center gap-2 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={notifyDesktop}
                  onChange={(e) => setNotifyDesktop(e.target.checked)}
                  className="accent-[#2F5BFF]"
                />
                <span>Windows Desktop Toast Alerts</span>
              </label>
              <GlassButton
                variant="secondary"
                size="sm"
                loading={testingChannel === "desktop"}
                onClick={() => handleTestNotificationChannel("desktop")}
              >
                Send Test
              </GlassButton>
            </div>

            <label className="block space-y-1 p-3 rounded-2xl cs-glass-subtle">
              <div className="flex justify-between">
                <span>Large Outbound Transfer Alert Threshold (Mbps)</span>
                <span className="font-mono font-bold">{outboundAlertThresholdMbps} Mbps</span>
              </div>
              <input
                type="range"
                min={5}
                max={500}
                value={outboundAlertThresholdMbps}
                onChange={(e) => setOutboundAlertThresholdMbps(Number(e.target.value))}
                className="w-full accent-[#2F5BFF]"
              />
            </label>

            <div className="p-3 rounded-2xl cs-glass-subtle space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold">HTTPS Webhook</span>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={testingChannel === "webhook"}
                  onClick={() => handleTestNotificationChannel("webhook")}
                >
                  Send Test
                </GlassButton>
              </div>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hooks.example.com/cybershield (Save Settings to apply)"
                className="w-full h-8 px-3 rounded-xl border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <div className="flex gap-2">
                <input
                  type="password"
                  value={webhookSecretInput}
                  onChange={(e) => setWebhookSecretInput(e.target.value)}
                  placeholder={apiKeysSummary?.keys?.webhook_secret?.configured ? "HMAC secret stored (enter to rotate)" : "Optional HMAC-SHA256 signing secret"}
                  className="flex-1 h-8 px-3 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <GlassButton variant="primary" size="sm" onClick={() => handleSaveApiKey("webhook_secret", webhookSecretInput)}>
                  Save Key
                </GlassButton>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="p-3 rounded-2xl cs-glass-subtle space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Telegram Bot Channel</span>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={testingChannel === "telegram"}
                  onClick={() => handleTestNotificationChannel("telegram")}
                >
                  Send Test
                </GlassButton>
              </div>
              <input
                type="text"
                value={telegramChatId}
                onChange={(e) => setTelegramChatId(e.target.value)}
                placeholder="Telegram Chat ID (Save Settings to apply)"
                className="w-full h-8 px-3 rounded-xl border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <div className="flex gap-2">
                <input
                  type="password"
                  value={telegramTokenInput}
                  onChange={(e) => setTelegramTokenInput(e.target.value)}
                  placeholder={apiKeysSummary?.keys?.telegram_token?.configured ? "Bot token encrypted in keychain" : "Telegram Bot Token (encrypted)"}
                  className="flex-1 h-8 px-3 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <GlassButton variant="primary" size="sm" onClick={() => handleSaveApiKey("telegram_token", telegramTokenInput)}>
                  Save Token
                </GlassButton>
              </div>
            </div>

            <div className="p-3 rounded-2xl cs-glass-subtle space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold">SMTP Email Alerting (TLS / STARTTLS)</span>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={testingChannel === "smtp"}
                  onClick={() => handleTestNotificationChannel("smtp")}
                >
                  Send Test
                </GlassButton>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="smtp.example.com"
                  className="col-span-2 h-8 px-2.5 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <input
                  type="number"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(Number(e.target.value) || 587)}
                  className="h-8 px-2.5 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  placeholder="SMTP username"
                  className="h-8 px-2.5 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <input
                  type="email"
                  value={smtpTo}
                  onChange={(e) => setSmtpTo(e.target.value)}
                  placeholder="Recipient alert email"
                  className="h-8 px-2.5 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={smtpPassInput}
                  onChange={(e) => setSmtpPassInput(e.target.value)}
                  placeholder={apiKeysSummary?.keys?.smtp_pass?.configured ? "SMTP password encrypted in keychain" : "SMTP password (encrypted)"}
                  className="flex-1 h-8 px-3 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
                <GlassButton variant="primary" size="sm" onClick={() => handleSaveApiKey("smtp_pass", smtpPassInput)}>
                  Save Pass
                </GlassButton>
              </div>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Active Allowlist & Blocked Senders Management */}
      <GlassCard
        title={`Active Exclusions (${allowlistEntries.length}) & Blocked Senders (${blockedSenders.length})`}
        subtitle="SQLite exclusions honored by scanners and email threat detectors"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="space-y-2">
            <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Allowlist Entries
            </div>
            {allowlistEntries.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>No allowlist entries active.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {allowlistEntries.map((al) => (
                  <div key={al.id} className="p-2 rounded-xl cs-glass-subtle flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <StatusPill tone="accent" label={al.kind} size="sm" />
                      <div className="font-mono text-[10px] truncate mt-0.5">{al.value}</div>
                    </div>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                        if (cy?.removeAllowlistEntry) {
                          await cy.removeAllowlistEntry({ id: al.id });
                          glassToast.success("Allowlist Entry Removed", al.value);
                          await loadKeychainAndAudit();
                        }
                      }}
                    >
                      Remove
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Blocked Email Senders
            </div>
            {blockedSenders.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>No blocked senders active.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {blockedSenders.map((bs) => (
                  <div key={bs.id} className="p-2 rounded-xl cs-glass-subtle flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] truncate">{bs.sender}</span>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      onClick={async () => {
                        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                        if (cy?.unblockEmailSender) {
                          await cy.unblockEmailSender({ id: bs.id, sender: bs.sender });
                          glassToast.success("Sender Unblocked", bs.sender);
                          await loadKeychainAndAudit();
                        }
                      }}
                    >
                      Unblock
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </GlassCard>

      {/* Remote Support Network & Privacy (Phase 2.4) */}
      <GlassCard
        title="Remote Support Network &amp; Privacy"
        subtitle="Control internet relay access, custom relay server URL, and WebRTC IP privacy protection"
        headerActions={
          <StatusPill
            tone={!supportRelayEnabled ? "warn" : supportPrivacyRelayOnly ? "healthy" : "accent"}
            label={
              supportPrivacyRelayOnly
                ? `IP Policy: ${supportEffectiveIpPolicy} (Relay-Only)`
                : !supportRelayEnabled
                  ? `IP Policy: ${supportEffectiveIpPolicy} (Relay OFF)`
                  : `IP Policy: ${supportEffectiveIpPolicy}`
            }
          />
        }
      >
        <div className="space-y-3 text-xs">
          {/* Relay Master Kill Switch */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl cs-glass-subtle">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2 font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                <Globe className="w-4 h-4 text-[#2F5BFF] shrink-0" />
                <span>Internet Relay Connection (Kill Switch)</span>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--cs-text-secondary)" }}>
                When turned OFF, CyberShield blocks all internet relay invitations, joins, and probes—limiting Remote Support strictly to direct local network (Wi-Fi/LAN) sessions.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={supportRelayEnabled}
              data-testid="support-relay-killswitch"
              disabled={isSavingSupportNet}
              onClick={() => handleUpdateSupportNetworkSettings({ relayEnabled: !supportRelayEnabled })}
              className={`shrink-0 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                supportRelayEnabled
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                  : "bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
              }`}
            >
              {supportRelayEnabled ? "Relay Enabled (ON)" : "Relay Blocked (OFF)"}
            </button>
          </div>

          {/* Privacy Mode (Relay-Only / Hide IP) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl cs-glass-subtle">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2 font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                <Lock className="w-4 h-4 text-[#2F5BFF] shrink-0" />
                <span>Hide My IP (Relay-Only Privacy Mode)</span>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--cs-text-secondary)" }}>
                Routes connections strictly through your relay server (<code className="font-mono">disable_non_proxied_udp</code>) and omits your local network addresses from invites so neither side sees the other&apos;s IP address.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={supportPrivacyRelayOnly}
              data-testid="support-privacy-relay-only"
              disabled={isSavingSupportNet}
              onClick={() => handleUpdateSupportNetworkSettings({ privacyRelayOnly: !supportPrivacyRelayOnly })}
              className={`shrink-0 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                supportPrivacyRelayOnly
                  ? "bg-[#2F5BFF]/15 border-[#2F5BFF]/40 text-[#2F5BFF] hover:bg-[#2F5BFF]/20"
                  : "bg-slate-500/10 border-slate-500/25 hover:bg-slate-500/15"
              }`}
              style={!supportPrivacyRelayOnly ? { color: "var(--cs-text-primary)" } : undefined}
            >
              {supportPrivacyRelayOnly ? "Privacy Mode: ON" : "Privacy Mode: OFF"}
            </button>
          </div>

          {/* Custom Relay Server URL + Test Connection */}
          <div className="p-3.5 rounded-2xl cs-glass-subtle space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                <Wifi className="w-4 h-4 text-[#2F5BFF] shrink-0" />
                <span>Relay Server Address (Bring Your Own Relay)</span>
              </div>
              <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Requires encrypted <code className="font-mono">wss://</code>
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={supportRelayUrl}
                onChange={(e) => {
                  setSupportRelayUrl(e.target.value);
                  setRelayTestResult(null);
                }}
                placeholder="wss://your-relay.workers.dev"
                aria-label="Relay Server URL"
                className="flex-1 h-9 px-3 rounded-xl border text-xs font-mono cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <GlassButton
                variant="secondary"
                size="sm"
                loading={isSavingSupportNet}
                onClick={() => handleUpdateSupportNetworkSettings({ relayUrl: supportRelayUrl.trim() })}
                icon={<Save className="w-3.5 h-3.5" />}
              >
                Save URL
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                loading={isTestingRelay}
                disabled={!supportRelayEnabled || !supportRelayUrl.trim()}
                onClick={handleTestRelayConnection}
                icon={<Activity className="w-3.5 h-3.5" />}
              >
                Test Connection
              </GlassButton>
            </div>
            {relayTestResult && (
              <div
                className="text-[11px] font-medium px-2.5 py-1.5 rounded-xl border"
                style={{
                  backgroundColor: relayTestResult.ok ? "var(--cs-healthy-bg)" : "var(--cs-critical-bg)",
                  borderColor: relayTestResult.ok ? "var(--cs-healthy)" : "var(--cs-critical)",
                  color: relayTestResult.ok ? "var(--cs-healthy-text)" : "var(--cs-critical-text)",
                }}
              >
                {relayTestResult.message}
              </div>
            )}
          </div>
        </div>
      </GlassCard>

      {/* Labs (Experimental) */}
      <GlassCard
        title="Labs (Experimental)"
        subtitle="Frozen experimental modules kept hidden and disabled by default"
        headerActions={
          <StatusPill
            tone={labsComputeEnabled ? "warn" : "neutral"}
            label={labsComputeEnabled ? "Visible in Sidebar" : "Hidden (Default)"}
          />
        }
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-3.5 rounded-2xl cs-glass-subtle">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              <FlaskConical className="w-4 h-4 text-[#2F5BFF] shrink-0" />
              <span>Compute Pool (Local Experimental Runner — Frozen)</span>
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--cs-text-secondary)" }}>
              Compute Pool is an experimental local-only background task runner (frozen for v1.1). It runs allowlisted local batch jobs inside Node{" "}
              <code className="font-mono">worker_threads</code> and has no external network or redeemable credits. Keep it OFF unless you specifically want to test local worker jobs.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={labsComputeEnabled}
            data-testid="labs-compute-pool-toggle"
            disabled={isUpdatingLabs || !labsLoaded}
            onClick={handleToggleLabsCompute}
            className={`shrink-0 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
              labsComputeEnabled
                ? "bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                : "bg-slate-500/10 border-slate-500/25 hover:bg-slate-500/15"
            }`}
            style={!labsComputeEnabled ? { color: "var(--cs-text-primary)" } : undefined}
          >
            {isUpdatingLabs
              ? "Updating..."
              : labsComputeEnabled
                ? "Labs Compute Pool: ON (Hide & Disable)"
                : "Labs Compute Pool: OFF (Enable)"}
          </button>
        </div>
      </GlassCard>

      {/* Tamper-Evident Audit Hash Chain & Local Audit Trail */}
      <GlassCard
        title="Tamper-Evident Audit Log Integrity &amp; Trail"
        subtitle="SHA-256 chained SQLite audit verification for Policy Actions &amp; Remote Support"
        headerActions={
          <div className="flex items-center gap-2">
            <GlassButton
              variant="secondary"
              size="sm"
              disabled={auditLogs.length === 0}
              onClick={() => {
                downloadCsvFile(
                  `cybershield-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
                  ["ID", "Category", "Action", "Timestamp", "Details"],
                  auditLogs.map((e) => [e.id, e.category, e.action, e.timestamp, JSON.stringify(e.details || {})])
                );
                glassToast.success("Exported Audit CSV");
              }}
            >
              Export CSV
            </GlassButton>
            <GlassButton
              variant="secondary"
              size="sm"
              disabled={auditLogs.length === 0}
              onClick={() => {
                downloadJsonFile(
                  `cybershield-audit-logs-${new Date().toISOString().slice(0, 10)}.json`,
                  auditLogs
                );
                glassToast.success("Exported Audit JSON");
              }}
            >
              Export JSON
            </GlassButton>
            <GlassButton
              variant="primary"
              size="sm"
              loading={isVerifyingIntegrity}
              onClick={handleVerifyIntegrity}
              icon={<ShieldCheck className="w-3.5 h-3.5" />}
            >
              Verify audit log integrity
            </GlassButton>
          </div>
        }
      >
        {integrityReport && (() => {
          const anchorLabel = (status?: string) => {
            switch (status) {
              case "MATCHES_ANCHOR":
                return "Matches anchor";
              case "TAIL_TRUNCATED_SINCE_ANCHOR":
                return "Tail missing since anchor";
              case "ANCHOR_MISMATCH_REWRITTEN":
                return "Chain diverged from anchor";
              case "ANCHOR_BEHIND_VALID_ANCESTOR":
                return "Anchor behind database";
              case "ANCHOR_FILE_MISSING":
                return "Anchor file missing";
              case "ANCHOR_UNREADABLE":
                return "Encrypted anchor unreadable";
              default:
                return status || "Unknown";
            }
          };
          const protectionMode = integrityReport.anchorProtection?.storageMode;
          const isEncryptedProtection = protectionMode === "safeStorage";

          return (
            <div
              className="mb-3 p-3.5 rounded-2xl border text-xs space-y-2.5"
              style={{
                backgroundColor: integrityReport.valid ? "var(--cs-healthy-bg)" : "var(--cs-critical-bg)",
                borderColor: integrityReport.valid ? "var(--cs-healthy)" : "var(--cs-critical)",
                color: integrityReport.valid ? "var(--cs-healthy-text)" : "var(--cs-critical-text)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold flex items-center gap-2">
                  {integrityReport.valid ? (
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {integrityReport.valid
                      ? "Intact — Matches Encrypted Head Anchor"
                      : `Audit Integrity Alert — ${anchorLabel(integrityReport.anchorStatus)}`}
                  </span>
                </div>
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-medium border"
                  style={{
                    borderColor: isEncryptedProtection ? "var(--cs-healthy)" : "var(--cs-warning)",
                    color: isEncryptedProtection ? "var(--cs-healthy-text)" : "var(--cs-warning-text)",
                    backgroundColor: isEncryptedProtection ? "rgba(16, 185, 129, 0.1)" : "rgba(245, 158, 11, 0.1)",
                  }}
                >
                  {isEncryptedProtection
                    ? "OS safeStorage Encrypted (audit_anchor.enc)"
                    : protectionMode === "safeStorage-unavailable"
                      ? "OS safeStorage Unavailable"
                      : "Fallback Sidecar (OS safeStorage unavailable)"}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-xl border border-current/15 space-y-1">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>Policy Audit ({integrityReport.policyAudit?.count ?? 0} rows)</span>
                    <span className="font-mono">{anchorLabel(integrityReport.policyAudit?.anchorStatus)}</span>
                  </div>
                  <div className="opacity-90">
                    {integrityReport.policyAudit?.valid
                      ? integrityReport.policyAudit?.anchorMessage || "Matches anchor"
                      : integrityReport.policyAudit?.reason || integrityReport.policyAudit?.anchorMessage}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border border-current/15 space-y-1">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>Remote Support Audit ({integrityReport.remoteSupportAudit?.count ?? 0} rows)</span>
                    <span className="font-mono">{anchorLabel(integrityReport.remoteSupportAudit?.anchorStatus)}</span>
                  </div>
                  <div className="opacity-90">
                    {integrityReport.remoteSupportAudit?.valid
                      ? integrityReport.remoteSupportAudit?.anchorMessage || "Matches anchor"
                      : integrityReport.remoteSupportAudit?.reason || integrityReport.remoteSupportAudit?.anchorMessage}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
        {auditLogs.length === 0 ? (
          <div className="py-6 text-center text-xs" style={{ color: "var(--cs-text-muted)" }}>
            <History className="w-5 h-5 mx-auto mb-1 opacity-50" />
            No local settings or security key mutations logged yet.
          </div>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {auditLogs.slice(0, 12).map((entry) => (
              <details key={entry.id} className="p-3 rounded-xl cs-glass-subtle text-xs">
                <summary className="flex items-center justify-between gap-2 cursor-pointer list-none">
                  <div className="flex items-center gap-2">
                    <StatusPill tone="accent" label={entry.category} />
                    <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                      {entry.action}
                    </span>
                  </div>
                  <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    {new Date(entry.timestamp).toLocaleString()}
                  </span>
                </summary>
                <div className="mt-2 pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                  <StructuredDataTree data={entry.details} maxDepthExpanded={2} />
                </div>
              </details>
            ))}
          </div>
        )}
      </GlassCard>

      {/* Save / Reset Footer Bar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
          <CheckCircle2 className="w-4 h-4" style={{ color: "var(--cs-healthy)" }} />
          <span>Settings persist locally via `localStorage` and Electron `governor:updatePreferences` IPC.</span>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton
            variant="secondary"
            size="md"
            onClick={handleResetToDefaults}
            icon={<RotateCcw className="w-3.5 h-3.5" />}
          >
            Reset Defaults
          </GlassButton>
          <GlassButton
            type="submit"
            variant="primary"
            size="md"
            icon={<Save className="w-3.5 h-3.5" />}
          >
            Save Settings
          </GlassButton>
        </div>
      </GlassCard>

      {/* Explicit Consent Modal for "Delete all my data" */}
      {showWipeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(15, 23, 42, 0.45)", backdropFilter: "blur(6px)" }}
        >
          <div className="w-full max-w-md cs-glass-elevated rounded-3xl p-6 space-y-4">
            <div className="flex items-center gap-2.5" style={{ color: "var(--cs-critical-text)" }}>
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-bold">Confirm Permanent Data Deletion</h3>
            </div>
            <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
              This will permanently erase persisted SQLite records across incidents, notes, file scans, email analyses, compute jobs/credits, remote support sessions, device tags, and saved graph views, then record a fresh genesis audit event. Type <strong>DELETE</strong> to proceed.
            </p>
            <input
              type="text"
              value={wipeConfirmText}
              onChange={(e) => setWipeConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
              className="w-full h-9 px-3 rounded-xl border text-xs font-mono cs-glass"
              style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
            />
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setShowWipeModal(false)}>
                Cancel
              </GlassButton>
              <GlassButton
                variant="danger"
                size="sm"
                loading={isWiping}
                disabled={wipeConfirmText.trim().toUpperCase() !== "DELETE"}
                onClick={handleWipeAllData}
                icon={<Trash2 className="w-3.5 h-3.5" />}
              >
                Delete All Data
              </GlassButton>
            </div>
          </div>
        </div>
      )}
    </form>
  );
};
