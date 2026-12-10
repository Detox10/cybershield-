"use client";

import React from "react";
import { ShieldCheck, RefreshCw, Cpu, AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { DiagnosticsResult, GovernorStatus } from "./types";

interface HealthHeroBarProps {
  diagnostics: DiagnosticsResult | null;
  isRunningDiagnostics: boolean;
  onRunDiagnostics: () => void;
  governor: GovernorStatus | null;
  hostname: string | null;
  osBuild: string | null;
  healthyCount: number;
  warningCount: number;
  threatCount: number;
}

export const HealthHeroBar: React.FC<HealthHeroBarProps> = ({
  diagnostics,
  isRunningDiagnostics,
  onRunDiagnostics,
  governor,
  hostname,
  osBuild,
  healthyCount,
  warningCount,
  threatCount,
}) => {
  const score = diagnostics?.score;
  const totalSegments = Math.max(1, healthyCount + warningCount + threatCount);
  const healthyPct = Math.round((healthyCount / totalSegments) * 100);
  const warningPct = Math.round((warningCount / totalSegments) * 100);
  const threatPct = Math.max(0, 100 - healthyPct - warningPct);

  const scoreTone =
    score === undefined || score === null
      ? "text-slate-500"
      : score >= 80
      ? "text-emerald-600 dark:text-emerald-400"
      : score >= 60
      ? "text-amber-600 dark:text-amber-400"
      : "text-rose-600 dark:text-rose-400";

  const governorMode = governor?.mode || "NORMAL";
  const governorBadge =
    governor?.isThrottled || governor?.systemLoadWarning
      ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30"
      : "bg-[#5B5CE6]/10 text-[#5B5CE6] border-[#5B5CE6]/25";

  return (
    <section
      aria-label="System Health Overview"
      className="cs2-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
    >
      {/* Left: Security Score + Host Identity */}
      <div className="flex items-start sm:items-center gap-4 min-w-0">
        <div className="w-14 h-14 rounded-2xl bg-[#5B5CE6]/10 border border-[#5B5CE6]/20 flex flex-col items-center justify-center shrink-0">
          <span className={`text-xl font-bold leading-none tabular-nums ${scoreTone}`}>
            {score !== undefined && score !== null ? score : "—"}
          </span>
          <span
            className="text-[10px] font-medium uppercase mt-1"
            style={{ color: "var(--cs-text-muted)" }}
          >
            Score
          </span>
        </div>

        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              className="text-base font-semibold tracking-tight truncate"
              style={{ color: "var(--cs-text-primary)" }}
            >
              {hostname || "Local Workstation"}
            </h1>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${governorBadge}`}
            >
              <Cpu className="w-3 h-3" />
              <span>Governor: {governorMode}</span>
              {governor?.isThrottled ? " (Throttled)" : ""}
            </span>
          </div>
          <p className="text-xs truncate" style={{ color: "var(--cs-text-secondary)" }}>
            {osBuild || "Inspecting host operating system..."}
            {diagnostics?.timestamp
              ? ` • Diagnostics checked ${new Date(diagnostics.timestamp).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`
              : ""}
          </p>
        </div>
      </div>

      {/* Middle: Real Segmented Status Bar */}
      <div className="flex-1 max-w-md space-y-2">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{healthyCount} Healthy</span>
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{warningCount} Warnings</span>
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{threatCount} Threats</span>
            </span>
          </div>
        </div>

        <div
          className="w-full h-2 rounded-full overflow-hidden flex"
          style={{ backgroundColor: "var(--cs-bg-surface)" }}
          role="img"
          aria-label={`Status distribution: ${healthyCount} healthy, ${warningCount} warnings, ${threatCount} threats`}
        >
          {healthyPct > 0 && (
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${healthyPct}%` }}
            />
          )}
          {warningPct > 0 && (
            <div
              className="h-full bg-amber-500 transition-all duration-300"
              style={{ width: `${warningPct}%` }}
            />
          )}
          {threatPct > 0 && (
            <div
              className="h-full bg-rose-500 transition-all duration-300"
              style={{ width: `${threatPct}%` }}
            />
          )}
        </div>
      </div>

      {/* Right: Quick Action */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onRunDiagnostics}
          disabled={isRunningDiagnostics}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#5B5CE6] hover:bg-[#4F50D6] disabled:opacity-60 text-white text-xs font-medium shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-[#5B5CE6] focus:ring-offset-2 cursor-pointer"
        >
          {isRunningDiagnostics ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5" />
          )}
          <span>{isRunningDiagnostics ? "Checking Posture..." : "Run Diagnostics"}</span>
        </button>
      </div>
    </section>
  );
};
