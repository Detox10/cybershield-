"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  GitBranch,
  Activity,
  FileSearch,
  Mail,
  ShieldAlert,
  Laptop,
  Headset,
  Cpu,
  Network,
  Settings,
  Search,
  Filter,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import {
  AlertDrawer,
  AlertDrawerItem,
  CommandPalette,
  CommandPaletteEntry,
  GlassButton,
  IconRail,
  PillFilter,
  PolicyActionStatus,
  RailNavItem,
  SegmentedControl,
  StatusPill,
  TimelineScrubber,
  TimelineSeverityMarker,
  TimeWindowId,
  glassToast,
} from "@/components/glass";
import { OverviewDashboard } from "./OverviewDashboard";
import { ThreatGraphView } from "./ThreatGraphView";
import { IncidentsView } from "./IncidentsView";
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

const NAV_ITEMS: Array<RailNavItem<Cs2Tab>> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "threat-graph", label: "Threat Graph", icon: GitBranch },
  { id: "diagnostics", label: "Diagnostics", icon: Activity },
  { id: "scanner", label: "File Scanner", icon: FileSearch },
  { id: "email", label: "Email Security", icon: Mail },
  { id: "incidents", label: "Incidents", icon: ShieldAlert },
  { id: "devices", label: "My Devices", icon: Laptop },
  { id: "support", label: "Remote Support", icon: Headset },
  { id: "compute", label: "Compute Pool", icon: Cpu },
  { id: "system-map", label: "System Map", icon: Network },
  { id: "settings", label: "Settings", icon: Settings },
];

const TAB_META: Record<Cs2Tab, { title: string; ctaLabel: string }> = {
  overview: { title: "Security Overview", ctaLabel: "Run Diagnostics" },
  "threat-graph": { title: "Threat & Connection Graph", ctaLabel: "Save Snapshot" },
  diagnostics: { title: "Host Diagnostics", ctaLabel: "Re-run Check" },
  scanner: { title: "Deep File Scanner", ctaLabel: "Refresh Telemetry" },
  email: { title: "Email Threat Center", ctaLabel: "Refresh Mailboxes" },
  incidents: { title: "Incident Response", ctaLabel: "Export JSON" },
  devices: { title: "My Devices", ctaLabel: "Refresh Fleet" },
  support: { title: "Attended Support", ctaLabel: "Refresh Audit" },
  compute: { title: "Bounded Compute Pool", ctaLabel: "Refresh Pool" },
  "system-map": { title: "System Intelligence Map", ctaLabel: "Refresh Health" },
  settings: { title: "System Preferences", ctaLabel: "Refresh Governor" },
};

