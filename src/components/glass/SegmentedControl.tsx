"use client";

import React, { useId } from "react";
import { motion } from "framer-motion";

export interface SegmentedOption<T extends string = string> {
  id: T;
  label: string;
  badge?: number;
}

export interface SegmentedControlProps<T extends string = string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  ariaLabel?: string;
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  size = "sm",
  ariaLabel = "Segmented selection",
}: SegmentedControlProps<T>) {
  const groupId = useId();

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      onChange(options[(idx + 1) % options.length].id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      onChange(options[(idx - 1 + options.length) % options.length].id);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex items-center p-1 rounded-full cs-glass-subtle gap-0.5"
    >
      {options.map((opt, idx) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative rounded-full font-semibold transition-colors cursor-pointer select-none whitespace-nowrap ${
              size === "sm" ? "px-3 py-1 text-[11px]" : "px-4 py-1.5 text-xs"
            }`}
            style={{
              color: active ? "#FFFFFF" : "var(--cs-text-secondary)",
            }}
          >
            {active && (
              <motion.span
                layoutId={`cs-seg-${groupId}`}
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-full"
                style={{
                  backgroundColor: "var(--cs-accent)",
                  boxShadow: "0 2px 10px -2px var(--cs-accent-glow)",
                }}
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              <span>{opt.label}</span>
              {opt.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                    active ? "bg-white/20 text-white" : "bg-black/5 dark:bg-white/10"
                  }`}
                >
                  {opt.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
