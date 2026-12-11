"use client";

import React from "react";

export type StatusTone = "healthy" | "warn" | "medium" | "critical" | "accent" | "neutral";

export interface StatusPillProps {
  tone: StatusTone;
  label: string;
  pulse?: boolean;
  size?: "sm" | "md";
}

const TONE_MAP: Record<StatusTone, { bg: string; text: string; border: string; dot: string }> = {
  healthy: {
    bg: "var(--cs-healthy-bg)",
    text: "var(--cs-healthy-text)",
    border: "var(--cs-healthy-border)",
    dot: "var(--cs-healthy)",
  },
  warn: {
    bg: "var(--cs-warning-bg)",
    text: "var(--cs-warning-text)",
    border: "var(--cs-warning-border)",
    dot: "var(--cs-warning)",
  },
  medium: {
    bg: "var(--cs-medium-bg)",
    text: "var(--cs-medium-text)",
    border: "var(--cs-medium-border)",
    dot: "var(--cs-medium)",
  },
  critical: {
    bg: "var(--cs-critical-bg)",
    text: "var(--cs-critical-text)",
    border: "var(--cs-critical-border)",
    dot: "var(--cs-critical)",
  },
  accent: {
    bg: "var(--cs-accent-bg)",
    text: "var(--cs-accent)",
    border: "rgba(47, 91, 255, 0.28)",
    dot: "var(--cs-accent)",
  },
  neutral: {
    bg: "var(--cs-bg-chip)",
    text: "var(--cs-text-secondary)",
    border: "var(--cs-border-subtle)",
    dot: "var(--cs-text-muted)",
  },
};

export const StatusPill: React.FC<StatusPillProps> = ({
  tone,
  label,
  pulse = false,
  size = "sm",
}) => {
  const styles = TONE_MAP[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-semibold whitespace-nowrap shrink-0 ${
        size === "sm" ? "px-2.5 py-0.5 text-[10px]" : "px-3 py-1 text-[11px]"
      }`}
      style={{
        backgroundColor: styles.bg,
        color: styles.text,
        border: `1px solid ${styles.border}`,
      }}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${pulse ? "animate-pulse" : ""}`}
        style={{ backgroundColor: styles.dot }}
      />
      <span>{label}</span>
    </span>
  );
};
