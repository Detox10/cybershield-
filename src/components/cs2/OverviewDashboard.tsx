"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  HardDrive,
  Network,
  Layers,
  Radio,
  ArrowRight,
  ArrowLeftRight,
  ShieldCheck,
  Wrench,
  X,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import { AlertDrawerItem, GlassButton, GlassCard, MetricCard, StatusPill, glassToast } from "@/components/glass";
import { HealthHeroBar } from "./HealthHeroBar";
import { TelemetryAreaChart } from "./TelemetryAreaChart";
import { ActivityRail } from "./ActivityRail";
import { Cs2Tab, DiagnosticsResult, FleetListenerStatus, GovernorStatus } from "./types";

interface OverviewDashboardProps {
  onNavigateTab: (tab: Cs2Tab) => void;
  onOpenAlert?: (item: AlertDrawerItem) => void;
  severityFilters?: string[];
}

type OverviewWidgetId = "telemetry-chart" | "activity-feed";
const LAYOUT_STORAGE_KEY = "cybershield_overview_layout_v1";

function loadWidgetOrder(): OverviewWidgetId[] {
  if (typeof window === "undefined") return ["telemetry-chart", "activity-feed"];
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        parsed.includes("telemetry-chart") &&
        parsed.includes("activity-feed")
      ) {
        return parsed;
      }
    }
  } catch (_) {}
  return ["telemetry-chart", "activity-feed"];
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  onNavigateTab,
  onOpenAlert,
  severityFilters = [],
}) => {
  const {
    telemetryStatus,
    cpuLoad,
    memUsedGb,
    memTotalGb,
    memUsagePercent,
    diskUsedGb,
    diskTotalGb,
    diskUsagePercent,
    rxMbps,
    txMbps,
    hostname,
    osBuild,
    processes,
    networkConnections,
    ringBuffer,
    selectedWindow,
    scrubTimestamp,
    incidents,
    timelineEvents,
    scans,
    emails,
    systemLoadWarning,
    fetchSystemStats,
    fetchData,
  } = useTelemetryStore();

  const [diagnostics, setDiagnostics] = useState<DiagnosticsResult | null>(null);
  const [isRunningDiagnostics, setIsRunningDiagnostics] = useState(false);
  const [governor, setGovernor] = useState<GovernorStatus | null>(null);
  const [fleetStatus, setFleetStatus] = useState<FleetListenerStatus | null>(null);
  const [extensionActive, setExtensionActive] = useState<boolean>(false);
  const [widgetOrder, setWidgetOrder] = useState<OverviewWidgetId[]>(() => loadWidgetOrder());
  const [draggedWidget, setDraggedWidget] = useState<OverviewWidgetId | null>(null);
  const [scoreModalOpen, setScoreModalOpen] = useState(false);

  const triggerSafeRemediation = async (action: string, label: string) => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.remediateSafe ? await cy.remediateSafe({ action }) : { ok: false, error: "Desktop IPC unavailable" };
      if (res?.ok) {
        glassToast.success(label, res.message || "Executed safely");
        runDiagnosticsOnce();
      } else {
        glassToast.error(label, res?.error || "Action failed");
      }
    } catch (err: any) {
      glassToast.error(label, String(err));
    }
  };

  const runDiagnosticsOnce = useCallback(async () => {
    setIsRunningDiagnostics(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.diagnoseSystem) {
        const res = await cy.diagnoseSystem();
        if (res && typeof res.score === "number") {
          setDiagnostics(res);
        }
      } else {
        const res = await fetch("/api/system-diagnostics");
        if (res.ok) {
          const data = await res.json();
          if (typeof data.score === "number") setDiagnostics(data);
        }
      }
    } catch (err) {
      console.error("Diagnostics error:", err);
    } finally {
      setIsRunningDiagnostics(false);
    }
  }, []);

  const loadAuxData = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;

      if (cy?.getStats) {
        const raw = await cy.getStats();
        if (raw?.resourceGovernor) setGovernor(raw.resourceGovernor);
      }

      if (cy?.getExtensionToken) {
        const tok = await cy.getExtensionToken().catch(() => null);
        setExtensionActive(Boolean(tok?.token));
      }

      if (cy?.getFleetStatus) {
        const fs = await cy.getFleetStatus().catch(() => null);
        if (fs) setFleetStatus(fs);
      } else {
        const fleetRes = await fetch("/api/fleet/status").catch(() => null);
        if (fleetRes?.ok) {
          const fs = await fleetRes.json();
          if (fs && typeof fs.running === "boolean") setFleetStatus(fs);
        }
      }

      const govRes = await fetch("/api/governor").catch(() => null);
      if (govRes?.ok) {
        const g = await govRes.json();
        if (g && g.mode) setGovernor(g);
      }
    } catch (err) {
      console.error("Overview aux load error:", err);
    }
  }, []);

  useEffect(() => {
    loadAuxData();
    runDiagnosticsOnce();
  }, [loadAuxData, runDiagnosticsOnce]);

  useEffect(() => {
    const onRunDiag = () => {
      runDiagnosticsOnce();
      fetchSystemStats();
      fetchData();
    };
    window.addEventListener("cs2:run-diagnostics", onRunDiag);
    return () => window.removeEventListener("cs2:run-diagnostics", onRunDiag);
  }, [runDiagnosticsOnce, fetchSystemStats, fetchData]);

  const swapWidgets = (a: OverviewWidgetId, b: OverviewWidgetId) => {
    if (a === b) return;
    const next: OverviewWidgetId[] = [widgetOrder[1], widgetOrder[0]];
    setWidgetOrder(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
    } catch (_) {}
  };

  // Real counts for Hero segmented bar
  const healthyChecks =
    (diagnostics?.defender?.realTime === true ? 1 : 0) +
    (diagnostics?.firewall?.status === "ENABLED" ? 1 : 0) +
    (diagnostics?.secureBoot?.enabled === true ? 1 : 0) +
    scans.filter((s: any) => !s.isMalicious).length +
    emails.filter((e: any) => e.riskLevel === "CLEAN").length;

  const warningChecks =
    (diagnostics?.findings || []).filter(
      (f) => f.severity === "WARNING" || f.severity === "MEDIUM" || f.severity === "INFO"
    ).length +
    (systemLoadWarning ? 1 : 0) +
    emails.filter((e: any) => e.riskLevel === "SUSPICIOUS").length;

  const threatChecks =
    incidents.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").length +
    scans.filter((s: any) => s.isMalicious).length +
    emails.filter((e: any) => e.riskLevel === "HIGH_RISK").length;

  const topConsumer = useMemo(() => {
    if (!Array.isArray(processes) || processes.length === 0) return null;
    const sorted = [...processes].sort((a, b) => Number(b.memoryMb || 0) - Number(a.memoryMb || 0));
    return sorted[0];
  }, [processes]);

  const isSkeleton = telemetryStatus !== "LIVE" && ringBuffer.length === 0;

  return (
    <div className="space-y-4">
      {/* Top Hero Card */}
      <HealthHeroBar
        diagnostics={diagnostics}
        isRunningDiagnostics={isRunningDiagnostics}
        onRunDiagnostics={() => {
          runDiagnosticsOnce();
          glassToast.info("Running Endpoint Diagnostics", "Evaluating Defender, Firewall, Secure Boot & telemetry...");
        }}
        onInspectScore={() => setScoreModalOpen(true)}
        governor={governor}
        hostname={hostname}
        osBuild={osBuild}
        healthyCount={healthyChecks}
        warningCount={warningChecks}
        threatCount={threatChecks}
      />

      {isRunningDiagnostics && (
        <div
          className="rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3 cs-glass-subtle text-xs"
          role="status"
        >
          <div className="flex items-center gap-2.5 font-semibold" style={{ color: "var(--cs-accent)" }}>
            <span className="w-2 h-2 rounded-full animate-ping" style={{ backgroundColor: "var(--cs-accent)" }} />
            <span>Collecting Windows Defender, Firewall Profiles, Secure Boot &amp; Host Metrics...</span>
          </div>
          <span className="font-mono text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
            Live Inspection
          </span>
        </div>
      )}

      {/* 12-Col Drag-Reorderable & Collapsible Widget Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {widgetOrder.map((widgetId) => {
          const isChart = widgetId === "telemetry-chart";
          return (
            <div
              key={widgetId}
              draggable
              onDragStart={() => setDraggedWidget(widgetId)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (draggedWidget) swapWidgets(draggedWidget, widgetId);
                setDraggedWidget(null);
              }}
              className={isChart ? "xl:col-span-8" : "xl:col-span-4"}
            >
              <GlassCard
                collapsible
                title={isChart ? "CPU & Memory Utilization" : "Live Activity & Alerts"}
                subtitle={
                  isChart
                    ? "Real differential host load and physical RAM usage"
                    : "Click any SQLite incident, scan, or email to inspect"
                }
                dragHandleProps={{
                  onClick: () => swapWidgets("telemetry-chart", "activity-feed"),
                  title: "Drag or click to swap widget position",
                }}
                headerActions={
                  <button
                    type="button"
                    onClick={() => swapWidgets("telemetry-chart", "activity-feed")}
                    aria-label="Swap widget column"
                    title="Swap layout"
                    className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    style={{ color: "var(--cs-text-muted)" }}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  </button>
                }
              >
                {isChart ? (
                  <TelemetryAreaChart
                    ringBuffer={ringBuffer}
                    selectedWindow={selectedWindow}
                    scrubTimestamp={scrubTimestamp}
                    currentCpu={cpuLoad}
                    currentRam={memUsagePercent}
                    memUsedGb={memUsedGb}
                    memTotalGb={memTotalGb}
                    telemetryStatus={telemetryStatus}
                  />
                ) : (
                  <ActivityRail
                    incidents={incidents}
                    timelineEvents={timelineEvents}
                    scans={scans}
                    emails={emails}
                    severityFilters={severityFilters}
                    scrubTimestamp={scrubTimestamp}
                    onOpenAlert={onOpenAlert}
                    onNavigateTab={(t) => onNavigateTab(t)}
                  />
                )}
              </GlassCard>
            </div>
          );
        })}
      </div>

      {/* Bottom Row of 4 MetricCards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Disk Storage (C:\)"
          value={diskUsagePercent !== null ? `${diskUsagePercent}%` : null}
          delta={
            diskUsedGb !== null && diskTotalGb !== null
              ? `${diskUsedGb} / ${diskTotalGb} GB allocated`
              : "Reading NTFS volume..."
          }
          deltaTone={diskUsagePercent !== null && diskUsagePercent >= 85 ? "warn" : "neutral"}
          progressPercent={diskUsagePercent}
          skeleton={isSkeleton}
          icon={<HardDrive className="w-4 h-4" />}
          subtitle="Local primary volume"
        />

        <MetricCard
          label="Network Throughput"
          value={rxMbps !== null && txMbps !== null ? `${(rxMbps + txMbps).toFixed(1)}` : null}
          unit="Mbps"
          delta={
            rxMbps !== null && txMbps !== null
              ? `RX ${rxMbps} Mbps • TX ${txMbps} Mbps`
              : "Measuring host interface"
          }
          sparkline={ringBuffer.map((s) => s.rxKbps)}
          skeleton={isSkeleton}
          icon={<Network className="w-4 h-4" />}
          subtitle={`${networkConnections.length} active socket(s)`}
          action={
            <button
              type="button"
              onClick={() => onNavigateTab("threat-graph")}
              className="inline-flex items-center gap-0.5 font-semibold hover:underline cursor-pointer"
              style={{ color: "var(--cs-accent)" }}
            >
              <span>Graph</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          }
        />

        <MetricCard
          label="Active Processes"
          value={processes.length > 0 ? processes.length : null}
          delta={
            topConsumer
              ? `Top: ${topConsumer.name} (${topConsumer.memoryMb} MB)`
              : "Polling host tasklist"
          }
          sparkline={ringBuffer.map((s) => s.processCount)}
          skeleton={isSkeleton}
          icon={<Layers className="w-4 h-4" />}
          subtitle="Host process count"
          action={
            <button
              type="button"
              onClick={() => onNavigateTab("diagnostics")}
              className="inline-flex items-center gap-0.5 font-semibold hover:underline cursor-pointer"
              style={{ color: "var(--cs-accent)" }}
            >
              <span>Inspect</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          }
        />

        <MetricCard
          label="Extension / Fleet Bridge"
          value={extensionActive ? "127.0.0.1" : fleetStatus?.running ? "LAN ON" : "Local"}
          delta={
            fleetStatus
              ? `Fleet Receiver: ${fleetStatus.running ? `Port ${fleetStatus.port}` : "OFF"} • ${fleetStatus.deviceCounts.online} online`
              : "Checking bridge sockets"
          }
          deltaTone={extensionActive || fleetStatus?.running ? "healthy" : "neutral"}
          icon={<Radio className="w-4 h-4" />}
          subtitle={extensionActive ? "Extension bridge authenticated" : "Loopback 18492"}
          action={
            <StatusPill
              tone={extensionActive || fleetStatus?.running ? "healthy" : "neutral"}
              label={extensionActive ? "ONLINE" : "READY"}
            />
          }
        />
      </div>

      {/* Security Score Breakdown Modal */}
      {scoreModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(15, 23, 42, 0.35)", backdropFilter: "blur(6px)" }}
          onClick={() => setScoreModalOpen(false)}
        >
          <div
            className="w-full max-w-xl cs-glass-elevated rounded-3xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5" style={{ color: "var(--cs-accent)" }} />
                <div>
                  <h3 className="text-base font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Security Posture Score Breakdown ({diagnostics?.score ?? "—"}/100)
                  </h3>
                  <p className="text-xs" style={{ color: "var(--cs-text-muted)" }}>
                    Deterministic evaluation from native Windows security controls
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScoreModalOpen(false)}
                aria-label="Close score breakdown"
                className="p-2 rounded-full cs-glass-subtle cursor-pointer"
                style={{ color: "var(--cs-text-muted)" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              {[
                {
                  name: "Windows Defender Real-Time Protection",
                  points: diagnostics?.defender?.realTime ? "+20 pts" : "0 / 20 pts",
                  ok: Boolean(diagnostics?.defender?.realTime),
                  actionLabel: "Open Windows Security",
                  onFix: () => triggerSafeRemediation("OPEN_WINDOWS_SECURITY", "Open Windows Security"),
                },
                {
                  name: "Windows Firewall (Domain, Private, Public)",
                  points: diagnostics?.firewall?.status === "ENABLED" ? "+15 pts" : "0 / 15 pts",
                  ok: diagnostics?.firewall?.status === "ENABLED",
                  actionLabel: "Inspect Firewall",
                  onFix: () => {
                    setScoreModalOpen(false);
                    onNavigateTab("diagnostics");
                  },
                },
                {
                  name: "UEFI Secure Boot Verification",
                  points: diagnostics?.secureBoot?.enabled ? "+15 pts" : "0 / 15 pts",
                  ok: Boolean(diagnostics?.secureBoot?.enabled),
                  actionLabel: "View Firmware Check",
                  onFix: () => {
                    setScoreModalOpen(false);
                    onNavigateTab("diagnostics");
                  },
                },
                {
                  name: "Baseline Host Telemetry & IPC Integrity",
                  points: "+50 pts",
                  ok: true,
                  actionLabel: "Flush DNS Cache",
                  onFix: () => triggerSafeRemediation("FLUSH_DNS_CACHE", "Flush DNS Resolver"),
                },
              ].map((factor) => (
                <div
                  key={factor.name}
                  className="p-3.5 rounded-2xl cs-glass-subtle flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {factor.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--cs-healthy)" }} />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: "var(--cs-warning)" }} />
                    )}
                    <div>
                      <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                        {factor.name}
                      </div>
                      <div className="text-[11px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                        Weight: {factor.points}
                      </div>
                    </div>
                  </div>
                  <GlassButton
                    variant={factor.ok ? "secondary" : "primary"}
                    size="sm"
                    onClick={factor.onFix}
                    icon={<Wrench className="w-3 h-3" />}
                  >
                    {factor.actionLabel}
                  </GlassButton>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2">
              <GlassButton variant="secondary" size="sm" onClick={() => onNavigateTab("diagnostics")}>
                Full Diagnostics Inventory
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                loading={isRunningDiagnostics}
                onClick={runDiagnosticsOnce}
              >
                Re-Evaluate Score
              </GlassButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
