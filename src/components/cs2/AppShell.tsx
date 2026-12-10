"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { IconRail } from "./IconRail";
import { OverviewDashboard } from "./OverviewDashboard";
import { DevicesView } from "./DevicesView";
import { RemoteSupportView } from "./RemoteSupportView";
import { ComputePoolView } from "./ComputePoolView";
import { SystemIntelligenceMap } from "./SystemIntelligenceMap";
import { Cs2Tab } from "./types";
import { ScanFlow } from "@/components/flows/ScanFlow";
import EmailSecurityFlow from "@/components/flows/EmailSecurityFlow";
import { DeviceDiagnosticsFlow } from "@/components/flows/DeviceDiagnosticsFlow";
import { SettingsFlow } from "@/components/flows/SettingsFlow";
import { ThemeManager } from "@/tokens/themeManager";
import { useTelemetryStore } from "@/store/telemetryStore";

const TAB_TITLES: Record<Cs2Tab, { title: string; subtitle: string }> = {
  overview: {
    title: "Overview",
    subtitle: "Real-time host telemetry, Windows posture, and local SQLite activity",
  },
  devices: {
    title: "My Devices",
    subtitle: "Local workstation telemetry, opt-in LAN receiver, and enrolled devices",
  },
  support: {
    title: "Remote Support",
    subtitle: "Consent-based attended view-only screen sharing over local IPC or LAN",
  },
  compute: {
    title: "Compute Pool",
    subtitle: "Opt-in bounded CPU worker threads for deterministic batch verification",
  },
  "system-map": {
    title: "System Map",
    subtitle: "Active local engine subsystems and bridge connectivity",
  },
  scanner: {
    title: "File Scanner",
    subtitle: "Cryptographic local SHA-256 hashing via native Electron IPC",
  },
  email: {
    title: "Email Security",
    subtitle: "RFC 5322 EML analysis, OAuth mailbox sync, and webmail heuristics",
  },
  diagnostics: {
    title: "Diagnostics",
    subtitle: "Windows hardware metrics, running processes, and TCP connections",
  },
  settings: {
    title: "Settings",
    subtitle: "Resource Governor thresholds, theme mode, and local preferences",
  },
};

export const AppShell: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Cs2Tab>("overview");
  const [isDark, setIsDark] = useState(false);
  const telemetryStatus = useTelemetryStore((s) => s.telemetryStatus);

  useEffect(() => {
    const syncThemeState = () => {
      const cfg = ThemeManager.getTheme();
      ThemeManager.applyTheme(cfg);
      const darkActive =
        cfg.mode === "dark" ||
        (cfg.mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      setIsDark(darkActive);
    };

    syncThemeState();
    window.addEventListener("cybershield_theme_changed", syncThemeState);
    return () => {
      window.removeEventListener("cybershield_theme_changed", syncThemeState);
    };
  }, []);

  const handleToggleTheme = () => {
    const current = ThemeManager.getTheme();
    const nextMode = isDark ? "light" : "dark";
    ThemeManager.applyTheme({ ...current, mode: nextMode });
    setIsDark(nextMode === "dark");
    window.dispatchEvent(new Event("cybershield_theme_changed"));
  };

  const meta = TAB_TITLES[activeTab];

  return (
    <div
      className="h-screen w-screen flex overflow-hidden font-sans"
      style={{
        backgroundColor: "var(--cs-bg-base)",
        color: "var(--cs-text-primary)",
      }}
    >
      <IconRail
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Clean Minimal Operational Header */}
        <header
          className="h-14 shrink-0 px-6 border-b flex items-center justify-between gap-4"
          style={{
            backgroundColor: "var(--cs-bg-card)",
            borderColor: "var(--cs-border)",
          }}
        >
          <div className="min-w-0 flex items-baseline gap-3">
            <h2
              className="text-sm font-semibold tracking-tight truncate"
              style={{ color: "var(--cs-text-primary)" }}
            >
              {meta.title}
            </h2>
            <span
              className="hidden md:inline text-xs truncate"
              style={{ color: "var(--cs-text-muted)" }}
            >
              {meta.subtitle}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                telemetryStatus === "LIVE"
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                  : "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  telemetryStatus === "LIVE" ? "bg-emerald-500" : "bg-slate-400"
                }`}
              />
              <span>
                {telemetryStatus === "LIVE" ? "Telemetry Live" : "Telemetry Standby"}
              </span>
            </span>
          </div>
        </header>

        {/* Scrollable Workspace Area */}
        <main className="flex-1 overflow-y-auto p-6">
          <div className="max-w-[1440px] mx-auto w-full">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16 }}
              >
                {activeTab === "overview" && (
                  <OverviewDashboard onNavigateTab={setActiveTab} />
                )}
                {activeTab === "devices" && <DevicesView />}
                {activeTab === "support" && <RemoteSupportView />}
                {activeTab === "compute" && <ComputePoolView />}
                {activeTab === "system-map" && (
                  <SystemIntelligenceMap onNavigateTab={setActiveTab} />
                )}
                {activeTab === "scanner" && <ScanFlow />}
                {activeTab === "email" && <EmailSecurityFlow />}
                {activeTab === "diagnostics" && <DeviceDiagnosticsFlow />}
                {activeTab === "settings" && <SettingsFlow />}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </div>
  );
};
