"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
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
  Wrench,
  Save,
  FolderOpen,
  SlidersHorizontal,
  Keyboard,
} from "lucide-react";
import {
  AlertDrawer,
  AlertDrawerItem,
  CommandPalette,
  CommandPaletteEntry,
  GlassButton,
  IconRail,
  NotificationCenter,
  NotificationItem,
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
import { ShortcutsModal } from "./ShortcutsModal";
import { DeepLinkConfirmModal, PendingDeepLinkInfo } from "./DeepLinkConfirmModal";
import { Cs2Tab } from "./types";
import { ThemeManager } from "@/tokens/themeManager";
import { useTelemetryStore } from "@/store/telemetryStore";

const TabLoadingFallback = () => (
  <div className="p-6 rounded-[22px] cs-glass space-y-3 animate-pulse">
    <div className="h-4 w-44 rounded bg-slate-400/20" />
    <div className="h-28 w-full rounded-2xl bg-slate-400/10" />
  </div>
);

const ThreatGraphView = dynamic(
  () => import("./ThreatGraphView").then((m) => m.ThreatGraphView),
  { ssr: false, loading: TabLoadingFallback }
);
const IncidentsView = dynamic(
  () => import("./IncidentsView").then((m) => m.IncidentsView),
  { ssr: false, loading: TabLoadingFallback }
);
const DevicesView = dynamic(
  () => import("./DevicesView").then((m) => m.DevicesView),
  { ssr: false, loading: TabLoadingFallback }
);
const RemoteSupportView = dynamic(
  () => import("./RemoteSupportView").then((m) => m.RemoteSupportView),
  { ssr: false, loading: TabLoadingFallback }
);
const ComputePoolView = dynamic(
  () => import("./ComputePoolView").then((m) => m.ComputePoolView),
  { ssr: false, loading: TabLoadingFallback }
);
const SystemIntelligenceMap = dynamic(
  () => import("./SystemIntelligenceMap").then((m) => m.SystemIntelligenceMap),
  { ssr: false, loading: TabLoadingFallback }
);
const SecurityToolsView = dynamic(
  () => import("./SecurityToolsView").then((m) => m.SecurityToolsView),
  { ssr: false, loading: TabLoadingFallback }
);
const OnboardingWizard = dynamic(
  () => import("./OnboardingWizard").then((m) => m.OnboardingWizard),
  { ssr: false }
);
const ScanFlow = dynamic(
  () => import("@/components/flows/ScanFlow").then((m) => m.ScanFlow),
  { ssr: false, loading: TabLoadingFallback }
);
const EmailSecurityFlow = dynamic(
  () => import("@/components/flows/EmailSecurityFlow"),
  { ssr: false, loading: TabLoadingFallback }
);
const DeviceDiagnosticsFlow = dynamic(
  () => import("@/components/flows/DeviceDiagnosticsFlow").then((m) => m.DeviceDiagnosticsFlow),
  { ssr: false, loading: TabLoadingFallback }
);
const SettingsFlow = dynamic(
  () => import("@/components/flows/SettingsFlow").then((m) => m.SettingsFlow),
  { ssr: false, loading: TabLoadingFallback }
);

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
  { id: "security-tools", label: "Security Toolkit", icon: Wrench },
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
  "security-tools": { title: "Defense Toolkit", ctaLabel: "Run Audit" },
  "system-map": { title: "System Intelligence Map", ctaLabel: "Refresh Health" },
  settings: { title: "System Preferences", ctaLabel: "Refresh Governor" },
};

interface SavedViewPreset {
  id: string;
  name: string;
  tab: Cs2Tab;
  selectedWindow: TimeWindowId;
  severityFilters: string[];
  savedAt: string;
}

const PRESETS_KEY = "cybershield_view_presets_v1";
const ONBOARDING_KEY = "cybershield_onboarding_done_v1";

