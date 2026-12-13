"use client";

import React, { useEffect, useId } from "react";
import { ExternalLink, ShieldAlert, X } from "lucide-react";
import { GlassButton } from "@/components/glass";

export interface PendingDeepLinkInfo {
  id: string;
  action: "join" | "pair";
  targetView: "support" | "devices";
  summary: string;
  redactedDisplay: string;
  tokenSource?: "fragment" | "query";
  hasFragmentSecret?: boolean;
  source?: string;
  receivedAt?: string;
}

export interface DeepLinkConfirmModalProps {
  pending: PendingDeepLinkInfo | null;
  isSubmitting?: boolean;
  onDismiss: () => void | Promise<void>;
  onReview: () => void | Promise<void>;
}

export const DeepLinkConfirmModal: React.FC<DeepLinkConfirmModalProps> = ({
  pending,
  isSubmitting = false,
  onDismiss,
  onReview,
}) => {
  const reactId = useId();
  const open = Boolean(pending);

  useEffect(() => {
    if (!pending) return;
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const lockId = `deep-link-confirm-${reactId}`;
    cy?.setInputLock?.({
      lockId,
      locked: true,
      reason: "deep-link-confirmation-dialog",
    }).catch(() => {});

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      cy?.setInputLock?.({ lockId, locked: false }).catch(() => {});
    };
  }, [pending, isSubmitting, onDismiss, reactId]);

  if (!open || !pending) return null;

  const reviewLabel =
    pending.action === "join" ? "Review in Remote Support" : "Review in My Devices";
  const actionDescription =
    pending.action === "join"
      ? "Review Help Code in Remote Support"
      : "Review Pairing Token in My Devices";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cs-deeplink-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(15, 23, 42, 0.52)", backdropFilter: "blur(6px)" }}
    >
      <div
        className="w-full max-w-md cs-glass-elevated rounded-3xl p-6 space-y-4 border shadow-2xl"
        style={{ borderColor: "var(--cs-border-strong)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 text-amber-600 dark:text-amber-400">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <h3
              id="cs-deeplink-title"
              className="text-base font-bold"
              style={{ color: "var(--cs-text-primary)" }}
            >
              An external link opened CyberShield
            </h3>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onDismiss}
            aria-label="Ignore external link"
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            style={{ color: "var(--cs-text-muted)" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs space-y-1">
          <p className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            Nothing has connected or changed yet. Only continue if you expected this link — never click links sent by unexpected callers.
          </p>
        </div>

        <div
          className="p-3.5 rounded-2xl border cs-glass-subtle space-y-2 text-xs"
          style={{ borderColor: "var(--cs-border-subtle)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: "var(--cs-text-secondary)" }}>Requested Action</span>
            <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              <ExternalLink className="w-3.5 h-3.5 text-[#2F5BFF]" />
              <span>{actionDescription}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: "var(--cs-text-secondary)" }}>Code / Token Preview</span>
            <span className="font-mono font-semibold px-2 py-0.5 rounded-lg bg-slate-500/10" style={{ color: "var(--cs-text-primary)" }}>
              {pending.redactedDisplay}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <GlassButton variant="secondary" size="md" disabled={isSubmitting} onClick={onDismiss}>
            Ignore / Cancel
          </GlassButton>
          <GlassButton variant="primary" size="md" loading={isSubmitting} onClick={onReview}>
            {reviewLabel}
          </GlassButton>
        </div>
      </div>
    </div>
  );
};
