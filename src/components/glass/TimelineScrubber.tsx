"use client";

import React, { useMemo } from "react";
import { Radio } from "lucide-react";

export type TimeWindowId = "live" | "5m" | "15m" | "1h";

export interface TimelineSeverityMarker {
  id: string;
  timestamp: number;
  severity: "healthy" | "medium" | "warn" | "critical";
  label?: string;
}

export interface TimelineScrubberProps {
  windowId: TimeWindowId;
  scrubTimestamp: number | null;
  onScrubChange: (timestamp: number | null) => void;
  markers?: TimelineSeverityMarker[];
  sampleTimestamps?: number[];
  compact?: boolean;
}

const WINDOW_DURATION_MS: Record<TimeWindowId, number> = {
  live: 5 * 60 * 1000,
  "5m": 5 * 60 * 1000,
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
};

const MARKER_COLOR: Record<TimelineSeverityMarker["severity"], string> = {
  healthy: "var(--cs-healthy)",
  medium: "var(--cs-medium)",
  warn: "var(--cs-warning)",
  critical: "var(--cs-critical)",
};

export const TimelineScrubber: React.FC<TimelineScrubberProps> = ({
  windowId,
  scrubTimestamp,
  onScrubChange,
  markers = [],
  sampleTimestamps = [],
  compact = false,
}) => {
  const { startMs, endMs } = useMemo(() => {
    const latestSample = sampleTimestamps.length > 0 ? sampleTimestamps[sampleTimestamps.length - 1] : Date.now();
    const end = Math.max(latestSample, Date.now());
    const span = WINDOW_DURATION_MS[windowId];
    return { startMs: end - span, endMs: end };
  }, [windowId, sampleTimestamps]);

  const spanMs = Math.max(1000, endMs - startMs);
  const effectiveTs = scrubTimestamp !== null ? Math.min(endMs, Math.max(startMs, scrubTimestamp)) : endMs;
  const pct = Math.max(0, Math.min(100, ((effectiveTs - startMs) / spanMs) * 100));
  const isLive = scrubTimestamp === null;

  const visibleMarkers = useMemo(
    () =>
      markers
        .filter((m) => m.timestamp >= startMs && m.timestamp <= endMs)
        .map((m) => ({
          ...m,
          leftPct: Math.max(2, Math.min(98, ((m.timestamp - startMs) / spanMs) * 100)),
        }))
        .slice(-24),
    [markers, startMs, endMs, spanMs]
  );

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (ratio >= 0.97) {
      onScrubChange(null);
    } else {
      onScrubChange(Math.round(startMs + ratio * spanMs));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = Math.round(spanMs / 20);
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onScrubChange(Math.max(startMs, effectiveTs - step));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = effectiveTs + step;
      onScrubChange(next >= endMs - 2000 ? null : next);
    } else if (e.key === "End") {
      e.preventDefault();
      onScrubChange(null);
    } else if (e.key === "Home") {
      e.preventDefault();
      onScrubChange(startMs);
    }
  };

  const timeLabel = isLive
    ? "Live Stream"
    : new Date(effectiveTs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div
      className={`flex items-center gap-3 rounded-full cs-glass-subtle ${
        compact ? "h-8 px-3" : "h-9 px-3.5"
      }`}
    >
      <button
        type="button"
        onClick={() => onScrubChange(null)}
        title={isLive ? "Following live telemetry" : "Click to jump back to live"}
        className="inline-flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        style={{ color: isLive ? "var(--cs-healthy-text)" : "var(--cs-accent)" }}
      >
        <Radio className={`w-3 h-3 ${isLive ? "animate-pulse" : ""}`} />
        <span>{timeLabel}</span>
      </button>

      {/* Ruler Track */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Timeline scrubber"
        aria-valuemin={startMs}
        aria-valuemax={endMs}
        aria-valuenow={effectiveTs}
        aria-valuetext={timeLabel}
        onClick={handleTrackClick}
        onKeyDown={handleKeyDown}
        className="relative flex-1 min-w-[110px] sm:min-w-[160px] h-5 flex items-center cursor-pointer select-none"
      >
        {/* Ruler tick marks */}
        <div
          className="w-full h-1.5 rounded-full relative overflow-hidden"
          style={{ backgroundColor: "var(--cs-border-subtle)" }}
        >
          <div
            className="h-full rounded-full transition-[width] duration-150"
            style={{
              width: `${pct}%`,
              backgroundColor: "var(--cs-accent)",
              opacity: isLive ? 0.55 : 0.85,
            }}
          />
        </div>

        {/* Ruler ticks overlay */}
        <div className="absolute inset-x-0 top-0.5 flex justify-between pointer-events-none px-0.5 opacity-45">
          {[0, 1, 2, 3, 4, 5, 6].map((t) => (
            <span
              key={t}
              className="w-px h-1"
              style={{ backgroundColor: "var(--cs-text-muted)" }}
            />
          ))}
        </div>

        {/* Severity dots */}
        {visibleMarkers.map((m) => (
          <span
            key={m.id}
            title={m.label || m.severity}
            className="absolute top-0 w-2 h-2 rounded-full -translate-x-1/2 pointer-events-none ring-1 ring-white/80"
            style={{
              left: `${m.leftPct}%`,
              backgroundColor: MARKER_COLOR[m.severity],
            }}
          />
        ))}

        {/* Scrub thumb */}
        <span
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full shadow-md border-2 border-white pointer-events-none transition-[left] duration-150"
          style={{
            left: `${pct}%`,
            backgroundColor: "var(--cs-accent)",
          }}
        />
      </div>
    </div>
  );
};
