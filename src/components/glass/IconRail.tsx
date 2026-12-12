"use client";

import React, { useState } from "react";
import {
  Shield,
  Sun,
  Moon,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";

export interface RailNavItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export interface IconRailProps<T extends string = string> {
  items: Array<RailNavItem<T>>;
  activeId: T;
  onSelect: (id: T) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}

export function IconRail<T extends string = string>({
  items,
  activeId,
  onSelect,
  isDark,
  onToggleTheme,
  expanded: controlledExpanded,
  onExpandedChange,
}: IconRailProps<T>) {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const expanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;

  const setExpanded = (next: boolean) => {
    setInternalExpanded(next);
    onExpandedChange?.(next);
  };

  return (
    <aside
      aria-label="Primary Navigation"
      className={`fixed left-4 top-4 bottom-4 z-40 flex flex-col justify-between rounded-[24px] py-3 px-2 transition-[width] duration-200 select-none backdrop-blur-xl ${
        expanded ? "w-[210px]" : "w-[56px]"
      }`}
      style={{
        backgroundColor: "var(--cs-rail-bg)",
        border: "1px solid var(--cs-rail-border)",
        boxShadow: "var(--cs-shadow-rail)",
      }}
    >
      {/* Top Brand */}
      <div className="space-y-3">
        <div
          className={`flex items-center ${
            expanded ? "justify-between px-1.5" : "justify-center"
          } h-10`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 text-white"
              style={{
                backgroundColor: "var(--cs-accent)",
                boxShadow: "var(--cs-rail-active-glow)",
              }}
            >
              <Shield className="w-4 h-4" />
            </div>
            {expanded && (
              <div className="min-w-0">
                <div className="text-xs font-bold tracking-tight text-white truncate">
                  CyberShield
                </div>
                <div className="text-[10px] font-medium text-slate-400 truncate">
                  Glass OS 2.0
                </div>
              </div>
            )}
          </div>
          {expanded && (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="Collapse navigation rail"
              title="Collapse rail"
              className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Nav Items */}
        <nav className="space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                title={!expanded ? item.label : undefined}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                className={`relative w-full h-10 rounded-2xl flex items-center transition-all duration-150 cursor-pointer ${
                  expanded ? "justify-start gap-3 px-2.5" : "justify-center"
                }`}
                style={{
                  backgroundColor: active ? "var(--cs-rail-active-bg)" : "transparent",
                  color: active ? "#FFFFFF" : "var(--cs-rail-text)",
                  boxShadow: active ? "var(--cs-rail-active-glow)" : undefined,
                }}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {expanded && (
                  <span className="text-xs font-medium truncate">{item.label}</span>
                )}
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`${
                      expanded ? "ml-auto" : "absolute top-1 right-1"
                    } min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center bg-rose-500 text-white tabular-nums`}
                  >
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Controls: Expand + Theme Toggle */}
      <div
        className="pt-2 border-t space-y-1"
        style={{ borderColor: "var(--cs-rail-border)" }}
      >
        {!expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-label="Expand navigation rail"
            title="Expand rail"
            className="w-full h-9 rounded-2xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={isDark ? "Switch to Light Glass theme" : "Switch to Dark Glass theme"}
          title={isDark ? "Switch to Light Glass" : "Switch to Dark Glass"}
          className={`w-full h-10 rounded-2xl flex items-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer ${
            expanded ? "justify-start gap-3 px-2.5" : "justify-center"
          }`}
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <Moon className="w-4 h-4 text-sky-300 shrink-0" />
          )}
          {expanded && (
            <span className="text-xs font-medium truncate">
              {isDark ? "Light Glass" : "Dark Glass"}
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}
