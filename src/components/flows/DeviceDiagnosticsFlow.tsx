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
  const [diagTab, setDiagTab] = useState<"POSTURE" | "HARDWARE" | "STARTUP" | "SOCKETS">("POSTURE");
  const [inventory, setInventory] = useState<any>(null);
  const [isLoadingInventory, setIsLoadingInventory] = useState(false);
  const [remediatingAction, setRemediatingAction] = useState<string | null>(null);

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
  }, [fetchHostTelemetry, runSecurityPostureCheck, fetchInventory]);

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
        header: "PID",
        align: "right",
        sortable: true,
        sortValue: (r) => r.pid,
        render: (r) => <span className="font-mono tabular-nums">{r.pid}</span>,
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
        <SegmentedControl<"POSTURE" | "HARDWARE" | "STARTUP" | "SOCKETS">
          size="md"
          ariaLabel="Diagnostics view section"
          value={diagTab}
          onChange={setDiagTab}
          options={[
            { id: "POSTURE", label: "Posture & Fixes" },
            { id: "HARDWARE", label: "Hardware & SMART", badge: inventory?.disks?.length || 0 },
            { id: "STARTUP", label: "Startup & Apps", badge: inventory?.startupItems?.length || 0 },
            { id: "SOCKETS", label: "Sockets & Processes", badge: connections.length },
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
                  variant="primary"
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

      {/* Startup Entries & Installed Applications */}
      {diagTab === "STARTUP" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-6">
            <GlassCard title="Startup Autorun Entries" subtitle="Win32_StartupCommand registry & startup commands">
              <DataTable<any>
                rows={inventory?.startupItems || []}
                getRowKey={(r, idx) => `${r.name}-${idx}`}
                searchable
                searchPlaceholder="Filter startup programs..."
                height={340}
                loading={isLoadingInventory && !inventory}
                emptyTitle="No startup items found"
                emptyDescription="Win32_StartupCommand returned zero entries."
                columns={[
                  {
                    key: "name",
                    header: "Program",
                    sortable: true,
                    sortValue: (r) => r.name || "",
                    render: (r) => (
                      <div className="max-w-[260px]">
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
                    key: "location",
                    header: "Source",
                    render: (r) => (
                      <span className="text-[11px] font-mono truncate block max-w-[140px]" style={{ color: "var(--cs-text-secondary)" }}>
                        {r.location}
                      </span>
                    ),
                  },
                ]}
              />
            </GlassCard>
          </div>

          <div className="xl:col-span-6">
            <GlassCard title="Installed Applications Inventory" subtitle="HKLM Uninstall registry sample">
              <DataTable<any>
                rows={inventory?.installedSoftware || []}
                getRowKey={(r, idx) => `${r.name}-${idx}`}
                searchable
                searchPlaceholder="Search installed apps or publisher..."
                height={340}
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
        </div>
      )}

      {/* TCP Connections & Virtualized Processes */}
      {diagTab === "SOCKETS" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-7">
            <GlassCard
              title="Active TCP Connections"
              subtitle="Read-only netstat socket table"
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
                searchPlaceholder="Filter by IP, port, or PID..."
                searchFilter={(r, q) =>
                  `${r.localAddress}:${r.localPort} ${r.remoteAddress}:${r.remotePort} ${r.pid} ${r.state}`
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
      )}
    </div>
  );
};
