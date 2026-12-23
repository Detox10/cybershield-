"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Cpu,
  HardDrive,
  Activity,
  ShieldCheck,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Network,
  Download,
  Printer,
  Wrench,
  Package,
  PlayCircle,
  Server,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  MetricCard,
  SegmentedControl,
  StatusPill,
  StatusTone,
  StructuredDataTree,
  glassToast,
} from "@/components/glass";
import { DiagnosticsResult } from "@/components/cs2/types";
import { ConsentConfirmDialog } from "@/components/cs2/ConsentConfirmDialog";
import { downloadCsvFile, downloadJsonFile } from "@/lib/exportUtils";

interface ProcessRow {
  pid: number;
  name: string;
  cpu: number;
  memoryMb: number;
}

interface ConnectionRow {
  id: string;
  protocol: string;
  localAddress: string;
  localPort: string;
  remoteAddress: string;
  remotePort: string;
  state: string;
  pid: number;
  processName?: string;
  geo?: {
    countryCode?: string | null;
    countryName?: string | null;
    org?: string | null;
    message?: string;
    isPrivate?: boolean;
  };
}

export const DeviceDiagnosticsFlow: React.FC = () => {
  const { ringBuffer } = useTelemetryStore();

  const [telemetry, setTelemetry] = useState<any>(null);
  const [processes, setProcesses] = useState<ProcessRow[]>([]);
  const [connections, setConnections] = useState<ConnectionRow[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsResult | null>(null);
  const [isLoadingHost, setIsLoadingHost] = useState(true);
  const [isCheckingPosture, setIsCheckingPosture] = useState(false);
  const [socketFilter, setSocketFilter] = useState<"ALL" | "ESTABLISHED" | "LISTENING">("ALL");
  const [expandedRules, setExpandedRules] = useState<Record<string, boolean>>({});
  const [diagTab, setDiagTab] = useState<"POSTURE" | "HARDWARE" | "STARTUP" | "EVENTLOG" | "UPDATES" | "SOCKETS">("POSTURE");
  const [inventory, setInventory] = useState<any>(null);
  const [isLoadingInventory, setIsLoadingInventory] = useState(false);
  const [remediatingAction, setRemediatingAction] = useState<string | null>(null);

  // Prompt 6 Admin Tools state: Event Logs, Startup/Tasks manager, winget Updates, Local GeoIP lookup
  const [eventLogName, setEventLogName] = useState<"Application" | "System" | "Security">("Application");
  const [eventLogLevel, setEventLogLevel] = useState<"ALL" | "CRITICAL" | "ERROR" | "WARNING" | "INFO">("ALL");
  const [eventLogSearch, setEventLogSearch] = useState("");
  const [eventLogRes, setEventLogRes] = useState<{ ok: boolean; events: any[]; accessDenied?: boolean; error?: string } | null>(null);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);

  const [startupAdmin, setStartupAdmin] = useState<{ startupItems: any[]; scheduledTasks: any[] }>({ startupItems: [], scheduledTasks: [] });
  const [isLoadingStartupAdmin, setIsLoadingStartupAdmin] = useState(false);

  const [wingetState, setWingetState] = useState<{ ok: boolean; available: boolean; updates: any[]; error?: string } | null>(null);
  const [isLoadingWinget, setIsLoadingWinget] = useState(false);

  const [geoIpInput, setGeoIpInput] = useState("");
  const [geoLookupRes, setGeoLookupRes] = useState<any>(null);

  const [pendingConsent, setPendingConsent] = useState<{
    title: string;
    description: string;
    targetLabel: string;
    actionLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);

  const loadEventLogs = useCallback(async (logName = eventLogName, level = eventLogLevel, search = eventLogSearch) => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.getEventLogs) return;
    setIsLoadingEvents(true);
    try {
      const res = await cy.getEventLogs({ logName, level, hours: 72, limit: 80, search });
      setEventLogRes(res);
    } finally {
      setIsLoadingEvents(false);
    }
  }, [eventLogName, eventLogLevel, eventLogSearch]);

  const loadStartupAdmin = useCallback(async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.listStartupAndTasks) return;
    setIsLoadingStartupAdmin(true);
    try {
      const res = await cy.listStartupAndTasks();
      if (res?.ok) {
        setStartupAdmin({
          startupItems: Array.isArray(res.startupItems) ? res.startupItems : [],
          scheduledTasks: Array.isArray(res.scheduledTasks) ? res.scheduledTasks : [],
        });
      }
    } finally {
      setIsLoadingStartupAdmin(false);
    }
  }, []);

  const loadWingetUpdates = useCallback(async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.checkWingetUpdates) return;
    setIsLoadingWinget(true);
    try {
      const res = await cy.checkWingetUpdates();
      setWingetState(res);
    } finally {
      setIsLoadingWinget(false);
    }
  }, []);

  const fetchInventory = useCallback(async () => {
    setIsLoadingInventory(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.getExtendedInventory) {
        const inv = await cy.getExtendedInventory();
        if (inv) setInventory(inv);
      } else {
        const res = await fetch("/api/system/extended-inventory").catch(() => null);
        if (res?.ok) setInventory(await res.json());
      }
    } catch (err) {
      console.error("Extended inventory error:", err);
    } finally {
      setIsLoadingInventory(false);
    }
  }, []);

  const runRemediation = async (action: string, label: string) => {
    setRemediatingAction(action);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.remediateSafe
        ? await cy.remediateSafe({ action })
        : await fetch("/api/system/remediate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          }).then((r) => r.json());
      if (res?.ok) {
        glassToast.success(label, res.message || "Completed safely");
      } else {
        glassToast.error(label, res?.error || "Remediation failed");
      }
    } catch (err: any) {
      glassToast.error(label, String(err));
    } finally {
      setRemediatingAction(null);
    }
  };

  const exportDiagnosticsJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      posture: diagnostics,
      telemetry,
      inventory,
      processCount: processes.length,
      connectionCount: connections.length,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cybershield-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    glassToast.success("Diagnostics Report Downloaded", "Saved formatted JSON file to Downloads.");
  };

  const fetchHostTelemetry = useCallback(async () => {
    setIsLoadingHost(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;

      const telRes = await fetch("/api/telemetry").catch(() => null);
      if (telRes?.ok) {
        const data = await telRes.json();
        setTelemetry(data);
      }

      if (cy?.getProcesses) {
        const procs = await cy.getProcesses();
        if (Array.isArray(procs)) {
          setProcesses(
            procs
              .map((p: any) => ({
                pid: Number(p.pid) || 0,
                name: String(p.name || "Unknown"),
                cpu: Number(p.cpu) || 0,
                memoryMb: Number(p.memoryMb ?? p.memUsageMb ?? 0),
              }))
              .sort((a, b) => b.memoryMb - a.memoryMb)
          );
        }
      }

      if (cy?.getNetworkConnections) {
        const nets = await cy.getNetworkConnections();
        if (Array.isArray(nets)) {
          setConnections(
            nets.map((n: any, idx: number) => ({
              id: `${n.protocol || "TCP"}-${n.pid || 0}-${n.localPort || ""}-${n.remoteAddress || ""}-${idx}`,
              protocol: String(n.protocol || "TCP").toUpperCase(),
              localAddress: String(n.localAddress || "0.0.0.0"),
              localPort: String(n.localPort || "*"),
              remoteAddress: String(n.remoteAddress || "*"),
              remotePort: String(n.remotePort || "*"),
              state: String(n.state || "ESTABLISHED").toUpperCase(),
              pid: Number(n.pid) || 0,
            }))
          );
        }
      }
    } catch (err) {
      console.error("Diagnostics fetch error:", err);
    } finally {
      setIsLoadingHost(false);
    }
  }, []);

  const runSecurityPostureCheck = useCallback(async () => {
    setIsCheckingPosture(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.diagnoseSystem) {
        const res = await cy.diagnoseSystem();
        if (res && typeof res.score === "number") setDiagnostics(res);
      } else {
        const res = await fetch("/api/system-diagnostics").catch(() => null);
        if (res?.ok) {
          const data = await res.json();
          if (typeof data.score === "number") setDiagnostics(data);
        }
      }
    } catch (err) {
      console.error("Posture check failed:", err);
    } finally {
      setIsCheckingPosture(false);
    }
  }, []);

  useEffect(() => {
    fetchHostTelemetry();
    runSecurityPostureCheck();
    fetchInventory();
    loadStartupAdmin();
  }, [fetchHostTelemetry, runSecurityPostureCheck, fetchInventory, loadStartupAdmin]);

  useEffect(() => {
    const onRun = () => {
      fetchHostTelemetry();
      runSecurityPostureCheck();
      fetchInventory();
    };
    window.addEventListener("cs2:run-diagnostics", onRun);
    return () => window.removeEventListener("cs2:run-diagnostics", onRun);
  }, [fetchHostTelemetry, runSecurityPostureCheck, fetchInventory]);

  const filteredConnections = useMemo(() => {
    if (socketFilter === "ALL") return connections;
    if (socketFilter === "LISTENING") {
      return connections.filter((c) => c.state === "LISTENING" || c.state === "LISTEN");
    }
    return connections.filter((c) => c.state === "ESTABLISHED");
  }, [connections, socketFilter]);

  const listeningCount = useMemo(
    () => connections.filter((c) => c.state === "LISTENING" || c.state === "LISTEN").length,
    [connections]
  );

  const postureChecks = useMemo(() => {
    const findEvidence = (idPrefix: string) =>
      (diagnostics?.findings || []).find((f) => String(f.id || "").startsWith(idPrefix));

    return [
      {
        code: "SEC-001",
        title: "Windows Defender Real-Time Protection",
        status: diagnostics?.defender?.status || "Pending",
        tone: (diagnostics?.defender?.realTime === true
          ? "healthy"
          : diagnostics
          ? "warn"
          : "neutral") as StatusTone,
        summary: diagnostics?.defender?.error || "Anti-malware & real-time engine status",
        evidence: diagnostics?.defender || findEvidence("SEC-001") || { status: "Pending inspection" },
      },
      {
        code: "SEC-002",
        title: "Windows Firewall Profiles",
        status: diagnostics?.firewall?.status || "Pending",
        tone: (diagnostics?.firewall?.status === "ENABLED"
          ? "healthy"
          : diagnostics
          ? "warn"
          : "neutral") as StatusTone,
        summary: "Domain, Private, and Public inbound firewall enforcement",
        evidence: diagnostics?.firewall || findEvidence("SEC-002") || { status: "Pending inspection" },
      },
      {
        code: "SEC-003",
        title: "UEFI Secure Boot Integrity",
        status: diagnostics?.secureBoot?.status || "Pending",
        tone: (diagnostics?.secureBoot?.enabled === true
          ? "healthy"
          : diagnostics
          ? "medium"
          : "neutral") as StatusTone,
        summary: diagnostics?.secureBoot?.error || "Platform firmware cryptographic boot chain",
        evidence: diagnostics?.secureBoot || findEvidence("SEC-003") || { status: "Pending inspection" },
      },
    ];
  }, [diagnostics]);

  const socketCols = useMemo<Array<DataTableColumn<ConnectionRow>>>(
    () => [
      {
        key: "protocol",
        header: "Proto",
        sortable: true,
        sortValue: (r) => r.protocol,
        render: (r) => <span className="font-mono font-semibold">{r.protocol}</span>,
      },
      {
        key: "local",
        header: "Local Endpoint",
        sortable: true,
        sortValue: (r) => `${r.localAddress}:${r.localPort}`,
        render: (r) => (
          <span className="font-mono text-[11px]" style={{ color: "var(--cs-text-primary)" }}>
            {r.localAddress}:{r.localPort}
          </span>
        ),
      },
      {
        key: "remote",
        header: "Remote Endpoint",
        sortable: true,
        sortValue: (r) => `${r.remoteAddress}:${r.remotePort}`,
        render: (r) => (
          <span className="font-mono text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
            {r.remoteAddress}:{r.remotePort}
          </span>
        ),
      },
      {
        key: "pid",
        header: "Process / PID",
        align: "right",
        sortable: true,
        sortValue: (r) => r.pid,
        render: (r) => (
          <div className="text-right">
            <div className="text-[11px] font-semibold truncate max-w-[120px]" style={{ color: "var(--cs-text-primary)" }}>
              {r.processName || "Process"}
            </div>
            <div className="font-mono text-[10px] tabular-nums" style={{ color: "var(--cs-text-muted)" }}>
              PID {r.pid}
            </div>
          </div>
        ),
      },
      {
        key: "geo",
        header: "GeoIP / Scope",
        render: (r) => (
          <span className="text-[10px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
            {r.geo?.countryCode ? `${r.geo.countryCode}${r.geo.org ? ` • ${r.geo.org}` : ""}` : r.state === "LISTENING" ? "Host Bind" : "Unmapped"}
          </span>
        ),
      },
      {
        key: "state",
        header: "State",
        align: "right",
        sortable: true,
        sortValue: (r) => r.state,
        render: (r) => (
          <StatusPill
            tone={r.state === "ESTABLISHED" ? "accent" : r.state.includes("LISTEN") ? "healthy" : "neutral"}
            label={r.state}
          />
        ),
      },
    ],
    []
  );

  const processCols = useMemo<Array<DataTableColumn<ProcessRow>>>(
    () => [
      {
        key: "name",
        header: "Process Name",
        sortable: true,
        sortValue: (r) => r.name,
        render: (r) => (
          <span className="font-semibold truncate block max-w-[240px]" style={{ color: "var(--cs-text-primary)" }}>
            {r.name}
          </span>
        ),
      },
      {
        key: "pid",
        header: "PID",
        sortable: true,
        sortValue: (r) => r.pid,
        render: (r) => (
          <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
            {r.pid}
          </span>
        ),
      },
      {
        key: "memoryMb",
        header: "Working Set",
        align: "right",
        sortable: true,
        sortValue: (r) => r.memoryMb,
        render: (r) => (
          <span className="font-mono font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
            {r.memoryMb.toFixed(1)} MB
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-4">
      {/* 4 Hardware & Socket MetricCards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="CPU & Logical Cores"
          value={telemetry?.cpu?.loadPercent !== undefined ? `${telemetry.cpu.loadPercent}%` : null}
          delta={`${telemetry?.cpu?.cores ?? "—"} cores • ${telemetry?.cpu?.speedGhz ?? "—"} GHz`}
          sparkline={ringBuffer.map((s) => s.cpu)}
          skeleton={isLoadingHost && !telemetry}
          icon={<Cpu className="w-4 h-4" />}
          subtitle={telemetry?.cpu?.model || "Host processor"}
        />

        <MetricCard
          label="Physical Memory"
          value={telemetry?.memory?.usagePercent !== undefined ? `${telemetry.memory.usagePercent}%` : null}
          delta={
            telemetry?.memory
              ? `${telemetry.memory.usedGb} / ${telemetry.memory.totalGb} GB used`
              : "Reading RAM"
          }
          progressPercent={telemetry?.memory?.usagePercent ?? null}
          sparkline={ringBuffer.map((s) => s.ram)}
          skeleton={isLoadingHost && !telemetry}
          icon={<Activity className="w-4 h-4" />}
          subtitle={telemetry?.host?.osBuild || "System memory pool"}
        />

        <MetricCard
          label="GPU & Storage (C:\)"
          value={telemetry?.disk?.usagePercent !== undefined ? `${telemetry.disk.usagePercent}%` : null}
          delta={
            telemetry?.disk
              ? `${telemetry.disk.usedGb} / ${telemetry.disk.totalGb} GB`
              : "Reading NTFS"
          }
          progressPercent={telemetry?.disk?.usagePercent ?? null}
          skeleton={isLoadingHost && !telemetry}
          icon={<HardDrive className="w-4 h-4" />}
          subtitle={telemetry?.gpu?.model || "Graphics adapter"}
        />

        <MetricCard
          label="TCP Sockets"
          value={connections.length}
          delta={`${listeningCount} listening • ${connections.length - listeningCount} established`}
          icon={<Network className="w-4 h-4" />}
          subtitle="Live netstat snapshot"
          action={
            <GlassButton
              variant="secondary"
              size="sm"
              loading={isLoadingHost}
              onClick={fetchHostTelemetry}
              icon={<RefreshCw className="w-3 h-3" />}
            >
              Refresh
            </GlassButton>
          }
        />
      </div>

      {/* Section Toolbar & Export Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<"POSTURE" | "HARDWARE" | "STARTUP" | "EVENTLOG" | "UPDATES" | "SOCKETS">
          size="md"
          ariaLabel="Diagnostics view section"
          value={diagTab}
          onChange={(nextTab) => {
            setDiagTab(nextTab);
            if (nextTab === "EVENTLOG" && !eventLogRes) loadEventLogs();
            if (nextTab === "UPDATES" && !wingetState) loadWingetUpdates();
          }}
          options={[
            { id: "POSTURE", label: "Posture & Fixes" },
            { id: "HARDWARE", label: "Hardware & SMART", badge: inventory?.disks?.length || 0 },
            { id: "STARTUP", label: "Startup & Tasks", badge: startupAdmin.startupItems.length || inventory?.startupItems?.length || 0 },
            { id: "EVENTLOG", label: "Event Log", badge: eventLogRes?.events?.length || 0 },
            { id: "UPDATES", label: "Updates", badge: wingetState?.updates?.length || 0 },
            { id: "SOCKETS", label: "Network Monitor", badge: connections.length },
          ]}
        />

        <div className="flex items-center gap-2">
          <GlassButton
            variant="secondary"
            size="sm"
            onClick={exportDiagnosticsJson}
            icon={<Download className="w-3.5 h-3.5" />}
          >
            Export JSON
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="sm"
            onClick={() => window.print()}
            icon={<Printer className="w-3.5 h-3.5" />}
          >
            Print / PDF
          </GlassButton>
        </div>
      </div>

      {/* Security Posture Card (SEC-001, SEC-002, SEC-003 with StructuredTree Evidence) */}
      {diagTab === "POSTURE" && (
        <div className="space-y-4">
          <GlassCard
            title="Windows Security Posture"
            subtitle={
              diagnostics
                ? `Composite Posture Score: ${diagnostics.score}/100 • Evaluated ${new Date(
                    diagnostics.timestamp
                  ).toLocaleTimeString()}`
                : "Checking Defender, Firewall & UEFI Secure Boot..."
            }
            headerActions={
              <GlassButton
                variant="primary"
                size="sm"
                loading={isCheckingPosture}
                onClick={runSecurityPostureCheck}
                icon={<ShieldCheck className="w-3.5 h-3.5" />}
              >
                Re-run Check
              </GlassButton>
            }
          >
            <div className="space-y-2.5">
              {postureChecks.map((chk) => {
                const expanded = Boolean(expandedRules[chk.code]);
                return (
                  <div key={chk.code} className="rounded-2xl cs-glass-subtle p-3.5">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="px-2 py-0.5 rounded-md font-mono text-[10px] font-bold shrink-0"
                          style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
                        >
                          {chk.code}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                            {chk.title}
                          </div>
                          <div className="text-[11px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                            {chk.summary}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <StatusPill tone={chk.tone} label={chk.status} />
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRules((prev) => ({ ...prev, [chk.code]: !prev[chk.code] }))
                          }
                          aria-expanded={expanded}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium cs-glass-elevated cursor-pointer"
                          style={{ color: "var(--cs-text-secondary)" }}
                        >
                          {expanded ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                          <span>Inspect Evidence</span>
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div
                        className="mt-3 p-3 rounded-xl border"
                        style={{
                          backgroundColor: "var(--cs-bg-input)",
                          borderColor: "var(--cs-border-subtle)",
                        }}
                      >
                        <StructuredDataTree data={chk.evidence} maxDepthExpanded={3} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </GlassCard>

          <GlassCard
            title="Safe Endpoint Remediation Actions"
            subtitle="Allowlisted, non-destructive system maintenance & security shortcuts"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-2xl cs-glass-subtle flex flex-col justify-between gap-3">
                <div>
                  <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Defender Quick Scan
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--cs-text-muted)" }}>
                    Triggers a real Microsoft Defender Quick Scan on system memory &amp; startup paths.
                  </p>
                </div>
                <GlassButton
                  variant="primary"
                  size="sm"
                  loading={remediatingAction === "DEFENDER_QUICK_SCAN"}
                  onClick={() => runRemediation("DEFENDER_QUICK_SCAN", "Defender Quick Scan")}
                  icon={<ShieldCheck className="w-3 h-3" />}
                >
                  Run Quick Scan
                </GlassButton>
              </div>

              <div className="p-3.5 rounded-2xl cs-glass-subtle flex flex-col justify-between gap-3">
                <div>
                  <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Update Signatures
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--cs-text-muted)" }}>
                    Pulls latest Microsoft Defender threat definitions via Update-MpSignature.
                  </p>
                </div>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={remediatingAction === "DEFENDER_UPDATE_SIGNATURES"}
                  onClick={() => runRemediation("DEFENDER_UPDATE_SIGNATURES", "Defender Signatures")}
                  icon={<RefreshCw className="w-3 h-3" />}
                >
                  Update Definitions
                </GlassButton>
              </div>

              <div className="p-3.5 rounded-2xl cs-glass-subtle flex flex-col justify-between gap-3">
                <div>
                  <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Windows Security Center
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--cs-text-muted)" }}>
                    Opens native Windows Defender Threat &amp; Virus protection controls.
                  </p>
                </div>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={remediatingAction === "OPEN_WINDOWS_SECURITY"}
                  onClick={() => runRemediation("OPEN_WINDOWS_SECURITY", "Windows Security")}
                  icon={<Wrench className="w-3 h-3" />}
                >
                  Open Security Center
                </GlassButton>
              </div>

              <div className="p-3.5 rounded-2xl cs-glass-subtle flex flex-col justify-between gap-3">
                <div>
                  <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Flush DNS Resolver Cache
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--cs-text-muted)" }}>
                    Clears stale local DNS cache entries via native ipconfig /flushdns.
                  </p>
                </div>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={remediatingAction === "FLUSH_DNS_CACHE"}
                  onClick={() => runRemediation("FLUSH_DNS_CACHE", "Flush DNS Cache")}
                  icon={<RefreshCw className="w-3 h-3" />}
                >
                  Flush DNS Cache
                </GlassButton>
              </div>

              <div className="p-3.5 rounded-2xl cs-glass-subtle flex flex-col justify-between gap-3">
                <div>
                  <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Clear Temporary Scanner Cache
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--cs-text-muted)" }}>
                    Purges CyberShield temporary staging directories inside OS temp folder.
                  </p>
                </div>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={remediatingAction === "CLEAR_TEMP_CACHE"}
                  onClick={() => runRemediation("CLEAR_TEMP_CACHE", "Clear Temp Cache")}
                  icon={<Wrench className="w-3 h-3" />}
                >
                  Clean Temp Cache
                </GlassButton>
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Hardware, Battery, SMART Physical Disks & Services */}
      {diagTab === "HARDWARE" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-6 space-y-4">
            <GlassCard
              title="Physical Disks & SMART Health"
              subtitle="Live Windows Get-PhysicalDisk status"
              headerActions={
                <GlassButton variant="secondary" size="sm" loading={isLoadingInventory} onClick={fetchInventory}>
                  Refresh
                </GlassButton>
              }
            >
              {!inventory?.disks?.length ? (
                <p className="text-xs" style={{ color: "var(--cs-text-muted)" }}>
                  {isLoadingInventory ? "Querying physical disk controllers..." : "No SMART physical disk metrics available."}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {inventory.disks.map((d: any, i: number) => (
                    <div key={`${d.name}-${i}`} className="p-3 rounded-2xl cs-glass-subtle flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                          {d.name}
                        </div>
                        <div className="text-[11px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                          {d.mediaType} · {d.sizeGb} GB · {d.operationalStatus}
                        </div>
                      </div>
                      <StatusPill
                        tone={String(d.healthStatus).toLowerCase() === "healthy" ? "healthy" : "warn"}
                        label={d.healthStatus || "Unknown"}
                      />
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard title="OS Environment & Battery" subtitle="Platform architecture & power state">
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 rounded-xl cs-glass-subtle">
                  <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                    Hostname / Arch
                  </span>
                  <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    {inventory?.system?.hostname || "—"} ({inventory?.system?.arch || "x64"})
                  </span>
                </div>
                <div className="p-3 rounded-xl cs-glass-subtle">
                  <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                    Uptime
                  </span>
                  <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    {inventory?.system?.uptimeSeconds
                      ? `${Math.floor(inventory.system.uptimeSeconds / 3600)}h ${Math.floor(
                          (inventory.system.uptimeSeconds % 3600) / 60
                        )}m`
                      : "—"}
                  </span>
                </div>
                <div className="p-3 rounded-xl cs-glass-subtle col-span-2">
                  <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                    Battery / Power
                  </span>
                  <span className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    {inventory?.battery
                      ? `${inventory.battery.name} — ${inventory.battery.chargePercent}% remaining`
                      : "AC Desktop Power (No battery reported)"}
                  </span>
                </div>
              </div>
            </GlassCard>
          </div>

          <div className="xl:col-span-6">
            <GlassCard title="Active Windows Services" subtitle="Running core services sample">
              <DataTable<any>
                rows={inventory?.services || []}
                getRowKey={(r, idx) => `${r.name}-${idx}`}
                searchable
                searchPlaceholder="Filter services..."
                height={340}
                loading={isLoadingInventory && !inventory}
                columns={[
                  {
                    key: "name",
                    header: "Service",
                    sortable: true,
                    sortValue: (r) => r.displayName || r.name,
                    render: (r) => (
                      <div className="max-w-[260px]">
                        <div className="font-semibold truncate flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                          <Server className="w-3 h-3 opacity-60 shrink-0" />
                          <span className="truncate">{r.displayName}</span>
                        </div>
                        <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                          {r.name}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: "status",
                    header: "State",
                    align: "right",
                    render: (r) => <StatusPill tone="healthy" label={r.status || "Running"} />,
                  },
                ]}
              />
            </GlassCard>
          </div>
        </div>
      )}

      {/* Startup & Scheduled Tasks Manager + Installed Software */}
      {diagTab === "STARTUP" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-6">
              <GlassCard
                title="Startup Autorun Manager (Consent-Gated)"
                subtitle="HKCU/HKLM Run keys with Authenticode check. HKCU items support instant disable & restore."
                headerActions={
                  <div className="flex items-center gap-2">
                    <GlassButton variant="secondary" size="sm" loading={isLoadingStartupAdmin} onClick={loadStartupAdmin}>
                      Refresh
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        downloadCsvFile(
                          `cybershield-startup-${new Date().toISOString().slice(0, 10)}.csv`,
                          ["Name", "Scope", "Enabled", "Signature", "Command"],
                          startupAdmin.startupItems.map((s) => [s.name, s.scope, s.enabled, s.signatureStatus || "Unknown", s.command])
                        );
                        glassToast.success("Exported Startup CSV");
                      }}
                    >
                      CSV
                    </GlassButton>
                  </div>
                }
              >
                <DataTable<any>
                  rows={startupAdmin.startupItems}
                  getRowKey={(r, idx) => `${r.id || r.name}-${idx}`}
                  searchable
                  searchPlaceholder="Filter startup programs..."
                  height={320}
                  loading={isLoadingStartupAdmin}
                  emptyTitle="No startup items detected"
                  emptyDescription="Click Refresh to enumerate HKCU and HKLM Run keys."
                  columns={[
                    {
                      key: "name",
                      header: "Program",
                      sortable: true,
                      sortValue: (r) => r.name || "",
                      render: (r) => (
                        <div className="max-w-[230px]">
                          <div className="font-semibold flex items-center gap-1.5 truncate" style={{ color: "var(--cs-text-primary)" }}>
                            <PlayCircle className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--cs-accent)" }} />
                            <span className="truncate">{r.name}</span>
                          </div>
                          <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                            {r.command}
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: "signature",
                      header: "Sig / State",
                      render: (r) => (
                        <div className="flex flex-col gap-1">
                          <StatusPill tone={r.enabled ? "healthy" : "warn"} label={r.enabled ? `${r.scope} Enabled` : "Disabled"} size="sm" />
                          <span className="text-[10px] font-mono" style={{ color: r.signatureStatus && r.signatureStatus !== "Valid" ? "var(--cs-critical-text)" : "var(--cs-text-muted)" }}>
                            {r.signatureStatus || "N/A"}
                          </span>
                        </div>
                      ),
                    },
                    {
                      key: "actions",
                      header: "Action",
                      align: "right",
                      render: (r) =>
                        r.criticalGuard || r.scope === "HKLM" ? (
                          <span className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                            {r.criticalGuard ? "OS Protected" : "Admin HKLM"}
                          </span>
                        ) : (
                          <GlassButton
                            variant={r.enabled ? "danger" : "secondary"}
                            size="sm"
                            onClick={() =>
                              setPendingConsent({
                                title: `${r.enabled ? "Disable" : "Enable"} Startup Entry`,
                                description: `${r.enabled ? "Move HKCU Run entry to CyberShield disabled registry backup so it does not auto-launch." : "Restore HKCU Run entry to active Windows startup."} Logged to tamper-evident audit chain.`,
                                targetLabel: `${r.name} (${r.command})`,
                                actionLabel: r.enabled ? "Disable Startup Item" : "Restore Startup Item",
                                danger: r.enabled,
                                onConfirm: async () => {
                                  const cy = (window as any).cybershield;
                                  const res = await cy.toggleStartupOrTask({
                                    itemKind: "STARTUP_ITEM",
                                    id: r.id,
                                    name: r.name,
                                    location: r.location,
                                    command: r.command,
                                    enable: !r.enabled,
                                  });
                                  if (res?.ok) {
                                    glassToast.success(res.message);
                                    await loadStartupAdmin();
                                  } else {
                                    glassToast.error("Startup Toggle Failed", res?.error || "Access denied");
                                  }
                                },
                              })
                            }
                          >
                            {r.enabled ? "Disable" : "Enable"}
                          </GlassButton>
                        ),
                    },
                  ]}
                />
              </GlassCard>
            </div>

            <div className="xl:col-span-6">
              <GlassCard title="User Scheduled Tasks (Non-Microsoft)" subtitle="Inspect and toggle non-OS Windows Scheduled Tasks with audit trail">
                <DataTable<any>
                  rows={startupAdmin.scheduledTasks}
                  getRowKey={(r, idx) => `${r.id || r.name}-${idx}`}
                  searchable
                  searchPlaceholder="Search scheduled tasks..."
                  height={320}
                  loading={isLoadingStartupAdmin}
                  emptyTitle="No non-Microsoft scheduled tasks found"
                  emptyDescription="Only custom or third-party tasks outside \\Microsoft\\Windows are listed."
                  columns={[
                    {
                      key: "name",
                      header: "Task Name",
                      sortable: true,
                      sortValue: (r) => r.name || "",
                      render: (r) => (
                        <div className="max-w-[230px]">
                          <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>{r.name}</div>
                          <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>{r.command || r.taskPath}</div>
                        </div>
                      ),
                    },
                    {
                      key: "state",
                      header: "State",
                      render: (r) => <StatusPill tone={r.enabled ? "healthy" : "warn"} label={r.state || "Unknown"} size="sm" />,
                    },
                    {
                      key: "toggle",
                      header: "Action",
                      align: "right",
                      render: (r) =>
                        r.criticalGuard ? (
                          <span className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>Protected</span>
                        ) : (
                          <GlassButton
                            variant={r.enabled ? "danger" : "secondary"}
                            size="sm"
                            onClick={() =>
                              setPendingConsent({
                                title: `${r.enabled ? "Disable" : "Enable"} Scheduled Task`,
                                description: "Modifies Windows Task Scheduler state and records this action in the SHA-256 policy audit chain.",
                                targetLabel: `${r.taskPath}${r.name}`,
                                actionLabel: r.enabled ? "Disable Task" : "Enable Task",
                                danger: r.enabled,
                                onConfirm: async () => {
                                  const cy = (window as any).cybershield;
                                  const res = await cy.toggleStartupOrTask({
                                    itemKind: "SCHEDULED_TASK",
                                    id: r.id,
                                    name: r.name,
                                    taskPath: r.taskPath || "\\",
                                    command: r.command || "",
                                    enable: !r.enabled,
                                  });
                                  if (res?.ok) {
                                    glassToast.success(res.message);
                                    await loadStartupAdmin();
                                  } else {
                                    glassToast.error("Task Toggle Failed", res?.error || "Access denied (may require Admin)");
                                  }
                                },
                              })
                            }
                          >
                            {r.enabled ? "Disable" : "Enable"}
                          </GlassButton>
                        ),
                    },
                  ]}
                />
              </GlassCard>
            </div>
          </div>

          <GlassCard title="Installed Applications Inventory" subtitle="HKLM Uninstall registry sample">
            <DataTable<any>
              rows={inventory?.installedSoftware || []}
              getRowKey={(r, idx) => `${r.name}-${idx}`}
              searchable
              searchPlaceholder="Search installed apps or publisher..."
              height={260}
              loading={isLoadingInventory && !inventory}
              columns={[
                {
                  key: "name",
                  header: "Application",
                  sortable: true,
                  sortValue: (r) => r.name || "",
                  render: (r) => (
                    <div className="max-w-[260px]">
                      <div className="font-semibold flex items-center gap-1.5 truncate" style={{ color: "var(--cs-text-primary)" }}>
                        <Package className="w-3.5 h-3.5 opacity-60 shrink-0" />
                        <span className="truncate">{r.name}</span>
                      </div>
                      <div className="text-[10px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                        {r.publisher}
                      </div>
                    </div>
                  ),
                },
                {
                  key: "version",
                  header: "Version",
                  align: "right",
                  render: (r) => (
                    <span className="font-mono text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      {r.version}
                    </span>
                  ),
                },
              ]}
            />
          </GlassCard>
        </div>
      )}

      {/* Windows Event Log Viewer */}
      {diagTab === "EVENTLOG" && (
        <GlassCard
          title="Windows Event Log Inspector"
          subtitle="Live Win32 Event Viewer channels (Application, System, Security)"
          headerActions={
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl<"Application" | "System" | "Security">
                size="sm"
                ariaLabel="Event log channel"
                value={eventLogName}
                onChange={(val) => {
                  setEventLogName(val);
                  loadEventLogs(val, eventLogLevel, eventLogSearch);
                }}
                options={[
                  { id: "Application", label: "Application" },
                  { id: "System", label: "System" },
                  { id: "Security", label: "Security" },
                ]}
              />
              <select
                aria-label="Event log severity"
                value={eventLogLevel}
                onChange={(e) => {
                  const lvl = e.target.value as any;
                  setEventLogLevel(lvl);
                  loadEventLogs(eventLogName, lvl, eventLogSearch);
                }}
                className="h-8 px-2.5 rounded-full border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              >
                <option value="ALL">All Levels</option>
                <option value="CRITICAL">Critical</option>
                <option value="ERROR">Error</option>
                <option value="WARNING">Warning</option>
                <option value="INFO">Info</option>
              </select>
              <GlassButton
                variant="secondary"
                size="sm"
                loading={isLoadingEvents}
                onClick={() => loadEventLogs()}
              >
                Refresh
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="sm"
                disabled={!eventLogRes?.events?.length}
                onClick={() => {
                  downloadCsvFile(
                    `cybershield-eventlog-${eventLogName}-${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Time", "EventID", "Level", "Provider", "Message"],
                    (eventLogRes?.events || []).map((ev) => [ev.timeCreated, ev.eventId, ev.level, ev.provider, ev.message])
                  );
                  glassToast.success("Exported Event Log CSV");
                }}
              >
                Export CSV
              </GlassButton>
            </div>
          }
        >
          {eventLogRes?.accessDenied && (
            <div className="mb-3 p-3 rounded-2xl cs-glass-subtle text-xs" style={{ color: "var(--cs-warning-text)" }}>
              <strong>Access Restricted:</strong> {eventLogRes.error}
            </div>
          )}
          <div className="mb-3 flex gap-2">
            <input
              type="text"
              value={eventLogSearch}
              onChange={(e) => setEventLogSearch(e.target.value)}
              placeholder="Search Event ID, provider, or message..."
              className="flex-1 h-9 px-3 rounded-xl border text-xs cs-glass"
              style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
            />
            <GlassButton variant="primary" size="sm" onClick={() => loadEventLogs()}>
              Query Log
            </GlassButton>
          </div>
          <DataTable<any>
            rows={eventLogRes?.events || []}
            getRowKey={(r, i) => `${r.eventId}-${r.timeCreated}-${i}`}
            height={340}
            loading={isLoadingEvents}
            emptyTitle={eventLogRes?.accessDenied ? "Privilege Required" : "No events matched query"}
            emptyDescription={eventLogRes?.error || "Adjust channel or severity filter and click Query Log."}
            columns={[
              {
                key: "level",
                header: "Level / ID",
                render: (r) => (
                  <div className="space-y-0.5">
                    <StatusPill
                      tone={/critical|error/i.test(r.level) ? "critical" : /warn/i.test(r.level) ? "warn" : "neutral"}
                      label={r.level}
                      size="sm"
                    />
                    <div className="font-mono text-[10px]" style={{ color: "var(--cs-text-muted)" }}>ID {r.eventId}</div>
                  </div>
                ),
              },
              {
                key: "provider",
                header: "Provider & Message",
                render: (r) => (
                  <div className="max-w-xl">
                    <div className="font-semibold text-xs" style={{ color: "var(--cs-text-primary)" }}>{r.provider}</div>
                    <div className="text-[11px] line-clamp-2" style={{ color: "var(--cs-text-secondary)" }}>{r.message}</div>
                  </div>
                ),
              },
              {
                key: "time",
                header: "Timestamp",
                align: "right",
                render: (r) => (
                  <span className="font-mono text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                    {String(r.timeCreated || "").slice(0, 19).replace("T", " ")}
                  </span>
                ),
              },
            ]}
          />
        </GlassCard>
      )}

      {/* winget Software Updates */}
      {diagTab === "UPDATES" && (
        <GlassCard
          title="Software Update Center (Windows winget)"
          subtitle="Checks installed packages against official Windows Package Manager repositories; updates require consent"
          headerActions={
            <GlassButton variant="primary" size="sm" loading={isLoadingWinget} onClick={loadWingetUpdates}>
              Check Updates
            </GlassButton>
          }
        >
          {wingetState && !wingetState.available ? (
            <div className="p-4 rounded-2xl cs-glass-subtle text-xs" style={{ color: "var(--cs-warning-text)" }}>
              <strong>winget Unavailable:</strong> {wingetState.error}
            </div>
          ) : (
            <DataTable<any>
              rows={wingetState?.updates || []}
              getRowKey={(r, i) => `${r.id}-${i}`}
              height={320}
              loading={isLoadingWinget}
              searchable
              searchPlaceholder="Filter packages..."
              emptyTitle="All Checked Packages Up to Date"
              emptyDescription={wingetState?.error || "Click Check Updates to query winget for available upgrades."}
              columns={[
                {
                  key: "name",
                  header: "Package",
                  render: (r) => (
                    <div>
                      <div className="font-semibold text-xs" style={{ color: "var(--cs-text-primary)" }}>{r.name}</div>
                      <div className="font-mono text-[10px]" style={{ color: "var(--cs-text-muted)" }}>{r.id}</div>
                    </div>
                  ),
                },
                {
                  key: "versions",
                  header: "Current -> Available",
                  render: (r) => (
                    <span className="font-mono text-[11px]">
                      {r.currentVersion} &rarr; <strong style={{ color: "var(--cs-accent)" }}>{r.availableVersion}</strong>
                    </span>
                  ),
                },
                {
                  key: "action",
                  header: "Upgrade",
                  align: "right",
                  render: (r) => (
                    <GlassButton
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        setPendingConsent({
                          title: `Upgrade Package via winget`,
                          description: "Runs winget upgrade cleanly without shell execution and records an audit entry.",
                          targetLabel: `${r.name} (${r.id}: ${r.currentVersion} -> ${r.availableVersion})`,
                          actionLabel: "Install Upgrade",
                          onConfirm: async () => {
                            const cy = (window as any).cybershield;
                            const res = await cy.runWingetUpgrade({ packageId: r.id });
                            if (res?.ok) {
                              glassToast.success("Package Upgraded", r.id);
                              await loadWingetUpdates();
                            } else {
                              glassToast.error("Upgrade Failed", res?.error || "winget error");
                            }
                          },
                        })
                      }
                    >
                      Update
                    </GlassButton>
                  ),
                },
              ]}
            />
          )}
        </GlassCard>
      )}

      {/* TCP Connections, Local GeoIP & Virtualized Processes */}
      {diagTab === "SOCKETS" && (
        <div className="space-y-4">
          <GlassCard
            title="Offline IP Prefix / GeoIP Inspector"
            subtitle="Checks private RFC1918 subnets or a user-loaded local GeoIP CSV file in Settings (zero network lookup)"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={geoIpInput}
                onChange={(e) => setGeoIpInput(e.target.value)}
                placeholder="Enter IP address to inspect (e.g., 1.1.1.1 or 192.168.1.1)..."
                className="flex-1 min-w-[220px] h-9 px-3 rounded-xl border font-mono cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <GlassButton
                variant="primary"
                size="sm"
                onClick={async () => {
                  const cy = (window as any).cybershield;
                  if (!cy?.lookupIpGeo || !geoIpInput.trim()) return;
                  const res = await cy.lookupIpGeo({ ip: geoIpInput.trim() });
                  setGeoLookupRes(res);
                }}
              >
                Lookup Offline
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  downloadCsvFile(
                    `cybershield-sockets-${new Date().toISOString().slice(0, 10)}.csv`,
                    ["Proto", "Local", "Remote", "PID", "Process", "State", "GeoIP"],
                    filteredConnections.map((c) => [
                      c.protocol,
                      `${c.localAddress}:${c.localPort}`,
                      `${c.remoteAddress}:${c.remotePort}`,
                      c.pid,
                      c.processName || "Unknown",
                      c.state,
                      c.geo?.message || "",
                    ])
                  );
                  glassToast.success("Exported Network Connections CSV");
                }}
              >
                Export CSV
              </GlassButton>
            </div>
            {geoLookupRes && (
              <div className="mt-2.5 p-2.5 rounded-xl cs-glass-subtle text-xs font-mono">
                {geoLookupRes.ok ? geoLookupRes.message : geoLookupRes.error}
              </div>
            )}
          </GlassCard>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7">
              <GlassCard
                title="Active TCP Connections"
                subtitle="Read-only netstat socket table with process &amp; optional local GeoIP scope"
                headerActions={
                  <SegmentedControl<"ALL" | "ESTABLISHED" | "LISTENING">
                    size="sm"
                    ariaLabel="TCP state filter"
                    value={socketFilter}
                    onChange={setSocketFilter}
                    options={[
                      { id: "ALL", label: "All", badge: connections.length },
                      { id: "ESTABLISHED", label: "Established" },
                      { id: "LISTENING", label: "Listening", badge: listeningCount },
                    ]}
                  />
                }
              >
                <DataTable<ConnectionRow>
                  rows={filteredConnections}
                  columns={socketCols}
                  getRowKey={(r) => r.id}
                  searchable
                  searchPlaceholder="Filter by IP, port, process, or PID..."
                  searchFilter={(r, q) =>
                    `${r.localAddress}:${r.localPort} ${r.remoteAddress}:${r.remotePort} ${r.processName || ""} ${r.pid} ${r.state}`
                      .toLowerCase()
                      .includes(q)
                  }
                  loading={isLoadingHost && connections.length === 0}
                  height={340}
                  expandable
                  emptyTitle="No sockets match filter"
                  emptyDescription="Try switching to All or refreshing host network sockets."
                />
              </GlassCard>
            </div>

            <div className="xl:col-span-5">
              <GlassCard
                title="Host Process Table (Virtualized)"
                subtitle={`${processes.length} active Windows processes`}
              >
                <DataTable<ProcessRow>
                  rows={processes}
                  columns={processCols}
                  getRowKey={(r, i) => `${r.pid}-${r.name}-${i}`}
                  searchable
                  searchPlaceholder="Search process name or PID..."
                  searchFilter={(r, q) =>
                    r.name.toLowerCase().includes(q) || String(r.pid).includes(q)
                  }
                  loading={isLoadingHost && processes.length === 0}
                  height={340}
                  rowHeight={42}
                  expandable
                  emptyTitle="No matching processes"
                  emptyDescription="Search by executable name or numeric PID."
                />
              </GlassCard>
            </div>
          </div>
        </div>
      )}

      {pendingConsent && (
        <ConsentConfirmDialog
          open={Boolean(pendingConsent)}
          title={pendingConsent.title}
          effectDescription={pendingConsent.description}
          targetLabel={pendingConsent.targetLabel}
          confirmLabel={pendingConsent.actionLabel}
          danger={pendingConsent.danger}
          isSubmitting={consentBusy}
          onCancel={() => setPendingConsent(null)}
          onConfirm={async () => {
            setConsentBusy(true);
            try {
              await pendingConsent.onConfirm();
            } finally {
              setConsentBusy(false);
              setPendingConsent(null);
            }
          }}
        />
      )}
    </div>
  );
};
