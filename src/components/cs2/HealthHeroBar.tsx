"use client";

import React from "react";
import { ShieldCheck, Cpu, CheckCircle2, AlertTriangle, ShieldAlert } from "lucide-react";
import { GlassButton, GlassCard, ScoreRing, StatusPill } from "@/components/glass";
import { DiagnosticsResult, GovernorStatus } from "./types";

interface HealthHeroBarProps {
  diagnostics: DiagnosticsResult | null;
  isRunningDiagnostics: boolean;
  onRunDiagnostics: () => void;
  onInspectScore?: () => void;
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
  onInspectScore,
  governor,
  hostname,
  osBuild,
  healthyCount,
  warningCount,
  threatCount,
}) => {
  const totalSegments = Math.max(1, healthyCount + warningCount + threatCount);
  const healthyPct = Math.round((healthyCount / totalSegments) * 100);
  const warningPct = Math.round((warningCount / totalSegments) * 100);
  const threatPct = Math.max(0, 100 - healthyPct - warningPct);

  const governorMode = governor?.mode || "NORMAL";
  const defenderOk = diagnostics?.defender?.realTime === true;
  const firewallOk = diagnostics?.firewall?.status === "ENABLED";
  const secureBootOk = diagnostics?.secureBoot?.enabled === true;

  return (
    <GlassCard
      variant="elevated"
      padding="md"
      aria-label="System Health Overview"
      className="flex flex-col xl:flex-row xl:items-center justify-between gap-5"
    >
      {/* Left: ScoreRing + Host Identity + Defender / Firewall / Secure Boot pills */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
        <button
          type="button"
          onClick={onInspectScore}
          title="Click to view Security Score breakdown and remediation actions"
          aria-label="View Security Score breakdown"
          className="rounded-2xl p-1 transition-transform hover:scale-105 cursor-pointer shrink-0 focus-visible:outline-none"
        >
          <ScoreRing score={diagnostics?.score ?? null} size={80} strokeWidth={7} label="SCORE" />
        </button>

        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className="text-base font-bold tracking-tight truncate"
              style={{ color: "var(--cs-text-primary)" }}
            >
              {hostname || "Local Workstation"}
            </h2>
            <StatusPill
              tone={governor?.isThrottled || governor?.systemLoadWarning ? "warn" : "accent"}
              label={`Governor: ${governorMode}${governor?.isThrottled ? " (Throttled)" : ""}`}
            />
          </div>

          <p className="text-xs truncate" style={{ color: "var(--cs-text-secondary)" }}>
            <Cpu className="w-3.5 h-3.5 inline mr-1.5 opacity-70" />
            {osBuild || "Inspecting Windows build..."}
            {diagnostics?.timestamp
              ? ` • Checked ${new Date(diagnostics.timestamp).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`
              : ""}
          </p>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <StatusPill
              tone={defenderOk ? "healthy" : diagnostics ? "warn" : "neutral"}
              label={`Defender: ${diagnostics?.defender?.status || "Pending"}`}
            />
            <StatusPill
              tone={firewallOk ? "healthy" : diagnostics ? "warn" : "neutral"}
              label={`Firewall: ${diagnostics?.firewall?.status || "Pending"}`}
            />
            <StatusPill
              tone={secureBootOk ? "healthy" : diagnostics ? "medium" : "neutral"}
              label={`Secure Boot: ${diagnostics?.secureBoot?.status || "Pending"}`}
            />
          </div>
        </div>
      </div>

      {/* Middle: Segmented Healthy / Warnings / Threats Progress Bar */}
      <div className="flex-1 max-w-md space-y-2">
        <div className="flex items-center gap-3 flex-wrap text-xs">
          <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--cs-healthy-text)" }}>
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{healthyCount} Healthy</span>
          </span>
          <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--cs-warning-text)" }}>
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>{warningCount} Warnings</span>
          </span>
          <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--cs-critical-text)" }}>
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{threatCount} Threats</span>
          </span>
        </div>

        <div
          className="w-full h-2.5 rounded-full overflow-hidden flex"
          style={{ backgroundColor: "var(--cs-border-subtle)" }}
          role="img"
          aria-label={`Health breakdown: ${healthyCount} healthy, ${warningCount} warnings, ${threatCount} threats`}
        >
          {healthyPct > 0 && (
            <div
              className="h-full transition-all duration-300"
              style={{ width: `${healthyPct}%`, backgroundColor: "var(--cs-healthy)" }}
            />
          )}
          {warningPct > 0 && (
            <div
              className="h-full transition-all duration-300"
              style={{ width: `${warningPct}%`, backgroundColor: "var(--cs-warning)" }}
            />
          )}
          {threatPct > 0 && (
            <div
              className="h-full transition-all duration-300"
              style={{ width: `${threatPct}%`, backgroundColor: "var(--cs-critical)" }}
            />
          )}
        </div>
      </div>

      {/* Right: Black Pill CTA */}
      <div className="shrink-0">
        <GlassButton
          variant="primary"
          size="md"
          loading={isRunningDiagnostics}
          onClick={onRunDiagnostics}
          icon={<ShieldCheck className="w-3.5 h-3.5" />}
        >
          {isRunningDiagnostics ? "Checking Posture..." : "Run Diagnostics"}
        </GlassButton>
      </div>
    </GlassCard>
  );
};
