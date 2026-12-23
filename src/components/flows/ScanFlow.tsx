"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Lock,
  FileSearch,
  CheckCircle2,
  AlertTriangle,
  FileCode,
  Upload,
  Search,
  ShieldCheck,
  ShieldAlert,
  Cpu,
  FolderSearch,
  ShieldOff,
  RotateCcw,
  Trash2,
  Globe,
  Clock,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import { downloadCsvFile, downloadJsonFile } from "@/lib/exportUtils";
import {
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  SegmentedControl,
  StatusPill,
  glassToast,
} from "@/components/glass";

interface PeSectionInfo {
  name: string;
  virtualSize: number;
  virtualAddress: string;
  rawSize: number;
  entropy: number;
  readable: boolean;
  writable: boolean;
  executable: boolean;
  isWritableExecutable: boolean;
}

interface PeInspectionResult {
  isPe: boolean;
  classification?: "CLEAN_SIGNED" | "UNSIGNED_PE" | "SUSPICIOUS_PE" | "NOT_PE";
  reason?: string;
  error?: string;
  format?: string;
  machine?: string;
  subsystem?: string;
  isDll?: boolean;
  compiledAt?: string | null;
  entryPoint?: string;
  hasCertificateTable?: boolean;
  securityFlags?: {
    aslr: boolean;
    highEntropyVa: boolean;
    depNx: boolean;
    cfg: boolean;
    noSeh: boolean;
  };
  authenticode?: {
    status: string;
    statusMessage?: string | null;
    subject?: string | null;
    issuer?: string | null;
    thumbprint?: string | null;
  };
  sections?: PeSectionInfo[];
  indicators?: string[];
}

interface ContentInspectionResult {
  ok?: boolean;
  magicType?: string;
  entropy?: number;
  highEntropy?: boolean;
  yaraMatches?: Array<{ id: string; name: string; severity: string; description: string }>;
  suspiciousStrings?: string[];
  error?: string;
}

interface ScanFlowProps {
  onSetCoreState?: (state: any) => void;
}

