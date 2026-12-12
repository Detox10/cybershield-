"use client";

import React, { useState } from "react";
import { ChevronDown, GripVertical } from "lucide-react";

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "elevated" | "subtle";
  padding?: "none" | "sm" | "md" | "lg";
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  title?: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
  dragHandleProps?: React.HTMLAttributes<HTMLButtonElement>;
}

const PAD_CLASSES = {
  none: "",
  sm: "p-3.5",
  md: "p-5",
  lg: "p-6",
};

export const GlassCard = React.forwardRef<HTMLDivElement, GlassCardProps>(
  (
    {
      variant = "default",
      padding = "md",
      collapsible = false,
      defaultCollapsed = false,
      title,
      subtitle,
      headerActions,
      dragHandleProps,
      className = "",
      children,
      style,
      ...rest
    },
    ref
  ) => {
    const [collapsed, setCollapsed] = useState(defaultCollapsed);

    const surfaceClass =
      variant === "elevated"
        ? "cs-glass-elevated"
        : variant === "subtle"
        ? "cs-glass-subtle"
        : "cs-glass";

    return (
      <section
        ref={ref}
        className={`${surfaceClass} rounded-[var(--cs-radius-lg)] transition-shadow duration-200 ${PAD_CLASSES[padding]} ${className}`}
        style={{
          color: "var(--cs-text-primary)",
          ...style,
        }}
        {...rest}
      >
        {(title || collapsible || dragHandleProps || headerActions) && (
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              {dragHandleProps && (
                <button
                  type="button"
                  aria-label={`Reorder ${title || "widget"}`}
                  title="Drag to reorder widget"
                  {...dragHandleProps}
                  className={`p-1 rounded-lg opacity-60 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 cursor-grab active:cursor-grabbing shrink-0 ${
                    dragHandleProps.className || ""
                  }`}
                  style={{ color: "var(--cs-text-muted)" }}
                >
                  <GripVertical className="w-4 h-4" />
                </button>
              )}
              <div className="min-w-0">
                {title && (
                  <h2
                    className="text-[11px] font-semibold uppercase tracking-[0.08em] truncate"
                    style={{ color: "var(--cs-text-muted)" }}
                  >
                    {title}
                  </h2>
                )}
                {subtitle && (
                  <p
                    className="text-xs truncate mt-0.5"
                    style={{ color: "var(--cs-text-secondary)" }}
                  >
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {headerActions}
              {collapsible && (
                <button
                  type="button"
                  onClick={() => setCollapsed((c) => !c)}
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? `Expand ${title || "section"}` : `Collapse ${title || "section"}`}
                  className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-transform cursor-pointer"
                  style={{ color: "var(--cs-text-muted)" }}
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-200 ${
                      collapsed ? "-rotate-90" : "rotate-0"
                    }`}
                  />
                </button>
              )}
            </div>
          </div>
        )}

        {!collapsed && children}
      </section>
    );
  }
);

GlassCard.displayName = "GlassCard";
