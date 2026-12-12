"use client";

import React, { useEffect } from "react";
import { Keyboard, X } from "lucide-react";
import { GlassButton, GlassCard } from "@/components/glass";

export interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ITEMS: Array<{ keys: string; description: string }> = [
  { keys: "Ctrl + K / Cmd + K", description: "Open Global Command Palette (search pages, alerts, scans, devices)" },
  { keys: "Ctrl + / or ?", description: "Open Keyboard Shortcuts Help Dialog" },
  { keys: "Esc", description: "Close open modals, Command Palette, Notification Center, or inspector drawer" },
  { keys: "Arrow Up / Down", description: "Navigate matching results inside Command Palette" },
  { keys: "Enter", description: "Jump to or execute selected Command Palette entry" },
  { keys: "Tab / Shift + Tab", description: "Move keyboard focus cleanly between interactive controls" },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <GlassCard variant="elevated" padding="lg" className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--cs-border-subtle)" }}>
          <div className="flex items-center gap-2">
            <span
              className="w-8 h-8 rounded-xl flex items-center justify-center text-white"
              style={{ backgroundColor: "var(--cs-accent)" }}
            >
              <Keyboard className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold" style={{ color: "var(--cs-text-primary)" }}>
                Keyboard Shortcuts
              </h2>
              <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Quick navigation across CyberShield 2.0
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="p-1.5 rounded-xl cs-glass-subtle hover:brightness-95 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          {SHORTCUT_ITEMS.map((item) => (
            <div
              key={item.keys}
              className="flex items-center justify-between gap-3 p-2.5 rounded-xl cs-glass-subtle text-xs"
            >
              <span style={{ color: "var(--cs-text-secondary)" }}>{item.description}</span>
              <kbd
                className="px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold shrink-0"
                style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-primary)" }}
              >
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>

        <div className="flex justify-end pt-1">
          <GlassButton variant="primary" size="sm" onClick={onClose}>
            Done
          </GlassButton>
        </div>
      </GlassCard>
    </div>
  );
};
