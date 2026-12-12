"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, ArrowRight, Terminal, Laptop, FileSearch, Mail, Compass, Bell, ShieldAlert } from "lucide-react";

export interface CommandPaletteEntry {
  id: string;
  category: "Page" | "Action" | "Device" | "Scan" | "Email" | "Alert" | "Incident";
  label: string;
  detail?: string;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  entries: CommandPaletteEntry[];
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, entries }) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const matches = useMemo(() => {
    const clean = query.trim().toLowerCase();
    if (!clean) return entries.slice(0, 14);
    const terms = clean.split(/\s+/);
    return entries
      .filter((entry) => {
        const hay = `${entry.category} ${entry.label} ${entry.detail || ""}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 16);
  }, [entries, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (matches.length > 0 ? (i + 1) % matches.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => (matches.length > 0 ? (i - 1 + matches.length) % matches.length : 0));
      } else if (e.key === "Enter" && matches[activeIdx]) {
        e.preventDefault();
        matches[activeIdx].onSelect();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, matches, activeIdx, onClose]);

  if (!open) return null;

  const getIcon = (cat: CommandPaletteEntry["category"]) => {
    switch (cat) {
      case "Page":
        return <Compass className="w-3.5 h-3.5" />;
      case "Device":
        return <Laptop className="w-3.5 h-3.5" />;
      case "Scan":
        return <FileSearch className="w-3.5 h-3.5" />;
      case "Email":
        return <Mail className="w-3.5 h-3.5" />;
      case "Alert":
        return <Bell className="w-3.5 h-3.5" />;
      case "Incident":
        return <ShieldAlert className="w-3.5 h-3.5" />;
      default:
        return <Terminal className="w-3.5 h-3.5" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-slate-950/40 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Palette"
    >
      <div className="w-full max-w-xl rounded-[24px] overflow-hidden cs-glass-elevated">
        <div
          className="flex items-center gap-3 px-4 py-3.5 border-b"
          style={{ borderColor: "var(--cs-border-subtle)" }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: "var(--cs-accent)" }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to page, scan, email, device, or run an action..."
            aria-label="Search commands"
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: "var(--cs-text-primary)" }}
          />
          <kbd
            className="px-2 py-0.5 rounded-md text-[10px] font-mono"
            style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-muted)" }}
          >
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {matches.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: "var(--cs-text-muted)" }}>
              No matching pages, scans, emails, devices, or actions.
            </div>
          ) : (
            matches.map((item, idx) => {
              const active = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--cs-accent-bg)" : "transparent",
                    color: active ? "var(--cs-accent)" : "var(--cs-text-primary)",
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: active ? "var(--cs-accent)" : "var(--cs-bg-chip)",
                        color: active ? "#FFFFFF" : "var(--cs-text-secondary)",
                      }}
                    >
                      {getIcon(item.category)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{item.label}</div>
                      {item.detail && (
                        <div className="text-[11px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                          {item.detail}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                      style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-muted)" }}
                    >
                      {item.category}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 opacity-60" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
