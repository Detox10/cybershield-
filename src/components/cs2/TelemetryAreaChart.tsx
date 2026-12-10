"use client";

import React from "react";
import { Activity } from "lucide-react";

interface TelemetryAreaChartProps {
  cpuHistory: Array<number | null>;
  ramHistory: Array<number | null>;
  currentCpu: number | null;
  currentRam: number | null;
  memUsedGb: number | null;
  memTotalGb: number | null;
  telemetryStatus: string;
}

function buildSvgPath(values: number[], width: number, height: number): string {
  if (values.length === 0) return "";
  const stepX = values.length > 1 ? width / (values.length - 1) : width;
  return values
    .map((val, idx) => {
      const clamped = Math.max(0, Math.min(100, val));
      const x = idx * stepX;
      const y = height - (clamped / 100) * height;
      return `${idx === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

function buildAreaPath(linePath: string, width: number, height: number): string {
  if (!linePath) return "";
  return `${linePath} L ${width} ${height} L 0 ${height} Z`;
}

export const TelemetryAreaChart: React.FC<TelemetryAreaChartProps> = ({
  cpuHistory,
  ramHistory,
  currentCpu,
  currentRam,
  memUsedGb,
  memTotalGb,
  telemetryStatus,
}) => {
  const width = 600;
  const height = 180;

  const cpuValues = cpuHistory.map((v) => (typeof v === "number" ? v : 0));
  const ramValues = ramHistory.map((v) => (typeof v === "number" ? v : 0));

  const cpuLine = buildSvgPath(cpuValues, width, height);
  const cpuArea = buildAreaPath(cpuLine, width, height);
  const ramLine = buildSvgPath(ramValues, width, height);
  const ramArea = buildAreaPath(ramLine, width, height);

  const isWaiting = telemetryStatus !== "LIVE";

  return (
    <div className="cs2-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#5B5CE6]" />
            <h2
              className="text-sm font-semibold tracking-tight"
              style={{ color: "var(--cs-text-primary)" }}
            >
              CPU &amp; Memory Utilization
            </h2>
          </div>
          <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
            Rolling 30-sample differential host load and physical RAM allocation.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#5B5CE6]" />
            <span style={{ color: "var(--cs-text-secondary)" }}>CPU</span>
            <span
              className="font-semibold tabular-nums"
              style={{ color: "var(--cs-text-primary)" }}
            >
              {currentCpu !== null ? `${currentCpu}%` : "—"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            <span style={{ color: "var(--cs-text-secondary)" }}>RAM</span>
            <span
              className="font-semibold tabular-nums"
              style={{ color: "var(--cs-text-primary)" }}
            >
              {currentRam !== null ? `${currentRam}%` : "—"}
              {memUsedGb !== null && memTotalGb !== null
                ? ` (${memUsedGb}/${memTotalGb} GB)`
                : ""}
            </span>
          </div>
        </div>
      </div>

      {isWaiting ? (
        <div
          className="h-[190px] rounded-xl flex items-center justify-center text-xs"
          style={{
            backgroundColor: "var(--cs-bg-surface)",
            color: "var(--cs-text-muted)",
          }}
        >
          Waiting for local telemetry collector...
        </div>
      ) : (
        <div className="relative h-[190px] w-full">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="w-full h-full overflow-visible"
            role="img"
            aria-label="Live CPU and RAM utilization trend chart"
          >
            <defs>
              <linearGradient id="cs2CpuGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#5B5CE6" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#5B5CE6" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id="cs2RamGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {[25, 50, 75, 100].map((pct) => {
              const y = height - (pct / 100) * height;
              return (
                <g key={pct}>
                  <line
                    x1={0}
                    y1={y}
                    x2={width}
                    y2={y}
                    stroke="var(--cs-border)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                </g>
              );
            })}

            {ramArea && <path d={ramArea} fill="url(#cs2RamGrad)" />}
            {ramLine && (
              <path
                d={ramLine}
                fill="none"
                stroke="#10B981"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {cpuArea && <path d={cpuArea} fill="url(#cs2CpuGrad)" />}
            {cpuLine && (
              <path
                d={cpuLine}
                fill="none"
                stroke="#5B5CE6"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>
        </div>
      )}
    </div>
  );
};
