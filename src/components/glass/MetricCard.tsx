"use client";

import React, { useEffect, useRef, useState } from "react";
import { GlassCard } from "./GlassCard";

export interface MetricCardProps {
  label: string;
  value: string | number | null;
  unit?: string;
  delta?: string;
  deltaTone?: "healthy" | "warn" | "critical" | "neutral";
  subtitle?: string;
  sparkline?: Array<number | null>;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  skeleton?: boolean;
  progressPercent?: number | null;
}

function buildSparkPath(values: number[], w: number, h: number): string {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const stepX = w / (values.length - 1);
  return values
    .map((v, i) => {
      const x = i * stepX;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function useCountUpValue(value: string | number | null): string | number | null {
  const [display, setDisplay] = useState<string | number | null>(value);
  const prevNumRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      setDisplay(value);
      prevNumRef.current = null;
      return;
    }

    const reducedMotion =
      typeof document !== "undefined" &&
      (document.documentElement.dataset.reducedMotion === "true" ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    if (reducedMotion || prevNumRef.current === null) {
      prevNumRef.current = value;
      setDisplay(value);
      return;
    }

    const startVal = prevNumRef.current;
    const endVal = value;
    prevNumRef.current = value;
    if (startVal === endVal) {
      setDisplay(endVal);
      return;
    }

    const isInt = Number.isInteger(endVal);
    const duration = 200;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = startVal + (endVal - startVal) * eased;
      setDisplay(isInt ? Math.round(cur) : Number(cur.toFixed(1)));
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(endVal);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return display;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  unit,
  delta,
  deltaTone = "neutral",
  subtitle,
  sparkline,
  icon,
  action,
  skeleton = false,
  progressPercent,
}) => {
  const animatedVal = useCountUpValue(value);
  const cleanSpark = (sparkline || []).filter((n): n is number => typeof n === "number");
  const sparkPath = buildSparkPath(cleanSpark, 84, 28);

  const deltaColor =
    deltaTone === "healthy"
      ? "var(--cs-healthy-text)"
      : deltaTone === "warn"
      ? "var(--cs-warning-text)"
      : deltaTone === "critical"
      ? "var(--cs-critical-text)"
      : "var(--cs-text-muted)";

  return (
    <GlassCard padding="md" className="min-h-[132px] flex flex-col justify-between">
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[11px] font-semibold uppercase tracking-[0.08em] truncate"
          style={{ color: "var(--cs-text-muted)" }}
        >
          {label}
        </span>
        {icon && (
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
          >
            {icon}
          </span>
        )}
      </div>

      {skeleton ? (
        <div className="space-y-2 py-2 animate-pulse">
          <div className="h-7 w-24 rounded-lg bg-slate-400/20" />
          <div className="h-3 w-36 rounded-md bg-slate-400/15" />
        </div>
      ) : (
        <div className="flex items-end justify-between gap-3 my-1">
          <div className="min-w-0">
            <div className="flex items-baseline gap-1">
              <span
                className="text-2xl font-bold tracking-tight tabular-nums leading-none"
                style={{ color: "var(--cs-text-primary)" }}
              >
                {animatedVal !== null && animatedVal !== undefined ? animatedVal : "—"}
              </span>
              {unit && (
                <span className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                  {unit}
                </span>
              )}
            </div>
            {delta && (
              <div className="text-[11px] font-medium mt-1 truncate" style={{ color: deltaColor }}>
                {delta}
              </div>
            )}
          </div>

          {sparkPath && (
            <svg width={84} height={28} viewBox="0 0 84 28" className="shrink-0 overflow-visible" aria-hidden="true">
              <path
                d={sparkPath}
                fill="none"
                stroke="var(--cs-accent)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        {typeof progressPercent === "number" && (
          <div
            className="w-full h-1.5 rounded-full overflow-hidden"
            style={{ backgroundColor: "var(--cs-border-subtle)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(0, Math.min(100, progressPercent))}%`,
                backgroundColor:
                  progressPercent >= 90
                    ? "var(--cs-critical)"
                    : progressPercent >= 75
                    ? "var(--cs-warning)"
                    : "var(--cs-accent)",
              }}
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate" style={{ color: "var(--cs-text-muted)" }}>
            {subtitle || ""}
          </span>
          {action}
        </div>
      </div>
    </GlassCard>
  );
};
