"use client";

import React from "react";

export interface ScoreRingProps {
  score: number | null | undefined;
  size?: number;
  strokeWidth?: number;
  label?: string;
}

export const ScoreRing: React.FC<ScoreRingProps> = ({
  score,
  size = 76,
  strokeWidth = 7,
  label = "SCORE",
}) => {
  const validScore = typeof score === "number" && Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = validScore !== null ? circumference - (validScore / 100) * circumference : circumference;

  const strokeColor =
    validScore === null
      ? "var(--cs-text-muted)"
      : validScore >= 80
      ? "var(--cs-healthy)"
      : validScore >= 60
      ? "var(--cs-medium)"
      : "var(--cs-critical)";

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={validScore !== null ? `Security score ${validScore} out of 100` : "Security score unavailable"}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="var(--cs-border-subtle)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 500ms cubic-bezier(0.22, 1, 0.36, 1), stroke 300ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="text-xl font-bold tabular-nums leading-none"
          style={{ color: "var(--cs-text-primary)" }}
        >
          {validScore !== null ? validScore : "—"}
        </span>
        <span
          className="text-[9px] font-semibold uppercase tracking-[0.08em] mt-0.5"
          style={{ color: "var(--cs-text-muted)" }}
        >
          {label}
        </span>
      </div>
    </div>
  );
};
