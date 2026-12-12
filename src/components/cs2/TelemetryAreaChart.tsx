"use client";

import React, { useMemo } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import type { TelemetrySample } from "@/store/telemetryStore";
import type { TimeWindowId } from "@/components/glass";

interface TelemetryAreaChartProps {
  ringBuffer: TelemetrySample[];
  selectedWindow: TimeWindowId;
  scrubTimestamp: number | null;
  currentCpu: number | null;
  currentRam: number | null;
  memUsedGb: number | null;
  memTotalGb: number | null;
  telemetryStatus: string;
}

const WINDOW_MS: Record<TimeWindowId, number> = {
  live: 5 * 60 * 1000,
  "1m": 60 * 1000,
  "5m": 5 * 60 * 1000,
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
};

const GlassChartTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="cs-glass-elevated rounded-2xl px-3.5 py-2.5 text-xs space-y-1.5 min-w-[155px]">
      <div className="font-mono text-[10px] font-semibold" style={{ color: "var(--cs-text-muted)" }}>
        {label}
      </div>
      {payload.map((entry: any) => (
        <div key={entry.dataKey} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-text-secondary)" }}>
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
            <span>{entry.name}</span>
          </span>
          <span className="font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
            {entry.value !== null && entry.value !== undefined ? `${entry.value}%` : "—"}
          </span>
        </div>
      ))}
    </div>
  );
};

const TelemetryAreaChartInner: React.FC<TelemetryAreaChartProps> = ({
  ringBuffer,
  selectedWindow,
  scrubTimestamp,
  currentCpu,
  currentRam,
  memUsedGb,
  memTotalGb,
  telemetryStatus,
}) => {
  const chartData = useMemo(() => {
    const cutoff = Date.now() - WINDOW_MS[selectedWindow];
    const filtered = ringBuffer.filter((s) => s.timestamp >= cutoff);
    const source = filtered.length > 0 ? filtered : ringBuffer;

    return source.map((s) => ({
      timestamp: s.timestamp,
      timeLabel: new Date(s.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
      cpu: typeof s.cpu === "number" ? Number(s.cpu.toFixed(1)) : 0,
      ram: typeof s.ram === "number" ? Number(s.ram.toFixed(1)) : 0,
    }));
  }, [ringBuffer, selectedWindow]);

  const scrubLabel = useMemo(() => {
    if (scrubTimestamp === null || chartData.length === 0) return null;
    let closest = chartData[0];
    let bestDiff = Math.abs(chartData[0].timestamp - scrubTimestamp);
    for (const pt of chartData) {
      const diff = Math.abs(pt.timestamp - scrubTimestamp);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = pt;
      }
    }
    return closest.timeLabel;
  }, [scrubTimestamp, chartData]);

  const isWaiting = telemetryStatus !== "LIVE" && chartData.length === 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
          60-sample rolling ring buffer ({chartData.length} active samples in {selectedWindow} window)
        </p>

        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: "#2F5BFF" }} />
            <span style={{ color: "var(--cs-text-secondary)" }}>CPU</span>
            <span className="font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
              {currentCpu !== null ? `${currentCpu}%` : "—"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: "#10B981" }} />
            <span style={{ color: "var(--cs-text-secondary)" }}>RAM</span>
            <span className="font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
              {currentRam !== null ? `${currentRam}%` : "—"}
              {memUsedGb !== null && memTotalGb !== null ? ` (${memUsedGb}/${memTotalGb} GB)` : ""}
            </span>
          </div>
        </div>
      </div>

      <div className="h-[240px] w-full">
        {isWaiting ? (
          <div
            className="h-full w-full rounded-2xl flex items-center justify-center text-xs cs-glass-subtle"
            style={{ color: "var(--cs-text-muted)" }}
          >
            Waiting for local telemetry collector...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id="csGlassCpuGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2F5BFF" stopOpacity={0.32} />
                  <stop offset="95%" stopColor="#2F5BFF" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="csGlassRamGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.24} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="var(--cs-border-subtle)" vertical={false} />
              <XAxis
                dataKey="timeLabel"
                tick={{ fontSize: 10, fill: "var(--cs-text-muted)" }}
                axisLine={false}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                domain={[0, 100]}
                tick={{ fontSize: 10, fill: "var(--cs-text-muted)" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${v}%`}
              />
              <Tooltip content={<GlassChartTooltip />} />
              {scrubLabel && (
                <ReferenceLine
                  x={scrubLabel}
                  stroke="#2F5BFF"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                />
              )}
              <Area
                type="monotone"
                dataKey="ram"
                name="Memory"
                stroke="#10B981"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#csGlassRamGrad)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="cpu"
                name="CPU Load"
                stroke="#2F5BFF"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#csGlassCpuGrad)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
};

export const TelemetryAreaChart = React.memo(TelemetryAreaChartInner);
