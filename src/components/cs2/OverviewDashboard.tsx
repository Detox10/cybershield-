"use client";

import React, { useCallback, useEffect, useState } from "react";
import { HardDrive, Network, Layers, Shield, CheckCircle2, AlertTriangle, HelpCircle, ArrowRight } from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import { HealthHeroBar } from "./HealthHeroBar";
import { TelemetryAreaChart } from "./TelemetryAreaChart";
import { ActivityRail } from "./ActivityRail";
import { Cs2Tab, DiagnosticsResult, EmailHistoryItem, GovernorStatus, ScanHistoryItem } from "./types";

interface OverviewDashboardProps {
  onNavigateTab: (tab: Cs2Tab) => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({ onNavigateTab }) => {
  const {
    telemetryStatus,
    cpuLoad,
    cpuCores,
    cpuModel,
    memUsedGb,
    memTotalGb,
    memUsagePercent,
    diskUsedGb,
    diskTotalGb,
    diskUsagePercent,
    rxMbps,
    txMbps,
    osBuild,
    cpuHistory,
    incidents,
    timelineEvents,
    systemLoadWarning,
    fetchSystemStats,
    fetchData,
  } = useTelemetryStore();

  const [ramHistory, setRamHistory] = useState<Array<number | null>>(Array(30).fill(0));
  const [diagnostics, setDiagnostics] = useState<DiagnosticsResult | null>(null);
  const [isRunningDiagnostics, setIsRunningDiagnostics] = useState(false);
  const [governor, setGovernor] = useState<GovernorStatus | null>(null);
  const [scans, setScans] = useState<ScanHistoryItem[]>([]);
  const [emails, setEmails] = useState<EmailHistoryItem[]>([]);
  const [processCount, setProcessCount] = useState<number | null>(null);
  const [hostname, setHostname] = useState<string | null>(null);

  // Track real RAM percentage history alongside telemetryStore cpuHistory
  useEffect(() => {
    if (typeof memUsagePercent === "number") {
      setRamHistory((prev) => [...prev.slice(1), memUsagePercent]);
    }
  }, [memUsagePercent]);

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
        if (raw?.host?.hostname) setHostname(raw.host.hostname);
        if (raw?.resourceGovernor) setGovernor(raw.resourceGovernor);
      }

      if (cy?.getProcesses) {
        const procs = await cy.getProcesses();
        if (Array.isArray(procs)) setProcessCount(procs.length);
      }

      const [govRes, scansRes, emailsRes] = await Promise.all([
        fetch("/api/governor").catch(() => null),
        fetch("/api/db/scans").catch(() => null),
        fetch("/api/email/history").catch(() => null),
      ]);

