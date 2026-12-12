"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";

export interface PillFilterOption {
  id: string;
  label: string;
  count?: number;
}

export interface PillFilterProps {
  label: string;
  options: PillFilterOption[];
  selected: string[];
  onChange: (nextSelected: string[]) => void;
  multi?: boolean;
  icon?: React.ReactNode;
}

export const PillFilter: React.FC<PillFilterProps> = ({
  label,
  options,
  selected,
  onChange,
  multi = true,
  icon,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggleOption = (id: string) => {
    if (!multi) {
      onChange(selected.includes(id) ? [] : [id]);
      setOpen(false);
      return;
    }
    if (selected.includes(id)) {
      onChange(selected.filter((x) => x !== id));
    } else {
      onChange([...selected, id]);
    }
  };

  const activeCount = selected.length;

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="inline-flex items-center gap-2 h-8 px-3 rounded-full text-xs font-medium transition-all cursor-pointer cs-glass-subtle hover:brightness-95"
        style={{
          color: activeCount > 0 ? "var(--cs-accent)" : "var(--cs-text-primary)",
          borderColor: activeCount > 0 ? "var(--cs-accent)" : "var(--cs-border)",
        }}
      >
        {icon && <span className="shrink-0">{icon}</span>}
        <span>{label}</span>
        {activeCount > 0 && (
          <span
            className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold text-white tabular-nums"
            style={{ backgroundColor: "var(--cs-accent)" }}
          >
            {activeCount}
          </span>
        )}
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable={multi}
          className="absolute left-0 mt-2 w-56 rounded-2xl p-2 z-50 cs-glass-elevated"
        >
          <div
            className="flex items-center justify-between px-2 py-1.5 mb-1 border-b text-[11px] font-semibold uppercase tracking-wider"
            style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-muted)" }}
          >
            <span>{label}</span>
            {activeCount > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="inline-flex items-center gap-0.5 text-[10px] font-medium hover:underline cursor-pointer"
                style={{ color: "var(--cs-accent)" }}
              >
                <X className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>

          <div className="space-y-0.5 max-h-56 overflow-y-auto">
            {options.map((opt) => {
              const isSelected = selected.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => toggleOption(opt.id)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                  style={{
                    color: isSelected ? "var(--cs-accent)" : "var(--cs-text-primary)",
                    backgroundColor: isSelected ? "var(--cs-accent-bg)" : undefined,
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-4 h-4 rounded-md border flex items-center justify-center shrink-0"
                      style={{
                        borderColor: isSelected ? "var(--cs-accent)" : "var(--cs-border-strong)",
                        backgroundColor: isSelected ? "var(--cs-accent)" : "transparent",
                      }}
                    >
                      {isSelected && <Check className="w-2.5 h-2.5 text-white" />}
                    </span>
                    <span className="truncate font-medium">{opt.label}</span>
                  </div>
                  {opt.count !== undefined && (
                    <span className="text-[10px] tabular-nums" style={{ color: "var(--cs-text-muted)" }}>
                      {opt.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
