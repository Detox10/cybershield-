"use client";

import React, { useEffect, useRef } from "react";
import { X, ShieldAlert, CheckCircle2, EyeOff, Ban, Search } from "lucide-react";
import { StatusPill, StatusTone } from "./StatusPill";
import { GlassButton } from "./GlassButton";

export type PolicyActionStatus = "ACKNOWLEDGED" | "QUARANTINE_QUEUED" | "IGNORED";

export interface AlertDrawerItem {
  id: string;
  kind: "incident" | "timeline" | "scan" | "email" | "node";
  title: string;
  subtitle?: string;
  severity: "HEALTHY" | "MEDIUM" | "WARNING" | "CRITICAL";
  timestamp?: string;
  source?: string;
  evidence?: Record<string, unknown> | string[];
  policyStatus?: PolicyActionStatus | null;
}

export interface AlertDrawerProps {
  item: AlertDrawerItem | null;
  onClose: () => void;
  onPolicyAction?: (item: AlertDrawerItem, status: PolicyActionStatus, actionLabel: string) => void;
  onInspectRoute?: (item: AlertDrawerItem) => void;
}

const SEV_TONE: Record<AlertDrawerItem["severity"], StatusTone> = {
  HEALTHY: "healthy",
  MEDIUM: "medium",
  WARNING: "warn",
  CRITICAL: "critical",
};

export const AlertDrawer: React.FC<AlertDrawerProps> = ({
  item,
  onClose,
  onPolicyAction,
  onInspectRoute,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus trap & Esc to close
  useEffect(() => {
    if (!item) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;

    const getFocusable = () => {
      if (!panel) return [];
      return Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
    };

    const firstFocus = getFocusable()[0];
    firstFocus?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab") {
        const focusables = getFocusable();
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus?.();
    };
  }, [item, onClose]);

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Alert details: ${item.title}`}
    >
      <div
        ref={panelRef}
        className="w-full max-w-[440px] h-full flex flex-col justify-between p-6 overflow-y-auto cs-glass-elevated border-l"
        style={{ borderColor: "var(--cs-border)" }}
      >
        <div className="space-y-5">
          {/* Header */}
          <div
            className="flex items-start justify-between gap-3 pb-4 border-b"
            style={{ borderColor: "var(--cs-border-subtle)" }}
          >
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <StatusPill tone={SEV_TONE[item.severity]} label={item.severity} size="sm" />
                <span
                  className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full"
                  style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-muted)" }}
                >
                  {item.kind}
                </span>
                {item.policyStatus && (
                  <StatusPill tone="accent" label={`Policy Logged: ${item.policyStatus}`} size="sm" />
                )}
              </div>
              <h3 className="text-base font-bold leading-snug" style={{ color: "var(--cs-text-primary)" }}>
                {item.title}
              </h3>
              {item.subtitle && (
                <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                  {item.subtitle}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close alert drawer"
              className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
              style={{ color: "var(--cs-text-muted)" }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Metadata */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-2xl cs-glass-subtle">
              <div className="text-[10px] uppercase font-semibold" style={{ color: "var(--cs-text-muted)" }}>
                Source
              </div>
              <div className="font-medium mt-0.5 truncate" style={{ color: "var(--cs-text-primary)" }}>
                {item.source || "Local Telemetry Engine"}
              </div>
            </div>
            <div className="p-3 rounded-2xl cs-glass-subtle">
              <div className="text-[10px] uppercase font-semibold" style={{ color: "var(--cs-text-muted)" }}>
                Observed At
              </div>
              <div className="font-mono text-[11px] mt-0.5 truncate" style={{ color: "var(--cs-text-primary)" }}>
                {item.timestamp || "Current Session"}
              </div>
            </div>
          </div>

          {/* Evidence */}
          <div className="space-y-2">
            <div
              className="text-[11px] font-semibold uppercase tracking-[0.08em]"
              style={{ color: "var(--cs-text-muted)" }}
            >
              Recorded Evidence
            </div>
            {Array.isArray(item.evidence) ? (
              item.evidence.length > 0 ? (
                <ul className="space-y-1.5">
                  {item.evidence.map((line, i) => (
                    <li
                      key={i}
                      className="p-2.5 rounded-xl text-xs font-mono cs-glass-subtle break-all"
                      style={{ color: "var(--cs-text-primary)" }}
                    >
                      {line}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="p-3 rounded-xl text-xs cs-glass-subtle" style={{ color: "var(--cs-text-muted)" }}>
                  No additional forensic indicators attached.
                </div>
              )
            ) : (
              <pre
                className="p-3.5 rounded-2xl text-[11px] font-mono overflow-x-auto cs-glass-subtle whitespace-pre-wrap break-all"
                style={{ color: "var(--cs-text-primary)" }}
              >
                {JSON.stringify(item.evidence || { id: item.id }, null, 2)}
              </pre>
            )}
          </div>
        </div>

        {/* Auditable Policy Actions */}
        <div
          className="pt-4 mt-6 border-t space-y-3"
          style={{ borderColor: "var(--cs-border-subtle)" }}
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
              Auditable Response
            </span>
            <span
              className="px-2 py-0.5 rounded-full font-medium text-[10px]"
              style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
            >
              Policy Logged
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {onInspectRoute && (
              <GlassButton
                variant="primary"
                size="sm"
                icon={<Search className="w-3.5 h-3.5" />}
                onClick={() => onInspectRoute(item)}
              >
                Inspect
              </GlassButton>
            )}
            {onPolicyAction && (
              <>
                <GlassButton
                  variant="danger"
                  size="sm"
                  icon={<ShieldAlert className="w-3.5 h-3.5" />}
                  onClick={() => onPolicyAction(item, "QUARANTINE_QUEUED", "Quarantine")}
                >
                  Quarantine
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  icon={<Ban className="w-3.5 h-3.5" />}
                  onClick={() => onPolicyAction(item, "ACKNOWLEDGED", "Block Sender")}
                >
                  Block Sender
                </GlassButton>
                <GlassButton
                  variant="ghost"
                  size="sm"
                  icon={<EyeOff className="w-3.5 h-3.5" />}
                  onClick={() => onPolicyAction(item, "IGNORED", "Ignore")}
                >
                  Ignore
                </GlassButton>
              </>
            )}
          </div>

          {item.policyStatus && (
            <div
              className="flex items-center gap-2 p-2.5 rounded-xl text-[11px]"
              style={{ backgroundColor: "var(--cs-healthy-bg)", color: "var(--cs-healthy-text)" }}
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Audit status saved as {item.policyStatus} (Policy Logged).</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