      if (govRes?.ok) {
        const g = await govRes.json();
        if (g && g.mode) setGovernor(g);
      }
      if (scansRes?.ok) {
        const s = await scansRes.json();
        if (Array.isArray(s)) setScans(s);
      }
      if (emailsRes?.ok) {
        const e = await emailsRes.json();
        if (Array.isArray(e)) setEmails(e);
      }
    } catch (err) {
      console.error("Overview aux load error:", err);
    }
  }, []);

  // Initial load (runs diagnostics once, zero background PowerShell loop)
  useEffect(() => {
    fetchSystemStats();
    fetchData();
    loadAuxData();
    runDiagnosticsOnce();
  }, [fetchSystemStats, fetchData, loadAuxData, runDiagnosticsOnce]);

  // Lightweight adaptive telemetry polling (respects telemetryStore 5s/10s cadence)
  useEffect(() => {
    const intervalMs = systemLoadWarning ? 10000 : 5000;
    const timer = setInterval(() => {
      fetchSystemStats();
      fetchData();
      loadAuxData();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [systemLoadWarning, fetchSystemStats, fetchData, loadAuxData]);

  // Real counts for Hero segmented status bar
  const healthyChecks =
    (diagnostics?.defender?.realTime === true ? 1 : 0) +
    (diagnostics?.firewall?.status === "ENABLED" ? 1 : 0) +
    (diagnostics?.secureBoot?.enabled === true ? 1 : 0) +
    scans.filter((s) => !s.isMalicious).length +
    emails.filter((e) => e.riskLevel === "CLEAN").length;

  const warningChecks =
    (diagnostics?.findings || []).filter(
      (f) => f.severity === "WARNING" || f.severity === "MEDIUM" || f.severity === "INFO"
    ).length +
    (systemLoadWarning ? 1 : 0) +
    emails.filter((e) => e.riskLevel === "SUSPICIOUS").length;

  const threatChecks =
    incidents.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").length +
    scans.filter((s) => s.isMalicious).length +
    emails.filter((e) => e.riskLevel === "HIGH_RISK").length;

  const renderPosturePill = (label: string, state: boolean | null | undefined, statusStr?: string) => {
    const isOk = state === true || statusStr === "ENABLED";
    const isWarn = state === false || statusStr === "DISABLED" || statusStr === "PARTIAL";
    return (
      <div className="flex items-center justify-between text-xs py-1">
        <span style={{ color: "var(--cs-text-secondary)" }}>{label}</span>
        <span
          className={`inline-flex items-center gap-1 font-medium ${
            isOk
              ? "text-emerald-600 dark:text-emerald-400"
              : isWarn
              ? "text-amber-600 dark:text-amber-400"
              : "text-slate-500"
          }`}
        >
          {isOk ? (
            <CheckCircle2 className="w-3.5 h-3.5" />
          ) : isWarn ? (
            <AlertTriangle className="w-3.5 h-3.5" />
          ) : (
            <HelpCircle className="w-3.5 h-3.5" />
          )}
          <span>{statusStr || (isOk ? "ENABLED" : isWarn ? "DISABLED" : "UNAVAILABLE")}</span>
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Hero Health Strip */}
      <HealthHeroBar
        diagnostics={diagnostics}
        isRunningDiagnostics={isRunningDiagnostics}
        onRunDiagnostics={runDiagnosticsOnce}
        governor={governor}
        hostname={hostname}
        osBuild={osBuild}
        healthyCount={healthyChecks}
        warningCount={warningChecks}
        threatCount={threatChecks}
      />

      {/* Main Asymmetric Workspace Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left 8 Columns: Trend Chart + 4 Compact Real Metric Cards */}
        <div className="xl:col-span-8 space-y-5">
          <TelemetryAreaChart
            cpuHistory={cpuHistory}
            ramHistory={ramHistory}
            currentCpu={cpuLoad}
            currentRam={memUsagePercent}
            memUsedGb={memUsedGb}
            memTotalGb={memTotalGb}
            telemetryStatus={telemetryStatus}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Disk Usage */}
            <div className="cs2-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                  Disk Storage (C:\)
                </span>
                <HardDrive className="w-4 h-4 text-[#5B5CE6]" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                  {diskUsagePercent !== null ? `${diskUsagePercent}%` : "—"}
                </span>
                <span className="text-xs tabular-nums" style={{ color: "var(--cs-text-muted)" }}>
                  {diskUsedGb !== null && diskTotalGb !== null
                    ? `${diskUsedGb} / ${diskTotalGb} GB`
                    : "Reading volume..."}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--cs-bg-surface)" }}>
                <div
                  className="h-full bg-[#5B5CE6] rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, diskUsagePercent ?? 0)}%` }}
                />
              </div>
            </div>

            {/* Network RX/TX */}
            <div className="cs2-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                  Network Throughput
                </span>
                <Network className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    Inbound (RX)
                  </div>
                  <div className="text-lg font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                    {rxMbps !== null ? `${rxMbps} Mbps` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    Outbound (TX)
                  </div>
                  <div className="text-lg font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                    {txMbps !== null ? `${txMbps} Mbps` : "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* Active Processes */}
            <div className="cs2-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                  Active Host Processes
                </span>
                <Layers className="w-4 h-4 text-amber-500" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                  {processCount !== null ? processCount : "—"}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab("diagnostics")}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#5B5CE6] hover:underline cursor-pointer"
                >
                  <span>Inspect</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <p className="text-[11px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                {cpuModel ? `${cpuModel} (${cpuCores ?? "?"} logical cores)` : "Waiting for host CPU metadata"}
              </p>
            </div>

            {/* Security Posture */}
            <div className="cs2-card rounded-2xl p-4 space-y-1.5">
              <div className="flex items-center justify-between pb-1">
                <span className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                  Windows Security Posture
                </span>
                <Shield className="w-4 h-4 text-[#5B5CE6]" />
              </div>
              {renderPosturePill("Defender Real-Time", diagnostics?.defender?.realTime, diagnostics?.defender?.status)}
              {renderPosturePill("Windows Firewall", undefined, diagnostics?.firewall?.status)}
              {renderPosturePill("UEFI Secure Boot", diagnostics?.secureBoot?.enabled, diagnostics?.secureBoot?.status)}
            </div>
          </div>
        </div>

        {/* Right 4 Columns: Live Activity & Alerts Rail */}
        <div className="xl:col-span-4">
          <ActivityRail
            incidents={incidents}
            timelineEvents={timelineEvents}
            scans={scans}
            emails={emails}
            onNavigateTab={(t) => onNavigateTab(t)}
          />
        </div>
      </div>
    </div>
  );
};
