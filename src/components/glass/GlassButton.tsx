"use client";

import React from "react";
import { Loader2 } from "lucide-react";

export interface GlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "accent" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: React.ReactNode;
}

const SIZE_CLASSES = {
  sm: "h-8 px-3 text-[11px] gap-1.5",
  md: "h-9 px-4 text-xs gap-2",
  lg: "h-10 px-5 text-sm gap-2",
};

export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(
  (
    {
      variant = "secondary",
      size = "md",
      loading = false,
      icon,
      disabled,
      className = "",
      style,
      children,
      type = "button",
      ...rest
    },
    ref
  ) => {
    const isDisabled = Boolean(disabled || loading);

    const variantStyle: React.CSSProperties =
      variant === "primary"
        ? {
            backgroundColor: "var(--cs-btn-primary-bg)",
            color: "var(--cs-btn-primary-text)",
            border: "1px solid rgba(255,255,255,0.12)",
            boxShadow: "var(--cs-shadow-card)",
          }
        : variant === "accent"
        ? {
            backgroundColor: "var(--cs-accent)",
            color: "#FFFFFF",
            border: "1px solid rgba(255,255,255,0.22)",
            boxShadow: "0 6px 18px -4px var(--cs-accent-glow)",
          }
        : variant === "danger"
        ? {
            backgroundColor: "var(--cs-critical-bg)",
            color: "var(--cs-critical-text)",
            border: "1px solid var(--cs-critical-border)",
          }
        : variant === "ghost"
        ? {
            backgroundColor: "transparent",
            color: "var(--cs-text-secondary)",
            border: "1px solid transparent",
          }
        : {
            backgroundColor: "var(--cs-btn-secondary-bg)",
            color: "var(--cs-btn-secondary-text)",
            border: "1px solid var(--cs-border)",
            backdropFilter: "blur(var(--cs-blur-md))",
            WebkitBackdropFilter: "blur(var(--cs-blur-md))",
            boxShadow: "var(--cs-inner-highlight)",
          };

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        className={`inline-flex items-center justify-center rounded-full font-semibold tracking-tight transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] hover:brightness-[0.97] dark:hover:brightness-110 shrink-0 ${SIZE_CLASSES[size]} ${className}`}
        style={{ ...variantStyle, ...style }}
        {...rest}
      >
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : icon ? <span className="shrink-0">{icon}</span> : null}
        {children && <span>{children}</span>}
      </button>
    );
  }
);

GlassButton.displayName = "GlassButton";