export const AppShell: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Cs2Tab>("overview");
  const [railExpanded, setRailExpanded] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeAlert, setActiveAlert] = useState<AlertDrawerItem | null>(null);
  const [severityFilters, setSeverityFilters] = useState<string[]>([]);
  const [isCtaRunning, setIsCtaRunning] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [presets, setPresets] = useState<SavedViewPreset[]>([]);
  const [ackNotifications, setAckNotifications] = useState<Record<string, boolean>>({});
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [correlatedAlerts, setCorrelatedAlerts] = useState<any[]>([]);
  const [aiExplainTarget, setAiExplainTarget] = useState<{ title: string; summary: string } | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState<PendingDeepLinkInfo | null>(null);
  const [deepLinkBusy, setDeepLinkBusy] = useState(false);
  const [prefillSupportCode, setPrefillSupportCode] = useState<{ code: string; nonce: number } | null>(null);
  const [labsFlags, setLabsFlags] = useState<{ computePoolEnabled: boolean }>({ computePoolEnabled: false });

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

  const refreshCorrelatedAlerts = useCallback(async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.listCorrelatedAlerts) return;
    try {
      const list = await cy.listCorrelatedAlerts();
      if (Array.isArray(list)) setCorrelatedAlerts(list);
    } catch (_) {}
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PRESETS_KEY);
      if (raw) setPresets(JSON.parse(raw));
    } catch (_) {}

    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.getPendingDeepLink) {
      cy.getPendingDeepLink()
        .then((dl: PendingDeepLinkInfo | null) => {
          if (dl && dl.id) setPendingDeepLink(dl);
        })
        .catch(() => {});
    }
    const unsubDeepLink = cy?.onDeepLinkPending
      ? cy.onDeepLinkPending((dl: PendingDeepLinkInfo | null) => {
          if (dl && dl.id) setPendingDeepLink(dl);
        })
      : () => {};

    if (cy?.getLabsFlags) {
      cy.getLabsFlags()
        .then((f: any) => {
          setLabsFlags({ computePoolEnabled: Boolean(f?.computePoolEnabled) });
        })
        .catch(() => {});
    }
    const unsubLabs = cy?.onLabsFlagsChanged
      ? cy.onLabsFlagsChanged((f: any) => {
          setLabsFlags({ computePoolEnabled: Boolean(f?.computePoolEnabled) });
        })
      : () => {};

    if (cy?.getUserSettings) {
      cy.getUserSettings()
        .then((s: any) => {
          const lsDone = (() => {
            try { return Boolean(localStorage.getItem(ONBOARDING_KEY)); } catch (_) { return false; }
          })();
          if (s && s.onboardingCompleted === false && !lsDone) {
            setOnboardingOpen(true);
          } else if (lsDone && s && !s.onboardingCompleted && cy.updateUserSettings) {
            cy.updateUserSettings({ onboardingCompleted: true }).catch(() => {});
          }
        })
        .catch(() => {});
    }
    return () => {
      if (typeof unsubDeepLink === "function") unsubDeepLink();
      if (typeof unsubLabs === "function") unsubLabs();
    };
  }, []);

  useEffect(() => {
    if (activeTab === "compute" && !labsFlags.computePoolEnabled) {
      setActiveTab("overview");
    }
  }, [activeTab, labsFlags.computePoolEnabled]);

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

  useEffect(() => {
    let windowHidden = typeof document !== "undefined" && document.visibilityState === "hidden";

    const runRefresh = () => {
      if (windowHidden) return;
      fetchSystemStats();
      fetchData();
      refreshCorrelatedAlerts();
    };

    runRefresh();
    const timer = setInterval(runRefresh, 5000);

    const onVisibility = () => {
      windowHidden = document.visibilityState === "hidden";
      if (!windowHidden) runRefresh();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const unsubVisibility = cy?.onWindowVisibilityChanged
      ? cy.onWindowVisibilityChanged((state: { hidden?: boolean }) => {
          windowHidden = Boolean(state?.hidden);
          if (!windowHidden) runRefresh();
        })
      : () => {};

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key === "/") ||
        (e.key === "?" && !["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName || ""))
      ) {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      }
    };
    const onOpenOnboarding = () => setOnboardingOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("cs2:open-onboarding", onOpenOnboarding);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      if (typeof unsubVisibility === "function") unsubVisibility();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("cs2:open-onboarding", onOpenOnboarding);
    };
  }, [fetchSystemStats, fetchData, refreshCorrelatedAlerts]);

  const handleToggleTheme = useCallback(() => {
    const current = ThemeManager.getTheme();
    const nextMode = isDark ? "light" : "dark";
    ThemeManager.applyTheme({ ...current, mode: nextMode });
    setIsDark(nextMode === "dark");
  }, [isDark]);

  const handleSavePreset = () => {
    const next: SavedViewPreset = {
      id: `preset-${Date.now()}`,
      name: `${TAB_META[activeTab].title} (${selectedWindow})`,
      tab: activeTab,
      selectedWindow,
      severityFilters,
      savedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    const updated = [next, ...presets].slice(0, 8);
    setPresets(updated);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(updated));
    } catch (_) {}
    glassToast.success("View Preset Saved", next.name);
  };

  const handleLoadPreset = (p: SavedViewPreset) => {
    setActiveTab(p.tab);
    setSelectedWindow(p.selectedWindow);
    setSeverityFilters(p.severityFilters);
    setPresetMenuOpen(false);
    glassToast.info("Loaded View Preset", p.name);
  };

  const handlePolicyAction = useCallback(
    async (item: AlertDrawerItem, status: PolicyActionStatus, actionLabel: string) => {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const ev = item.evidence && !Array.isArray(item.evidence) ? (item.evidence as Record<string, any>) : null;
      if (actionLabel === "Block Sender" && cy?.blockEmailSender) {
        const sender = String(ev?.sender || ev?.fromAddress || item.subtitle || "").trim();
        if (sender && sender.includes("@")) {
          const res = await cy.blockEmailSender({ sender, reason: `Alert Drawer action for ${item.title}` });
          if (res?.ok) {
            recordPolicyAction(item.id, "QUARANTINE_QUEUED", `Blocked sender ${sender}`);
            setActiveAlert((prev) => (prev && prev.id === item.id ? { ...prev, policyStatus: "QUARANTINE_QUEUED" } : prev));
            glassToast.success("Sender Blocked in SQLite", `${sender} enforced by Email & Extension detectors`);
            return;
          }
        }
      }
      if (actionLabel === "Quarantine" && cy?.quarantineFile && typeof ev?.originalPath === "string") {
        const res = await cy.quarantineFile({ filePath: ev.originalPath, reason: item.title });
        if (res?.ok) {
          recordPolicyAction(item.id, "QUARANTINE_QUEUED", `Quarantined ${item.title}`);
          setActiveAlert((prev) => (prev && prev.id === item.id ? { ...prev, policyStatus: "QUARANTINE_QUEUED" } : prev));
          glassToast.success("File Quarantined", String(ev.originalPath));
          return;
        }
      }
      recordPolicyAction(item.id, status, actionLabel);
      setActiveAlert((prev) => (prev && prev.id === item.id ? { ...prev, policyStatus: status } : prev));
      glassToast.success(`Action Recorded: ${status}`, `${actionLabel} saved to tamper-evident audit chain`);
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

  const notifications = useMemo<NotificationItem[]>(() => {
    const out: NotificationItem[] = [];
    correlatedAlerts.slice(0, 10).forEach((ca) => {
      const sevUpper = String(ca.severity || "MEDIUM").toUpperCase();
      const severity: NotificationItem["severity"] =
        sevUpper === "CRITICAL" || sevUpper === "HIGH"
          ? "CRITICAL"
          : sevUpper === "MEDIUM" || sevUpper === "WARNING"
          ? "WARNING"
          : "HEALTHY";
      out.push({
        id: `n-calert-${ca.id}`,
        correlatedAlertId: ca.id,
        status: ca.status,
        title: ca.title,
        subtitle: `${ca.ruleId} • ${ca.target || ca.source} (${ca.occurrenceCount || 1}x)`,
        severity,
        kind: "correlated",
        timestamp: ca.lastSeenAt || ca.firstSeenAt,
        drawerPayload: {
          id: `calert-${ca.id}`,
          kind: "incident",
          title: ca.title,
          subtitle: ca.description,
          severity,
          timestamp: ca.lastSeenAt,
          source: ca.source,
          evidence: ca,
        },
      });
    });
    incidents.slice(0, 6).forEach((inc) => {
      const sev = String(inc.severity || "LOW").toUpperCase();
      const severity: NotificationItem["severity"] =
        sev === "CRITICAL" || sev === "HIGH" ? "CRITICAL" : "WARNING";
      out.push({
        id: `n-inc-${inc.id}`,
        title: inc.threatName || (inc as any).title || "Incident",
        subtitle: inc.vector || "Endpoint Defense",
        severity,
        kind: "incident",
        timestamp: inc.timestamp || "Session",
        drawerPayload: {
          id: `inc-${inc.id}`,
          kind: "incident",
          title: inc.threatName || "Incident",
          subtitle: inc.vector,
          severity,
          timestamp: inc.timestamp,
          evidence: inc as unknown as Record<string, unknown>,
        },
      });
    });
    emails
      .filter((e: any) => e.riskLevel === "HIGH_RISK" || e.riskLevel === "SUSPICIOUS")
      .slice(0, 6)
      .forEach((em: any) => {
        const severity: NotificationItem["severity"] =
          em.riskLevel === "HIGH_RISK" ? "CRITICAL" : "WARNING";
        out.push({
          id: `n-em-${em.id}`,
          title: em.subject || "(Suspicious Email)",
          subtitle: em.sender || "Email Engine",
          severity,
          kind: "email",
          timestamp: em.date || "Recent",
          drawerPayload: {
            id: `email-${em.id}`,
            kind: "email",
            title: em.subject || "(Suspicious Email)",
            subtitle: em.sender,
            severity,
            timestamp: em.date,
            evidence: em,
          },
        });
      });
    return out;
  }, [correlatedAlerts, incidents, emails]);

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

  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => item.id !== "compute" || labsFlags.computePoolEnabled),
    [labsFlags.computePoolEnabled]
  );

  const navWithBadges = useMemo(() => {
    const criticalIncidents = incidents.filter(
      (i) => i.severity === "CRITICAL" || i.severity === "HIGH"
    ).length;
    return visibleNavItems.map((item) =>
      item.id === "incidents" && criticalIncidents > 0 ? { ...item, badge: criticalIncidents } : item
    );
  }, [incidents, visibleNavItems]);

  const paletteEntries = useMemo<CommandPaletteEntry[]>(() => {
    const entries: CommandPaletteEntry[] = [
      ...visibleNavItems.map((n) => ({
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
        id: "act-onboard",
        category: "Action",
        label: "Open First-Run Onboarding Wizard",
        detail: "Re-run initial posture setup walkthrough",
        onSelect: () => setOnboardingOpen(true),
      },
      {
        id: "act-theme",
        category: "Action",
        label: isDark ? "Switch to Light Glass Theme" : "Switch to Dark Glass Theme",
        detail: "Apply consistent glassmorphism palette across all views",
        onSelect: handleToggleTheme,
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
      ...correlatedAlerts.slice(0, 10).map((ca: any) => ({
        id: `calert-${ca.id}`,
        category: "Alert" as const,
        label: ca.title,
        detail: `${ca.severity} • ${ca.ruleId} • ${ca.status}`,
        onSelect: () =>
          openAlertWithPolicy({
            id: `calert-${ca.id}`,
            kind: "incident",
            title: ca.title,
            subtitle: ca.description,
            severity: ca.severity === "CRITICAL" || ca.severity === "HIGH" ? "CRITICAL" : "WARNING",
            timestamp: ca.lastSeenAt,
            source: ca.source,
            evidence: ca,
          }),
      })),
      ...incidents.slice(0, 8).map((inc: any) => ({
        id: `inc-pal-${inc.id}`,
        category: "Incident" as const,
        label: inc.threatName || inc.title || "Incident",
        detail: `${inc.severity || "LOW"} • ${inc.vector || "Endpoint Defense"}`,
        onSelect: () =>
          openAlertWithPolicy({
            id: `inc-${inc.id}`,
            kind: "incident",
            title: inc.threatName || inc.title || "Incident",
            subtitle: inc.vector,
            severity: inc.severity === "CRITICAL" || inc.severity === "HIGH" ? "CRITICAL" : "WARNING",
            timestamp: inc.timestamp,
            evidence: inc,
          }),
      })),
    ];
    return entries;
  }, [visibleNavItems, isDark, handleToggleTheme, fleet, scans, emails, correlatedAlerts, incidents, openAlertWithPolicy]);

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

      {/* Workspace Column */}
      <div
        className="relative z-10 h-screen flex flex-col transition-[margin-left] duration-200 overflow-hidden"
        style={{ marginLeft: railExpanded ? 238 : 88 }}
      >
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <div className="max-w-[1920px] mx-auto w-full space-y-4">
            {/* Reference-Style Top Frosted Toolbar */}
            <header className="sticky top-0 z-30 cs-glass rounded-[20px] px-4 py-2.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Left: Title + Host Badge + Severity Filter */}
                <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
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
                  <button
                    type="button"
                    onClick={() => setEditMode((e) => !e)}
                    aria-pressed={editMode}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium cs-glass-subtle cursor-pointer"
                    style={{
                      color: editMode ? "var(--cs-accent)" : "var(--cs-text-secondary)",
                      borderColor: editMode ? "var(--cs-accent)" : "var(--cs-border)",
                    }}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>Edit {editMode ? "ON" : "OFF"}</span>
                  </button>
                </div>

                {/* Right: Search, Notifications, Load/Save Presets & Black Pill CTA */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPaletteOpen(true)}
                    aria-label="Open command search (Ctrl+K)"
                    className="inline-flex items-center gap-2 h-8 px-3 rounded-full text-xs font-medium cs-glass-subtle hover:brightness-95 transition-all cursor-pointer"
                    style={{ color: "var(--cs-text-secondary)" }}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Quick search</span>
                    <kbd
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono"
                      style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-muted)" }}
                    >
                      Ctrl+K
                    </kbd>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShortcutsOpen(true)}
                    aria-label="Keyboard shortcuts (Ctrl+/)"
                    title="Keyboard shortcuts (Ctrl+/ or ?)"
                    className="w-8 h-8 rounded-full cs-glass-subtle flex items-center justify-center hover:brightness-95 transition-all cursor-pointer"
                    style={{ color: "var(--cs-text-secondary)" }}
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                  </button>

                  <NotificationCenter
                    notifications={notifications}
                    acknowledgedIds={ackNotifications}
                    onEvaluateNow={async () => {
                      const cy = (window as any).cybershield;
                      if (!cy?.evaluateAlertsNow) return;
                      const res = await cy.evaluateAlertsNow();
                      if (Array.isArray(res?.alerts)) setCorrelatedAlerts(res.alerts);
                      glassToast.info(
                        "Alert Rules Evaluated",
                        `${res?.triggered?.length || 0} new correlated alert(s)`
                      );
                    }}
                    onAcknowledgeOne={async (n) => {
                      const cy = (window as any).cybershield;
                      if (n.correlatedAlertId && cy?.acknowledgeCorrelatedAlert) {
                        await cy.acknowledgeCorrelatedAlert({ id: n.correlatedAlertId });
                        await refreshCorrelatedAlerts();
                      }
                      setAckNotifications((p) => ({ ...p, [n.id]: true }));
                    }}
                    onSnoozeOne={async (n, minutes = 60) => {
                      const cy = (window as any).cybershield;
                      if (n.correlatedAlertId && cy?.snoozeCorrelatedAlert) {
                        await cy.snoozeCorrelatedAlert({ id: n.correlatedAlertId, minutes });
                        await refreshCorrelatedAlerts();
                        glassToast.info("Alert Snoozed", `Snoozed for ${minutes} minutes`);
                      }
                    }}
                    onClearOne={async (n) => {
                      const cy = (window as any).cybershield;
                      if (n.correlatedAlertId && cy?.clearCorrelatedAlert) {
                        await cy.clearCorrelatedAlert({ id: n.correlatedAlertId });
                        await refreshCorrelatedAlerts();
                      }
                    }}
                    onClearAcknowledged={async () => {
                      const cy = (window as any).cybershield;
                      if (cy?.clearAcknowledgedAlerts) {
                        await cy.clearAcknowledgedAlerts();
                        await refreshCorrelatedAlerts();
                      }
                      setAckNotifications({});
                    }}
                    onAcknowledgeAll={async () => {
                      const cy = (window as any).cybershield;
                      const next: Record<string, boolean> = {};
                      for (const n of notifications) {
                        next[n.id] = true;
                        if (n.correlatedAlertId && cy?.acknowledgeCorrelatedAlert) {
                          await cy.acknowledgeCorrelatedAlert({ id: n.correlatedAlertId }).catch(() => {});
                        }
                      }
                      setAckNotifications(next);
                      await refreshCorrelatedAlerts();
                    }}
                    onOpenNotification={async (n) => {
                      setAckNotifications((p) => ({ ...p, [n.id]: true }));
                      openAlertWithPolicy(n.drawerPayload);
                    }}
                  />

                  {/* Load Preset Popover */}
                  <div className="relative">
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      onClick={() => setPresetMenuOpen((o) => !o)}
                      icon={<FolderOpen className="w-3.5 h-3.5" />}
                    >
                      Load
                    </GlassButton>
                    {presetMenuOpen && (
                      <div className="absolute right-0 mt-2 w-64 rounded-2xl p-2 z-50 cs-glass-elevated space-y-1">
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
                          Saved View Presets ({presets.length})
                        </div>
                        {presets.length === 0 ? (
                          <div className="px-2 py-3 text-xs text-center" style={{ color: "var(--cs-text-muted)" }}>
                            Click Save to bookmark current view &amp; filters.
                          </div>
                        ) : (
                          presets.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => handleLoadPreset(p)}
                              className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer flex items-center justify-between gap-2"
                            >
                              <span className="truncate font-medium" style={{ color: "var(--cs-text-primary)" }}>
                                {p.name}
                              </span>
                              <span className="text-[10px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                                {p.savedAt}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={handleSavePreset}
                    icon={<Save className="w-3.5 h-3.5" />}
                  >
                    Save
                  </GlassButton>

                  <GlassButton
                    variant="primary"
                    size="sm"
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
              </div>

              {/* Row 2: Segmented Interval + Timeline Scrubber Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1.5 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                <SegmentedControl<TimeWindowId>
                  ariaLabel="Telemetry time window"
                  value={selectedWindow}
                  onChange={(w) => {
                    setSelectedWindow(w);
                    if (w === "live") setScrubTimestamp(null);
                  }}
                  options={[
                    { id: "live", label: "Live" },
                    { id: "1m", label: "1m" },
                    { id: "5m", label: "5m" },
                    { id: "15m", label: "15m" },
                    { id: "1h", label: "1h" },
                  ]}
                />

                <div className="flex-1 min-w-[260px]">
                  <TimelineScrubber
                    compact
                    windowId={selectedWindow}
                    scrubTimestamp={scrubTimestamp}
                    onScrubChange={setScrubTimestamp}
                    onWindowZoom={(w) => setSelectedWindow(w)}
                    markers={timelineMarkers}
                    sampleTimestamps={ringBuffer.map((s) => s.timestamp)}
                  />
                </div>
              </div>
            </header>

            {/* Active Page Content */}
            <main className="pb-6">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14 }}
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
                  {activeTab === "support" && <RemoteSupportView prefillJoinCode={prefillSupportCode} />}
                  {activeTab === "compute" && labsFlags.computePoolEnabled && <ComputePoolView />}
                  {activeTab === "security-tools" && (
                    <SecurityToolsView initialPromptAlert={aiExplainTarget} />
                  )}
                  {activeTab === "system-map" && (
                    <SystemIntelligenceMap onNavigateTab={setActiveTab} />
                  )}
                  {activeTab === "settings" && <SettingsFlow />}
              </motion.div>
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
        onExplainAi={(item) => {
          setAiExplainTarget({
            title: item.title,
            summary: `${item.severity} • ${item.subtitle || item.source || "Alert"}`,
          });
          setActiveAlert(null);
          setActiveTab("security-tools");
        }}
      />

      {/* First-Run Onboarding Wizard */}
      <OnboardingWizard
        open={onboardingOpen}
        onRunInitialCheck={async () => {
          const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
          if (cy?.diagnoseSystem) await cy.diagnoseSystem();
          await fetchSystemStats();
        }}
        onComplete={async (prefs) => {
          try {
            localStorage.setItem(ONBOARDING_KEY, "1");
          } catch (_) {}
          const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
          if (prefs?.governorMode && cy?.setGovernorMode) {
            await cy.setGovernorMode(prefs.governorMode).catch(() => {});
          }
          if (cy?.updateUserSettings) {
            await cy
              .updateUserSettings({
                onboardingCompleted: true,
                notifyDesktop: prefs?.notifyDesktop ?? true,
                weeklyReportEnabled: prefs?.weeklyReportEnabled ?? false,
              })
              .catch(() => {});
          }
          setOnboardingOpen(false);
        }}
      />

      {/* Keyboard Shortcuts Modal */}
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Confirmation-Only External cybershield:// Link Modal (Never Auto-Acting) */}
      <DeepLinkConfirmModal
        pending={pendingDeepLink}
        isSubmitting={deepLinkBusy}
        onDismiss={async () => {
          if (!pendingDeepLink) return;
          setDeepLinkBusy(true);
          try {
            const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
            await cy?.resolveDeepLink?.({ id: pendingDeepLink.id, decision: "dismiss" });
          } finally {
            setPendingDeepLink(null);
            setDeepLinkBusy(false);
          }
        }}
        onReview={async () => {
          if (!pendingDeepLink) return;
          setDeepLinkBusy(true);
          try {
            const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
            const res = await cy?.resolveDeepLink?.({ id: pendingDeepLink.id, decision: "review" });
            setPendingDeepLink(null);
            if (res?.ok) {
              if (res.action === "join" && res.token) {
                setPrefillSupportCode({ code: String(res.token), nonce: Date.now() });
                setActiveTab("support");
              } else if (res.targetView) {
                setActiveTab(res.targetView as Cs2Tab);
              }
              glassToast.info(
                "External Link Opened for Review",
                "Verify the sender independently before clicking Check Help Code or Approve."
              );
            }
          } finally {
            setDeepLinkBusy(false);
          }
        }}
      />
    </div>
  );
};