export const ScanFlow: React.FC<ScanFlowProps> = () => {
  const { scans, fetchData } = useTelemetryStore();
  const [scanTab, setScanTab] = useState<"FILE" | "FOLDER" | "QUARANTINE">("FILE");
  const [isScanning, setIsScanning] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [scanResult, setScanResult] = useState<{
    name: string;
    hash: string;
    error?: string;
    path?: string;
    peInfo?: PeInspectionResult | null;
    contentInfo?: ContentInspectionResult | null;
    vtResult?: any;
  } | null>(null);
  const [isCheckingVt, setIsCheckingVt] = useState(false);
  const [folderScanResult, setFolderScanResult] = useState<any>(null);
  const [isScanningFolder, setIsScanningFolder] = useState(false);
  const [quarantineList, setQuarantineList] = useState<any[]>([]);
  const [scheduleMode, setScheduleMode] = useState<"OFF" | "DAILY" | "WEEKLY">("OFF");
  const [schedFolder, setSchedFolder] = useState<string>("");
  const [schedHour, setSchedHour] = useState<number>(2);
  const [schedMinute, setSchedMinute] = useState<number>(0);
  const [schedDayOfWeek, setSchedDayOfWeek] = useState<number>(0);
  const [savedSchedule, setSavedSchedule] = useState<any>(null);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [isRunningScheduleNow, setIsRunningScheduleNow] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadQuarantineAndPrefs = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.listQuarantine) {
        const list = await cy.listQuarantine();
        if (Array.isArray(list)) setQuarantineList(list);
      }
      if (cy?.listScheduledScans) {
        const scheds = await cy.listScheduledScans();
        if (Array.isArray(scheds) && scheds[0]) {
          setSavedSchedule(scheds[0]);
          setScheduleMode((scheds[0].frequency as any) || "OFF");
          setSchedFolder(scheds[0].folderPath || "");
          setSchedHour(Number(scheds[0].runHour ?? 2));
          setSchedMinute(Number(scheds[0].runMinute ?? 0));
          setSchedDayOfWeek(Number(scheds[0].dayOfWeek ?? 0));
        }
      } else if (cy?.getUserSettings) {
        const s = await cy.getUserSettings();
        if (s?.scheduledScanInterval) setScheduleMode(s.scheduledScanInterval);
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    loadQuarantineAndPrefs();
  }, [loadQuarantineAndPrefs]);

  const handlePickScheduledFolder = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const picked = await cy?.selectDirectory?.();
    const resolved = typeof picked === "string" ? picked : picked?.path;
    if (resolved) setSchedFolder(resolved);
  };

  const handleSaveSchedule = async (overrideMode?: "OFF" | "DAILY" | "WEEKLY") => {
    const freq = overrideMode || scheduleMode;
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.configureScheduledScan) {
      if (cy?.updateUserSettings) {
        await cy.updateUserSettings({ scheduledScanInterval: freq });
      }
      return;
    }
    if (freq !== "OFF" && !schedFolder.trim()) {
      glassToast.warning("Choose a Folder First", "Select a target directory for scheduled folder scans.");
      return;
    }
    setIsSavingSchedule(true);
    try {
      const res = await cy.configureScheduledScan({
        id: savedSchedule?.id || "default-folder-scan",
        folderPath: schedFolder.trim(),
        frequency: freq,
        runHour: schedHour,
        runMinute: schedMinute,
        dayOfWeek: schedDayOfWeek,
        enabled: freq !== "OFF",
      });
      if (res?.ok && res?.schedule) {
        setSavedSchedule(res.schedule);
        glassToast.success(
          "Scheduled Scan Saved",
          res.schedule.enabled && res.schedule.nextRunAt
            ? `Next run: ${new Date(res.schedule.nextRunAt).toLocaleString()}`
            : "Scheduled scans paused (OFF)"
        );
      } else {
        glassToast.error("Schedule Error", res?.error || "Unable to save schedule");
      }
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const handleRunScheduleNow = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.runScheduledScanNow) return;
    setIsRunningScheduleNow(true);
    try {
      const res = await cy.runScheduledScanNow({ id: savedSchedule?.id });
      if (res?.ok && res?.schedule) {
        setSavedSchedule(res.schedule);
        await fetchData();
        glassToast.success(
          "Scheduled Scan Completed",
          `${res.summary?.scannedCount ?? 0} file(s) scanned • ${res.summary?.flaggedCount ?? 0} flagged`
        );
      } else {
        glassToast.error("Run Now Failed", res?.error || "Configure and save a folder schedule first");
      }
    } finally {
      setIsRunningScheduleNow(false);
    }
  };

  const handleAllowlistCurrentHash = async () => {
    if (!scanResult?.hash || !scanResult.path) return;
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.addAllowlistEntry) return;
    const res = await cy.addAllowlistEntry({
      kind: "HASH",
      value: scanResult.hash,
      reason: `Allowlisted ${scanResult.name} from File Scanner`,
    });
    if (res?.ok) {
      glassToast.success("Hash Added to Allowlist", `${scanResult.name} (${scanResult.hash.slice(0, 12)}...)`);
    } else {
      glassToast.error("Allowlist Error", res?.error || "Failed");
    }
  };

  const inspectResolvedPath = async (
    filePath: string | undefined,
    fileName: string,
    fileSize: number,
    fileType: string
  ) => {
    setIsScanning(true);
    setScanResult(null);

    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;

      if (!filePath || !cy?.hashFile) {
        setScanResult({
          name: fileName,
          hash: "Unavailable outside Electron desktop runtime",
          error: "Local file path unavailable for native PE inspection",
          peInfo: {
            isPe: false,
            classification: "NOT_PE",
            reason: "Local file path unavailable for native PE inspection",
          },
        });
        setIsScanning(false);
        return;
      }

      const [res, peInfo, contentInfo] = await Promise.all([
        cy.hashFile(filePath),
        typeof cy.inspectPe === "function" ? cy.inspectPe(filePath).catch(() => null) : Promise.resolve(null),
        typeof cy.inspectFileContent === "function"
          ? cy.inspectFileContent(filePath).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (res.error) {
        setScanResult({
          name: fileName,
          path: filePath,
          hash: "Error: " + res.error,
          error: res.error,
          peInfo,
          contentInfo,
        });
        glassToast.error("File Inspection Blocked or Failed", res.error);
      } else {
        setScanResult({ name: fileName, path: filePath, hash: res.hash, peInfo, contentInfo });

        const maxPeEntropy =
          peInfo?.sections?.reduce(
            (max: number, sec: PeSectionInfo) => Math.max(max, sec.entropy || 0),
            0
          ) ?? 0;
        const maxEntropy = Math.max(maxPeEntropy, Number(contentInfo?.entropy || 0));
        const yaraCount = contentInfo?.yaraMatches?.length || 0;
        const isSuspiciousPe = (peInfo?.isPe && peInfo?.classification === "SUSPICIOUS_PE") || yaraCount > 0;
        const severity = isSuspiciousPe
          ? "HIGH"
          : peInfo?.classification === "UNSIGNED_PE"
          ? "LOW"
          : "CLEAN";
        const verdict =
          yaraCount > 0
            ? `Matched ${yaraCount} YARA signature rule(s)`
            : peInfo?.isPe
            ? `PE (${peInfo.classification}) · Sig: ${peInfo.authenticode?.status || "Unknown"}`
            : `${contentInfo?.magicType || "File"} · SHA-256 Verified`;

        await cy.addScan({
          id: `scan-${Date.now()}`,
          name: fileName,
          size: String(fileSize ?? 0),
          type: fileType || contentInfo?.magicType || "Local File",
          sha256: res.hash,
          entropy: maxEntropy,
          isMalicious: Boolean(isSuspiciousPe),
          severity,
          positives: isSuspiciousPe ? (peInfo?.indicators?.length || 0) + yaraCount : 0,
          totalEngines: 1,
          verdict,
          quarantined: false,
          originalPath: filePath,
          timestamp: new Date().toISOString(),
        });
        fetchData();
        glassToast.success(`Scanned ${fileName}`, verdict);
      }
    } catch (err: any) {
      console.error(err);
      setScanResult({ name: fileName, hash: "IPC Error: " + String(err), error: String(err) });
      glassToast.error("Scanner IPC Error", String(err));
    } finally {
      setIsScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const inspectLocalFile = async (file: File) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const resolvedPath =
      (typeof cy?.getPathForFile === "function" ? cy.getPathForFile(file) : "") ||
      (file as any).path ||
      "";
    await inspectResolvedPath(resolvedPath || undefined, file.name, file.size, file.type);
  };

  const handleBrowseLocalFile = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (typeof cy?.selectFile === "function") {
      const picked = await cy.selectFile();
      if (!picked || picked.canceled || !picked.path) return;
      await inspectResolvedPath(picked.path, picked.name || "Selected File", Number(picked.size || 0), "Local File");
      return;
    }
    fileInputRef.current?.click();
  };

  const runVirusTotalLookup = async () => {
    if (!scanResult?.hash || scanResult.error) return;
    setIsCheckingVt(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.vtLookupHash
        ? await cy.vtLookupHash({ sha256: scanResult.hash })
        : { ok: false, error: "Desktop IPC unavailable" };
      setScanResult((prev) => (prev ? { ...prev, vtResult: res } : prev));
      if (res?.ok) {
        glassToast.success("VirusTotal Query Complete", res.found ? "Hash found in VirusTotal" : res.message);
      } else {
        glassToast.warning("VirusTotal Lookup", res?.error || "API key required in Settings");
      }
    } finally {
      setIsCheckingVt(false);
    }
  };

  const quarantineTarget = async (filePath: string, reason: string) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.quarantineFile) return;
    const res = await cy.quarantineFile({ filePath, reason });
    if (res?.ok) {
      glassToast.success("File Quarantined", "Moved and neutralized safely inside Quarantine Vault.");
      setScanResult((prev) => (prev && prev.path === filePath ? { ...prev, error: "Quarantined into Vault" } : prev));
      loadQuarantineAndPrefs();
    } else {
      glassToast.error("Quarantine Failed", res?.error || "Unable to quarantine file");
    }
  };

  const handleFolderScan = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.selectDirectory || !cy?.scanDirectory) {
      glassToast.error("Unavailable", "Folder picker requires Electron desktop runtime.");
      return;
    }
    const picked = await cy.selectDirectory();
    if (picked?.canceled || !picked?.path) return;
    setIsScanningFolder(true);
    try {
      const result = await cy.scanDirectory({ dirPath: picked.path, maxFiles: 60 });
      setFolderScanResult(result);
      if (result?.ok) {
        glassToast.success(
          `Scanned ${result.scannedCount} File(s)`,
          `${result.flaggedCount} flagged • ${result.skippedCount} skipped`
        );
      } else {
        glassToast.error("Folder Scan Error", result?.error || "Failed");
      }
    } finally {
      setIsScanningFolder(false);
    }
  };

  const handleRestoreQuarantine = async (id: string) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const res = await cy?.restoreQuarantine?.(id);
    if (res?.ok) {
      glassToast.success("Restored File", `Returned to ${res.restoredPath}`);
      loadQuarantineAndPrefs();
    } else {
      glassToast.error("Restore Failed", res?.error || "Unable to restore");
    }
  };

  const handleDeleteQuarantine = async (id: string) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const res = await cy?.deleteQuarantine?.(id);
    if (res?.ok) {
      glassToast.success("Deleted From Vault", "Quarantined copy permanently removed.");
      loadQuarantineAndPrefs();
    } else {
      glassToast.error("Delete Failed", res?.error || "Unable to delete");
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) await inspectLocalFile(file);
  };

  const historyCols = useMemo<Array<DataTableColumn<any>>>(
    () => [
      {
        key: "name",
        header: "Scanned File",
        sortable: true,
        sortValue: (r) => r.name || "",
        render: (r) => (
          <div className="min-w-0 max-w-[260px]">
            <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
              {r.name}
            </div>
            <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
              {String(r.sha256 || "").slice(0, 24)}...
            </div>
          </div>
        ),
      },
      {
        key: "verdict",
        header: "Verdict",
        render: (r) => (
          <span className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
            {r.verdict || "Analyzed"}
          </span>
        ),
      },
      {
        key: "status",
        header: "Severity",
        align: "right",
        render: (r) => (
          <StatusPill
            tone={r.isMalicious ? "critical" : r.severity === "LOW" ? "warn" : "healthy"}
            label={r.isMalicious ? "Alert" : r.severity === "LOW" ? "Unsigned" : "Clean"}
          />
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-4">
      {/* Scanner Mode Toolbar + Scheduled Scan Policy */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<"FILE" | "FOLDER" | "QUARANTINE">
          size="md"
          ariaLabel="Scanner section"
          value={scanTab}
          onChange={setScanTab}
          options={[
            { id: "FILE", label: "File Deep Scan" },
            { id: "FOLDER", label: "Folder Scan", badge: folderScanResult?.scannedCount || 0 },
            { id: "QUARANTINE", label: "Quarantine Vault", badge: quarantineList.length },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2 text-xs cs-glass px-3 py-1.5 rounded-2xl">
          <Clock className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
          <span style={{ color: "var(--cs-text-secondary)" }}>Next Run:</span>
          <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            {savedSchedule?.enabled && savedSchedule?.nextRunAt
              ? new Date(savedSchedule.nextRunAt).toLocaleString()
              : "Manual Only (OFF)"}
          </span>
          {savedSchedule?.id && (
            <GlassButton
              variant="secondary"
              size="sm"
              loading={isRunningScheduleNow}
              onClick={handleRunScheduleNow}
            >
              Run Now
            </GlassButton>
          )}
        </div>
      </div>

      {/* Persisted Background Folder Scan Schedule Config */}
      <GlassCard
        title="Scheduled Background Folder Scan"
        subtitle="Persisted in SQLite scheduled_scans with catch-up execution on startup and native threat notifications"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
              Target Folder
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                readOnly
                value={schedFolder}
                placeholder="Choose folder for scheduled scans..."
                className="flex-1 h-8 px-2.5 rounded-xl border font-mono text-[11px] cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <GlassButton variant="secondary" size="sm" onClick={handlePickScheduledFolder}>
                Browse
              </GlassButton>
            </div>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
              Frequency
            </label>
            <select
              aria-label="Scheduled scan cadence"
              value={scheduleMode}
              onChange={(e) => setScheduleMode(e.target.value as any)}
              className="w-full h-8 px-2 rounded-xl border cs-glass cursor-pointer"
              style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
            >
              <option value="OFF">OFF (Manual)</option>
              <option value="DAILY">DAILY</option>
              <option value="WEEKLY">WEEKLY</option>
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
              Time ({String(schedHour).padStart(2, "0")}:{String(schedMinute).padStart(2, "0")})
            </label>
            <div className="flex gap-1">
              <select
                value={schedHour}
                onChange={(e) => setSchedHour(Number(e.target.value))}
                className="w-full h-8 px-1.5 rounded-xl border cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{String(h).padStart(2, "0")}h</option>
                ))}
              </select>
              <select
                value={schedMinute}
                onChange={(e) => setSchedMinute(Number(e.target.value))}
                className="w-full h-8 px-1.5 rounded-xl border cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              >
                {[0, 15, 30, 45].map((m) => (
                  <option key={m} value={m}>{String(m).padStart(2, "0")}m</option>
                ))}
              </select>
            </div>
          </div>
          {scheduleMode === "WEEKLY" && (
            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                Day
              </label>
              <select
                value={schedDayOfWeek}
                onChange={(e) => setSchedDayOfWeek(Number(e.target.value))}
                className="w-full h-8 px-2 rounded-xl border cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              >
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, idx) => (
                  <option key={d} value={idx}>{d}</option>
                ))}
              </select>
            </div>
          )}
          <div className="md:col-span-2 flex gap-1.5 justify-end">
            <GlassButton variant="primary" size="sm" loading={isSavingSchedule} onClick={() => handleSaveSchedule()}>
              Save
            </GlassButton>
            {savedSchedule?.id && (
              <GlassButton variant="secondary" size="sm" loading={isRunningScheduleNow} onClick={handleRunScheduleNow}>
                Run Now
              </GlassButton>
            )}
          </div>
        </div>
        {savedSchedule?.lastRunAt && (
          <div className="mt-2.5 pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-secondary)" }}>
            <span>
              Last Run: <strong>{new Date(savedSchedule.lastRunAt).toLocaleString()}</strong> · Status:{" "}
              <strong>{savedSchedule.lastStatus || "RECORDED"}</strong>
            </span>
            {savedSchedule.lastSummary && (
              <span className="font-mono">
                {savedSchedule.lastSummary.scannedCount ?? 0} scanned · {savedSchedule.lastSummary.flaggedCount ?? 0} flagged · {savedSchedule.lastSummary.allowlistedCount ?? 0} allowlisted
              </span>
            )}
          </div>
        )}
      </GlassCard>

      {scanTab === "FILE" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Drop Zone */}
          <div className="lg:col-span-5">
            <GlassCard
              title="Local Cryptographic, PE & YARA Scanner"
              subtitle="SHA-256 + Windows PE32/PE32+ + YARA-style rules + entropy analysis"
            >
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) inspectLocalFile(f);
                }}
                className="rounded-2xl border-2 border-dashed p-8 flex flex-col items-center justify-center text-center space-y-4 min-h-[290px] transition-all cs-glass-subtle"
                style={{
                  borderColor: isDragOver ? "var(--cs-accent)" : "var(--cs-border-strong)",
                  backgroundColor: isDragOver ? "var(--cs-accent-bg)" : undefined,
                }}
              >
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center"
                  style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
                >
                  {isScanning ? <Search className="w-7 h-7 animate-pulse" /> : <Upload className="w-7 h-7" />}
                </div>
                <div>
                  <h3 className="text-sm font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    {isScanning ? "Inspecting PE Headers & YARA Rules..." : "Select or Drop Local Binary"}
                  </h3>
                  <p className="text-xs mt-1 max-w-xs" style={{ color: "var(--cs-text-muted)" }}>
                    100% local inspection. VirusTotal hash lookup runs only when you explicitly click Query.
                  </p>
                </div>

                <input type="file" ref={fileInputRef} onChange={handleFileSelect} className="hidden" />

                <GlassButton
                  variant="primary"
                  size="md"
                  loading={isScanning}
                  onClick={handleBrowseLocalFile}
                  icon={<FileSearch className="w-3.5 h-3.5" />}
                >
                  Browse Local Files
                </GlassButton>
              </div>
            </GlassCard>
          </div>

          {/* Inspection Results */}
          <div className="lg:col-span-7">
            <GlassCard title="Deep Inspection Findings" subtitle="Cryptographic digest, digital signature, YARA matches, strings & quarantine">
              {!scanResult ? (
                <div className="min-h-[290px] flex flex-col items-center justify-center text-center gap-2">
                  <Lock className="w-7 h-7 opacity-40" style={{ color: "var(--cs-accent)" }} />
                  <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    Waiting for File Input
                  </div>
                  <p className="text-[11px] max-w-xs" style={{ color: "var(--cs-text-muted)" }}>
                    Internal CyberShield configs, databases, and `.env` paths are strictly protected against scanning.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-2xl cs-glass-subtle flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-start gap-3 min-w-0">
                      <FileCode className="w-5 h-5 mt-0.5 shrink-0" style={{ color: "var(--cs-accent)" }} />
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                          {scanResult.name}
                        </div>
                        <div className="text-[11px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                          {scanResult.path || "No local path"}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusPill
                        tone={scanResult.error ? "critical" : "healthy"}
                        label={scanResult.error ? "Blocked / Moved" : "Verified"}
                      />
                      {scanResult.path && !scanResult.error && (
                        <>
                          <GlassButton
                            variant="secondary"
                            size="sm"
                            loading={isCheckingVt}
                            onClick={runVirusTotalLookup}
                            icon={<Globe className="w-3 h-3" />}
                          >
                            VirusTotal
                          </GlassButton>
                          <GlassButton
                            variant="danger"
                            size="sm"
                            onClick={() => quarantineTarget(scanResult.path!, `Manual quarantine from File Scanner`)}
                            icon={<ShieldOff className="w-3 h-3" />}
                          >
                            Quarantine
                          </GlassButton>
                        </>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider mb-1" style={{ color: "var(--cs-text-muted)" }}>
                      SHA-256 Digest
                    </div>
                    <div
                      className="p-3 rounded-xl font-mono text-[11px] break-all select-text cs-glass-subtle"
                      style={{ color: "var(--cs-accent)" }}
                    >
                      {scanResult.hash}
                    </div>
                  </div>

                  {scanResult.vtResult && (
                    <div className="p-3.5 rounded-2xl cs-glass-subtle text-xs space-y-1.5">
                      <div className="font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                        <Globe className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                        <span>VirusTotal Hash Reputation</span>
                      </div>
                      {!scanResult.vtResult.ok ? (
                        <p style={{ color: "var(--cs-warning-text)" }}>{scanResult.vtResult.error}</p>
                      ) : !scanResult.vtResult.found ? (
                        <p style={{ color: "var(--cs-text-secondary)" }}>{scanResult.vtResult.message}</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <StatusPill
                            tone={scanResult.vtResult.stats?.malicious > 0 ? "critical" : "healthy"}
                            label={`Malicious: ${scanResult.vtResult.stats?.malicious ?? 0}`}
                          />
                          <StatusPill
                            tone="warn"
                            label={`Suspicious: ${scanResult.vtResult.stats?.suspicious ?? 0}`}
                          />
                          <StatusPill
                            tone="neutral"
                            label={`Harmless: ${scanResult.vtResult.stats?.harmless ?? 0}`}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {scanResult.contentInfo?.ok && (
                    <div className="p-3.5 rounded-2xl cs-glass-subtle space-y-2.5 text-xs">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="font-bold" style={{ color: "var(--cs-text-primary)" }}>
                          YARA Signatures &amp; Entropy ({scanResult.contentInfo.magicType})
                        </span>
                        <StatusPill
                          tone={
                            (scanResult.contentInfo.yaraMatches?.length || 0) > 0
                              ? "critical"
                              : scanResult.contentInfo.highEntropy
                              ? "warn"
                              : "healthy"
                          }
                          label={`Entropy ${Number(scanResult.contentInfo.entropy || 0).toFixed(2)} bits`}
                        />
                      </div>

                      {scanResult.contentInfo.yaraMatches && scanResult.contentInfo.yaraMatches.length > 0 ? (
                        <div className="space-y-1.5">
                          {scanResult.contentInfo.yaraMatches.map((m) => (
                            <div
                              key={m.id}
                              className="p-2.5 rounded-xl cs-glass flex items-start justify-between gap-2"
                            >
                              <div>
                                <div className="font-mono font-bold text-[11px]" style={{ color: "var(--cs-critical-text)" }}>
                                  {m.id} — {m.name}
                                </div>
                                <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                                  {m.description}
                                </div>
                              </div>
                              <StatusPill tone="critical" label={m.severity} />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px]" style={{ color: "var(--cs-healthy-text)" }}>
                          No YARA signature patterns matched.
                        </p>
                      )}

                      {scanResult.contentInfo.suspiciousStrings && scanResult.contentInfo.suspiciousStrings.length > 0 && (
                        <div>
                          <div className="text-[10px] uppercase font-semibold mb-1" style={{ color: "var(--cs-text-muted)" }}>
                            Extracted Indicators ({scanResult.contentInfo.suspiciousStrings.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {scanResult.contentInfo.suspiciousStrings.slice(0, 8).map((str, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-lg font-mono text-[10px] cs-glass truncate max-w-[260px]"
                                style={{ color: "var(--cs-text-secondary)" }}
                              >
                                {str}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {scanResult.peInfo && (
                    <div className="p-4 rounded-2xl cs-glass-subtle space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                          <Cpu className="w-4 h-4" style={{ color: "var(--cs-accent)" }} />
                          <span>PE Binary &amp; Authenticode Inspection</span>
                        </div>
                        <StatusPill
                          tone={
                            !scanResult.peInfo.isPe
                              ? "neutral"
                              : scanResult.peInfo.classification === "CLEAN_SIGNED"
                              ? "healthy"
                              : scanResult.peInfo.classification === "SUSPICIOUS_PE"
                              ? "critical"
                              : "warn"
                          }
                          label={scanResult.peInfo.isPe ? scanResult.peInfo.classification || "PE" : "NON-PE"}
                        />
                      </div>

                      {!scanResult.peInfo.isPe ? (
                        <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                          {scanResult.peInfo.error || scanResult.peInfo.reason || "Not a Windows PE binary"}
                        </p>
                      ) : (
                        <div className="space-y-3 text-xs">
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="p-2.5 rounded-xl cs-glass">
                              <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                                Architecture
                              </span>
                              <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                                {scanResult.peInfo.format} · {scanResult.peInfo.machine}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-xl cs-glass">
                              <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                                Subsystem
                              </span>
                              <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                                {scanResult.peInfo.subsystem}
                              </span>
                            </div>
                          </div>

                          <div className="p-3 rounded-xl cs-glass flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                                Authenticode Signature
                              </span>
                              <span className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                                {scanResult.peInfo.authenticode?.status || "Unknown"}
                              </span>
                              {scanResult.peInfo.authenticode?.subject && (
                                <span className="block text-[10px] font-mono truncate mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                                  {scanResult.peInfo.authenticode.subject}
                                </span>
                              )}
                            </div>
                            {scanResult.peInfo.authenticode?.status === "Valid" ? (
                              <ShieldCheck className="w-5 h-5 shrink-0" style={{ color: "var(--cs-healthy)" }} />
                            ) : (
                              <ShieldAlert className="w-5 h-5 shrink-0" style={{ color: "var(--cs-warning)" }} />
                            )}
                          </div>

                          {scanResult.peInfo.securityFlags && (
                            <div className="flex flex-wrap gap-1.5">
                              <StatusPill
                                tone={scanResult.peInfo.securityFlags.aslr ? "healthy" : "critical"}
                                label={`ASLR: ${scanResult.peInfo.securityFlags.aslr ? "ON" : "OFF"}`}
                              />
                              <StatusPill
                                tone={scanResult.peInfo.securityFlags.depNx ? "healthy" : "critical"}
                                label={`DEP/NX: ${scanResult.peInfo.securityFlags.depNx ? "ON" : "OFF"}`}
                              />
                              <StatusPill
                                tone={scanResult.peInfo.securityFlags.cfg ? "healthy" : "neutral"}
                                label={`CFG: ${scanResult.peInfo.securityFlags.cfg ? "ON" : "OFF"}`}
                              />
                            </div>
                          )}

                          {scanResult.peInfo.indicators && scanResult.peInfo.indicators.length > 0 && (
                            <ul className="space-y-1 text-[11px]" style={{ color: "var(--cs-warning-text)" }}>
                              {scanResult.peInfo.indicators.map((ind, idx) => (
                                <li key={idx} className="flex items-start gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  <span>{ind}</span>
                                </li>
                              ))}
                            </ul>
                          )}

                          {scanResult.peInfo.sections && scanResult.peInfo.sections.length > 0 && (
                            <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "var(--cs-border-subtle)" }}>
                              <table className="w-full text-left font-mono text-[11px] border-collapse">
                                <thead>
                                  <tr className="border-b" style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-muted)" }}>
                                    <th className="py-1.5 px-2.5">Section</th>
                                    <th className="py-1.5 px-2.5">RawSize</th>
                                    <th className="py-1.5 px-2.5">Entropy</th>
                                    <th className="py-1.5 px-2.5">Perms</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {scanResult.peInfo.sections.map((sec, idx) => {
                                    const anomalous = sec.isWritableExecutable || sec.entropy >= 7.2;
                                    return (
                                      <tr
                                        key={`${sec.name}-${idx}`}
                                        className="border-b last:border-b-0"
                                        style={{
                                          borderColor: "var(--cs-border-subtle)",
                                          color: anomalous ? "var(--cs-critical-text)" : "var(--cs-text-primary)",
                                        }}
                                      >
                                        <td className="py-1.5 px-2.5 font-semibold">{sec.name}</td>
                                        <td className="py-1.5 px-2.5">{sec.rawSize}</td>
                                        <td className="py-1.5 px-2.5">{sec.entropy.toFixed(2)}</td>
                                        <td className="py-1.5 px-2.5">
                                          {sec.readable ? "R" : "-"}
                                          {sec.writable ? "W" : "-"}
                                          {sec.executable ? "X" : "-"}
                                          {sec.isWritableExecutable ? " (W+X!)" : ""}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                    {scanResult.error ? (
                      <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-critical-text)" }}>
                        <AlertTriangle className="w-4 h-4" />
                        <span>{scanResult.error}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-healthy-text)" }}>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Local scan persisted to SQLite history</span>
                      </span>
                    )}
                    {scanResult.hash && !scanResult.error && (
                      <GlassButton variant="secondary" size="sm" onClick={handleAllowlistCurrentHash}>
                        Allowlist SHA-256
                      </GlassButton>
                    )}
                  </div>
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {scanTab === "FOLDER" && (
        <GlassCard
          title="Custom Folder Batch Scanner"
          subtitle="Scans up to 60 regular files per run with SHA-256, byte entropy & YARA signatures"
          headerActions={
            <GlassButton
              variant="primary"
              size="sm"
              loading={isScanningFolder}
              onClick={handleFolderScan}
              icon={<FolderSearch className="w-3.5 h-3.5" />}
            >
              Choose Folder &amp; Scan
            </GlassButton>
          }
        >
          {!folderScanResult ? (
            <div className="py-10 text-center space-y-2">
              <FolderSearch className="w-8 h-8 mx-auto opacity-40" style={{ color: "var(--cs-accent)" }} />
              <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                Select a folder to scan recursively
              </div>
              <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Skips node_modules, .git, symlinks, and protected CyberShield system directories automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="text-xs font-mono" style={{ color: "var(--cs-text-secondary)" }}>
                Root: {folderScanResult.rootPath} • {folderScanResult.scannedCount} scanned · {folderScanResult.flaggedCount} flagged
              </div>
              <DataTable<any>
                rows={folderScanResult.results || []}
                getRowKey={(r, idx) => `${r.path}-${idx}`}
                searchable
                searchPlaceholder="Filter scanned folder results..."
                height={320}
                columns={[
                  {
                    key: "name",
                    header: "File",
                    render: (r) => (
                      <div className="max-w-[260px]">
                        <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                          {r.name}
                        </div>
                        <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                          {r.sha256?.slice(0, 20)}... · {r.magicType}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: "entropy",
                    header: "Entropy / Rules",
                    render: (r) => (
                      <span className="font-mono text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                        {Number(r.entropy || 0).toFixed(2)} · {r.yaraMatches?.length || 0} rule(s)
                      </span>
                    ),
                  },
                  {
                    key: "status",
                    header: "Verdict",
                    align: "right",
                    render: (r) => (
                      <div className="flex items-center justify-end gap-2">
                        <StatusPill
                          tone={r.suspicious ? "critical" : "healthy"}
                          label={r.suspicious ? "Flagged" : "Clean"}
                        />
                        {r.suspicious && (
                          <GlassButton
                            variant="danger"
                            size="sm"
                            onClick={() => quarantineTarget(r.path, "Flagged during Folder Scan")}
                          >
                            Quarantine
                          </GlassButton>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          )}
        </GlassCard>
      )}

      {scanTab === "QUARANTINE" && (
        <GlassCard
          title="Isolated Quarantine Vault"
          subtitle="XOR-neutralized binary storage inside CyberShield userData/quarantine"
        >
          <DataTable<any>
            rows={quarantineList}
            getRowKey={(r) => r.id}
            searchable
            searchPlaceholder="Search quarantined artifacts..."
            height={300}
            emptyTitle="Quarantine vault is empty"
            emptyDescription="Flagged files quarantined from File Scanner or Folder Scan appear here for safe restoration or permanent deletion."
            columns={[
              {
                key: "file",
                header: "Quarantined Artifact",
                render: (r) => (
                  <div className="max-w-[260px]">
                    <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                      {r.fileName}
                    </div>
                    <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                      {r.originalPath}
                    </div>
                  </div>
                ),
              },
              {
                key: "reason",
                header: "Reason",
                render: (r) => <span className="text-xs">{r.reason}</span>,
              },
              {
                key: "actions",
                header: "Actions",
                align: "right",
                render: (r) => (
                  <div className="flex items-center justify-end gap-2">
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      onClick={() => handleRestoreQuarantine(r.id)}
                      icon={<RotateCcw className="w-3 h-3" />}
                    >
                      Restore
                    </GlassButton>
                    <GlassButton
                      variant="danger"
                      size="sm"
                      onClick={() => handleDeleteQuarantine(r.id)}
                      icon={<Trash2 className="w-3 h-3" />}
                    >
                      Delete
                    </GlassButton>
                  </div>
                ),
              },
            ]}
          />
        </GlassCard>
      )}

      {/* Persisted SQLite Scan History */}
      <GlassCard
        title="Recent File Scans"
        subtitle="Persisted SHA-256 & PE inspections in local SQLite"
        headerActions={
          <div className="flex items-center gap-2">
            <GlassButton
              variant="secondary"
              size="sm"
              disabled={scans.length === 0}
              onClick={() => {
                downloadCsvFile(
                  `cybershield-scans-${new Date().toISOString().slice(0, 10)}.csv`,
                  ["Name", "SHA-256", "Type", "Severity", "Verdict", "Entropy", "Timestamp"],
                  scans.map((s: any) => [
                    s.name,
                    s.sha256,
                    s.type,
                    s.severity,
                    s.verdict,
                    s.entropy,
                    s.timestamp,
                  ])
                );
                glassToast.success("Exported Scan History CSV", `${scans.length} record(s)`);
              }}
            >
              Export CSV
            </GlassButton>
            <GlassButton
              variant="secondary"
              size="sm"
              disabled={scans.length === 0}
              onClick={() => {
                downloadJsonFile(
                  `cybershield-scans-${new Date().toISOString().slice(0, 10)}.json`,
                  scans
                );
                glassToast.success("Exported Scan History JSON", `${scans.length} record(s)`);
              }}
            >
              Export JSON
            </GlassButton>
          </div>
        }
      >
        <DataTable<any>
          rows={scans}
          columns={historyCols}
          getRowKey={(r, i) => r.id || `scan-${i}`}
          searchable
          searchPlaceholder="Filter scanned files or SHA-256..."
          height={240}
          expandable
          emptyTitle="No local files scanned yet"
          emptyDescription="Select an executable, installer, or document above to compute its SHA-256 and PE posture."
        />
      </GlassCard>
    </div>
  );
};
