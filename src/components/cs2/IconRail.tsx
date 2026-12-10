"use client";

import React, { useState } from "react";
import {
  LayoutDashboard,
  Laptop,
  Headset,
  Cpu,
  Network,
  FileSearch,
  Mail,
  Activity,
  Settings,
  Shield,
  Sun,
  Moon,
  PanelLeftOpen,
  PanelLeftClose,
} from "lucide-react";
import { Cs2Tab } from "./types";

interface IconRailProps {
  activeTab: Cs2Tab;
  onSelectTab: (tab: Cs2Tab) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

const NAV_ITEMS: Array<{
  id: Cs2Tab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "devices", label: "My Devices", icon: Laptop },
  { id: "support", label: "Remote Support", icon: Headset },
  { id: "compute", label: "Compute Pool", icon: Cpu },
  { id: "system-map", label: "System Map", icon: Network },
  { id: "scanner", label: "File Scanner", icon: FileSearch },
  { id: "email", label: "Email Security", icon: Mail },
  { id: "diagnostics", label: "Diagnostics", icon: Activity },
  { id: "settings", label: "Settings", icon: Settings },
];

export const IconRail: React.FC<IconRailProps> = ({
  activeTab,
  onSelectTab,
  isDark,
  onToggleTheme,
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <aside
      aria-label="Primary Navigation"
      className={`h-screen shrink-0 flex flex-col justify-between border-r transition-[width] duration-200 select-none ${
        expanded ? "w-[216px]" : "w-[68px]"
      }`}
      style={{
        backgroundColor: "var(--cs-bg-sidebar)",
        borderColor: "var(--cs-border)",
      }}
    >
      {/* Top Brand + Collapse Control */}
      <div className="p-3 space-y-4">
        <div
          className={`flex items-center ${
            expanded ? "justify-between px-1.5" : "justify-center"
          } h-10`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#5B5CE6] text-white flex items-center justify-center shrink-0 shadow-sm">
              <Shield className="w-4.5 h-4.5" />
            </div>
            {expanded && (
              <div className="min-w-0">
                <div
                  className="text-sm font-semibold tracking-tight truncate"
                  style={{ color: "var(--cs-text-primary)" }}
                >
                  CyberShield
                </div>
                <div
                  className="text-[10px] font-medium uppercase tracking-wider"
                  style={{ color: "var(--cs-text-muted)" }}
                >
                  v2.0 Local Core
                </div>
              </div>
            )}
          </div>
          {expanded && (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="p-1.5 rounded-lg transition-colors hover:bg-black/5 dark:hover:bg-white/5 focus:outline-none focus:ring-2 focus:ring-[#5B5CE6]"
              style={{ color: "var(--cs-text-muted)" }}
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={!expanded ? item.label : undefined}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                className={`group relative w-full flex items-center ${
                  expanded ? "justify-start gap-3 px-3" : "justify-center px-0"
                } h-10 rounded-xl text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-[#5B5CE6] cursor-pointer ${
                  isActive
                    ? "bg-[#5B5CE6]/10 text-[#5B5CE6]"
                    : "hover:bg-slate-500/10"
                }`}
                style={{
                  color: isActive ? "#5B5CE6" : "var(--cs-text-secondary)",
                }}
              >
                {isActive && (
                  <span
                    className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#5B5CE6]"
                    aria-hidden="true"
                  />
                )}
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {expanded && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Controls: Expand + Light/Dark Toggle */}
      <div
        className="p-3 border-t space-y-1.5"
        style={{ borderColor: "var(--cs-border)" }}
      >
        {!expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            className="w-full h-10 rounded-xl flex items-center justify-center transition-colors hover:bg-slate-500/10 focus:outline-none focus:ring-2 focus:ring-[#5B5CE6] cursor-pointer"
            style={{ color: "var(--cs-text-secondary)" }}
          >
            <PanelLeftOpen className="w-[18px] h-[18px]" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          title={isDark ? "Switch to Light mode" : "Switch to Dark mode"}
          aria-label={isDark ? "Switch to Light mode" : "Switch to Dark mode"}
          className={`w-full h-10 rounded-xl flex items-center ${
            expanded ? "justify-start gap-3 px-3" : "justify-center"
          } text-xs font-medium transition-colors hover:bg-slate-500/10 focus:outline-none focus:ring-2 focus:ring-[#5B5CE6] cursor-pointer`}
          style={{ color: "var(--cs-text-secondary)" }}
        >
          {isDark ? (
            <Sun className="w-[18px] h-[18px] text-amber-500 shrink-0" />
          ) : (
            <Moon className="w-[18px] h-[18px] text-[#5B5CE6] shrink-0" />
          )}
          {expanded && (
            <span className="truncate">{isDark ? "Light Theme" : "Dark Theme"}</span>
          )}
        </button>
      </div>
    </aside>
  );
};