export const AppShell: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Cs2Tab>("overview");
  const [railExpanded, setRailExpanded] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeAlert, setActiveAlert] = useState<AlertDrawerItem | null>(null);
  const [severityFilters, setSeverityFilters] = useState<string[]>([]);
  const [isCtaRunning, setIsCtaRunning] = useState(false);

  const {
    telemetryStatus,
    hostname,
    incidents,
    scans,
    emails,
    fleet,
    ringBuffer,
    selectedWindow,
    scrubTimestamp,
    policyActions,
    setSelectedWindow,
    setScrubTimestamp,
    recordPolicyAction,
    fetchSystemStats,
    fetchData,
  } = useTelemetryStore();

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
    return () => window.removeEventListener("cybershield_theme_changed", syncThemeState);
  }, []);

  // Global telemetry polling (5s cadence) & Ctrl/Cmd+K shortcut
  useEffect(() => {
    fetchSystemStats();
    fetchData();
    const timer = setInterval(() => {
      fetchSystemStats();
      fetchData();
    }, 5000);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [fetchSystemStats, fetchData]);

  const handleToggleTheme = useCallback(() => {
    const current = ThemeManager.getTheme();
    const nextMode = isDark ? "light" : "dark";
    ThemeManager.applyTheme({ ...current, mode: nextMode });
    setIsDark(nextMode === "dark");
  }, [isDark]);

  const handlePolicyAction = useCallback(
    (item: AlertDrawerItem, status: PolicyActionStatus, actionLabel: string) => {
      recordPolicyAction(item.id, status, actionLabel);
      setActiveAlert((prev) => (prev && prev.id === item.id ? { ...prev, policyStatus: status } : prev));
      glassToast.success(`Policy Logged: ${status}`, `${actionLabel} recorded for "${item.title}"`);
    },
    [recordPolicyAction]
  );

  const handleInspectRoute = useCallback((item: AlertDrawerItem) => {
    setActiveAlert(null);
    if (item.kind === "email") setActiveTab("email");
    else if (item.kind === "scan") setActiveTab("scanner");
    else if (item.kind === "node") setActiveTab("threat-graph");
    else setActiveTab("incidents");
  }, []);

  const openAlertWithPolicy = useCallback(
    (item: AlertDrawerItem) => {
      const recorded = policyActions[item.id];
      setActiveAlert({
        ...item,
        policyStatus: recorded ? recorded.status : item.policyStatus ?? null,
      });
    },
    [policyActions]
  );

  const handleToolbarCta = async () => {
    setIsCtaRunning(true);
    try {
      if (activeTab === "overview" || activeTab === "diagnostics") {
        window.dispatchEvent(new CustomEvent("cs2:run-diagnostics"));
        await fetchSystemStats();
        glassToast.info("Host Diagnostics Check Triggered");
      } else if (activeTab === "threat-graph") {
        window.dispatchEvent(new CustomEvent("cs2:save-graph-snapshot"));
      } else if (activeTab === "incidents") {
        window.dispatchEvent(new CustomEvent("cs2:export-incidents"));
      } else {
        await fetchSystemStats();
        await fetchData();
        glassToast.success("Telemetry Refreshed");
      }
    } finally {
      setTimeout(() => setIsCtaRunning(false), 350);
    }
  };

  // Timeline severity markers from real DB items
  const timelineMarkers = useMemo<TimelineSeverityMarker[]>(() => {
    const out: TimelineSeverityMarker[] = [];
    scans.slice(0, 10).forEach((s: any) => {
      const ts = s.timestamp ? new Date(s.timestamp).getTime() : NaN;
      if (!Number.isNaN(ts)) {
        out.push({
          id: `m-scan-${s.id}`,
          timestamp: ts,
          severity: s.isMalicious ? "critical" : "healthy",
          label: `Scan: ${s.name}`,
        });
      }
    });
    emails.slice(0, 10).forEach((e: any) => {
      const ts = e.date ? new Date(e.date).getTime() : NaN;
      if (!Number.isNaN(ts)) {
        out.push({
          id: `m-email-${e.id}`,
          timestamp: ts,
          severity: e.riskLevel === "HIGH_RISK" ? "critical" : e.riskLevel === "SUSPICIOUS" ? "warn" : "healthy",
          label: `Email: ${e.subject || "(No Subject)"}`,
        });
      }
    });
    return out;
  }, [scans, emails]);

  const navWithBadges = useMemo(() => {
    const criticalIncidents = incidents.filter(
      (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
    ).length;
    return NAV_ITEMS.map((item) =>
      item.id === "incidents" && criticalIncidents > 0 ? { ...item, badge: criticalIncidents } : item
    );
  }, [incidents]);

  const paletteEntries = useMemo<CommandPaletteEntry[]>(() => {
    const entries: CommandPaletteEntry[] = [
      ...NAV_ITEMS.map((n) => ({
        id: `page-${n.id}`,
        category: "Page" as const,
        label: `Open ${n.label}`,
        detail: `Navigate to ${n.label} workspace`,
        onSelect: () => setActiveTab(n.id),
      })),
      {
        id: "act-diag",
        category: "Action",
        label: "Run Windows Security Diagnostics",
        detail: "Verify Defender, Firewall, and Secure Boot",
        onSelect: () => {
          setActiveTab("overview");
          setTimeout(() => window.dispatchEvent(new CustomEvent("cs2:run-diagnostics")), 80);
        },
      },
      {
        id: "act-theme",
        category: "Action",
        label: isDark ? "Switch to Light Glass Theme" : "Switch to Dark Glass Theme",
        detail: "Apply consistent glassmorphism palette across all views",
        onSelect: handleToggleTheme,
      },
      {
        id: "act-window-5m",
        category: "Action",
        label: "Switch Timeline Window to 5m",
        detail: "Filter charts & activity to 5-minute buffer",
        onSelect: () => setSelectedWindow("5m"),
      },
      ...fleet.slice(0, 8).map((d: any) => ({
        id: `dev-${d.id || d.hostname}`,
        category: "Device" as const,
        label: d.hostname || "Enrolled Device",
        detail: d.osBuild || d.status || "Fleet node",
        onSelect: () => setActiveTab("devices"),
      })),
      ...scans.slice(0, 8).map((s: any) => ({
        id: `scan-${s.id}`,
        category: "Scan" as const,
        label: s.name || "Scanned File",
        detail: s.verdict || s.sha256,
        onSelect: () =>
          openAlertWithPolicy({
            id: `scan-${s.id}`,
            kind: "scan",
            title: s.name || "Scanned File",
            subtitle: s.verdict,
            severity: s.isMalicious ? "CRITICAL" : "HEALTHY",
            timestamp: s.timestamp,
            source: "File Scanner (SHA-256 / PE)",
            evidence: s,
          }),
      })),
      ...emails.slice(0, 8).map((em: any) => ({
        id: `email-${em.id}`,
        category: "Email" as const,
        label: em.subject || "(No Subject)",
        detail: `${em.sender || "Unknown sender"} • ${em.riskLevel || "UNKNOWN"}`,
        onSelect: () =>
          openAlertWithPolicy({
            id: `email-${em.id}`,
            kind: "email",
            title: em.subject || "(No Subject)",
            subtitle: em.sender,
            severity:
              em.riskLevel === "HIGH_RISK"
                ? "CRITICAL"
                : em.riskLevel === "SUSPICIOUS"
                ? "WARNING"
                : "HEALTHY",
            timestamp: em.date,
            source: "Email Threat Engine",
            evidence: em,
          }),
      })),
    ];
    return entries;
  }, [isDark, handleToggleTheme, setSelectedWindow, fleet, scans, emails, openAlertWithPolicy]);

  const meta = TAB_META[activeTab];

  return (
    <div
      className="relative h-screen w-screen overflow-hidden"
      style={{ background: "var(--cs-bg-gradient)" }}
    >
      {/* 3 Ambient Blurred Color Blobs behind everything */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        <div
          className="absolute -top-28 -left-16 w-[520px] h-[520px] rounded-full blur-[96px] opacity-80"
          style={{ backgroundColor: "var(--cs-blob-1)" }}
        />
        <div
          className="absolute top-1/4 right-[-80px] w-[480px] h-[480px] rounded-full blur-[108px] opacity-75"
          style={{ backgroundColor: "var(--cs-blob-2)" }}
        />
        <div
          className="absolute -bottom-36 left-1/3 w-[540px] h-[540px] rounded-full blur-[110px] opacity-80"
          style={{ backgroundColor: "var(--cs-blob-3)" }}
        />
      </div>

      {/* Floating Dark Capsule Navigation Rail */}
      <IconRail
        items={navWithBadges}
        activeId={activeTab}
        onSelect={setActiveTab}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
        expanded={railExpanded}
        onExpandedChange={setRailExpanded}
      />

      {/* Workspace Column (88px collapsed / 238px expanded left clearance) */}
      <div
        className="relative z-10 h-screen flex flex-col transition-[margin-left] duration-200 overflow-hidden"
        style={{ marginLeft: railExpanded ? 238 : 88 }}
      >
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <div className="max-w-[1920px] mx-auto w-full space-y-5">
            {/* Top Frosted Glass Toolbar */}
            <header className="sticky top-0 z-30 cs-glass rounded-[20px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              {/* Left: Title + Host Badge */}
              <div className="flex items-center gap-3 min-w-0">
                <h1
                  className="text-sm font-bold tracking-tight truncate"
                  style={{ color: "var(--cs-text-primary)" }}
                >
                  {meta.title}
                </h1>
                <StatusPill
                  tone={telemetryStatus === "LIVE" ? "healthy" : "neutral"}
                  label={hostname || (telemetryStatus === "LIVE" ? "Host Live" : "Standby")}
                  pulse={telemetryStatus === "LIVE"}
                />
                <PillFilter
                  label="Severity"
                  icon={<Filter className="w-3 h-3" />}
                  options={[
                    { id: "CRITICAL", label: "Critical / High Risk" },
                    { id: "WARNING", label: "Warning / Suspicious" },
                    { id: "HEALTHY", label: "Healthy / Clean" },
                  ]}
                  selected={severityFilters}
                  onChange={setSeverityFilters}
                />
              </div>

              {/* Center: Segmented Interval + Timeline Scrubber */}
              <div className="flex flex-wrap items-center gap-2.5">
                <SegmentedControl<TimeWindowId>
                  ariaLabel="Telemetry time window"
                  value={selectedWindow}
                  onChange={(w) => {
                    setSelectedWindow(w);
                    if (w === "live") setScrubTimestamp(null);
                  }}
                  options={[
                    { id: "live", label: "Live" },
                    { id: "5m", label: "5m" },
                    { id: "15m", label: "15m" },
                    { id: "1h", label: "1h" },
                  ]}
                />
                <TimelineScrubber
                  compact
                  windowId={selectedWindow}
                  scrubTimestamp={scrubTimestamp}
                  onScrubChange={setScrubTimestamp}
                  markers={timelineMarkers}
                  sampleTimestamps={ringBuffer.map((s) => s.timestamp)}
                />
              </div>

              {/* Right: Ctrl+K Search Pill + Black Pill Primary CTA */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  aria-label="Open command search (Ctrl+K)"
                  className="inline-flex items-center gap-2 h-9 px-3.5 rounded-full text-xs font-medium cs-glass-subtle hover:brightness-95 transition-all cursor-pointer"
                  style={{ color: "var(--cs-text-secondary)" }}
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Search...</span>
                  <kbd
                    className="px-1.5 py-0.5 rounded-md text-[10px] font-mono"
                    style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-muted)" }}
                  >
                    Ctrl+K
                  </kbd>
                </button>

                <GlassButton
                  variant="primary"
                  size="md"
                  loading={isCtaRunning}
                  onClick={handleToolbarCta}
                  icon={
                    activeTab === "overview" || activeTab === "diagnostics" ? (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )
                  }
                >
                  {meta.ctaLabel}
                </GlassButton>
              </div>
            </header>

            {/* Active Page Content */}
            <main className="pb-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                >
                  {activeTab === "overview" && (
                    <OverviewDashboard
                      onNavigateTab={setActiveTab}
                      onOpenAlert={openAlertWithPolicy}
                      severityFilters={severityFilters}
                    />
                  )}
                  {activeTab === "threat-graph" && (
                    <ThreatGraphView onOpenAlert={openAlertWithPolicy} />
                  )}
                  {activeTab === "diagnostics" && <DeviceDiagnosticsFlow />}
                  {activeTab === "scanner" && <ScanFlow />}
                  {activeTab === "email" && (
                    <EmailSecurityFlow onOpenAlert={openAlertWithPolicy} />
                  )}
                  {activeTab === "incidents" && (
                    <IncidentsView onOpenAlert={openAlertWithPolicy} />
                  )}
                  {activeTab === "devices" && <DevicesView />}
                  {activeTab === "support" && <RemoteSupportView />}
                  {activeTab === "compute" && <ComputePoolView />}
                  {activeTab === "system-map" && (
                    <SystemIntelligenceMap onNavigateTab={setActiveTab} />
                  )}
                  {activeTab === "settings" && <SettingsFlow />}
                </motion.div>
              </AnimatePresence>
            </main>
          </div>
        </div>
      </div>

      {/* Global Command Palette (Ctrl/Cmd+K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        entries={paletteEntries}
      />

      {/* Global Slide-Over Alert Drawer */}
      <AlertDrawer
        item={activeAlert}
        onClose={() => setActiveAlert(null)}
        onPolicyAction={handlePolicyAction}
        onInspectRoute={handleInspectRoute}
      />
    </div>
  );
};
