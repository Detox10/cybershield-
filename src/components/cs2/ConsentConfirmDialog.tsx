"use client";

import React, { useEffect, useId } from "react";
import { AlertTriangle, ShieldAlert, X } from "lucide-react";
import { GlassButton } from "@/components/glass";

export interface ConsentConfirmDialogProps {
  open: boolean;
  title: string;
  targetLabel: string;
  effectDescription: string;
  requiresUac?: boolean;
  danger?: boolean;
  confirmLabel?: string;
  isSubmitting?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConsentConfirmDialog: React.FC<ConsentConfirmDialogProps> = ({
  open,
  title,
  targetLabel,
  effectDescription,
  requiresUac = false,
  danger = true,
  confirmLabel = "Confirm & Execute",
  isSubmitting = false,
  onConfirm,
  onCancel,
}) => {
  const reactId = useId();

  useEffect(() => {
    if (!open) return;
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const lockId = `consent-${reactId}`;
    cy?.setInputLock?.({ lockId, locked: true, reason: title || "consent-dialog" }).catch(() => {});

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      cy?.setInputLock?.({ lockId, locked: false }).catch(() => {});
    };
  }, [open, isSubmitting, onCancel, reactId, title]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cs-consent-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(15, 23, 42, 0.5)", backdropFilter: "blur(6px)" }}
    >
      <div className="w-full max-w-md cs-glass-elevated rounded-3xl p-6 space-y-4 border" style={{ borderColor: "var(--cs-border-strong)" }}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5" style={{ color: danger ? "var(--cs-critical-text)" : "var(--cs-accent)" }}>
            {danger ? <ShieldAlert className="w-5 h-5 shrink-0" /> : <AlertTriangle className="w-5 h-5 shrink-0" />}
            <h3 id="cs-consent-title" className="text-base font-bold" style={{ color: "var(--cs-text-primary)" }}>
              {title}
            </h3>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="p-1 rounded-full hover:bg-black/10 cursor-pointer"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-2xl cs-glass-subtle space-y-1 text-xs">
          <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
            Exact Target
          </div>
          <div className="font-mono font-bold break-all" style={{ color: "var(--cs-text-primary)" }}>
            {targetLabel}
          </div>
        </div>

        <p className="text-xs leading-relaxed" style={{ color: "var(--cs-text-secondary)" }}>
          {effectDescription}
        </p>

        {requiresUac && (
          <div
            className="p-3 rounded-2xl border text-[11px]"
            style={{
              backgroundColor: "var(--cs-warn-bg)",
              borderColor: "var(--cs-warning)",
              color: "var(--cs-warn-text)",
            }}
          >
            <strong>Windows UAC Prompt Required:</strong> CyberShield runs unprivileged and will prompt Windows User Account Control solely to execute the validated <code className="font-mono">netsh advfirewall</code> command. Cancelling UAC aborts safely with status <code className="font-mono">FAILED</code>.
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <GlassButton variant="secondary" size="sm" disabled={isSubmitting} onClick={onCancel}>
            Cancel
          </GlassButton>
          <GlassButton
            variant={danger ? "danger" : "primary"}
            size="sm"
            loading={isSubmitting}
            onClick={onConfirm}
          >
            {confirmLabel}
          </GlassButton>
        </div>
      </div>
    </div>
  );
};
