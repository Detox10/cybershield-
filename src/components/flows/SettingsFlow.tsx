"use client";

import React, { useEffect, useState } from "react";
import {
  Sliders,
  Save,
  Sun,
  Moon,
  Laptop,
  RotateCcw,
  Cpu,
  Gauge,
  Activity,
  Sparkles,
  CheckCircle2,
} from "lucide-react";
import {
  ThemeManager,
  ThemeMode,
  GlassPerformanceMode,
} from "@/tokens/themeManager";
import {
  GlassButton,
  GlassCard,
  MetricCard,
  SegmentedControl,
  StatusPill,
  glassToast,
} from "@/components/glass";

export const SettingsFlow: React.FC = () => {
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);
  const [performanceMode, setPerformanceMode] = useState<GlassPerformanceMode>("auto");

  // Detection & Resource Governor State
  const [entropyThreshold, setEntropyThreshold] = useState(7.5);
  const [ebpfInterval, setEbpfInterval] = useState(250);
  const [governorMode, setGovernorMode] = useState<"NORMAL" | "BALANCED" | "LOW_RESOURCE">("NORMAL");
  const [cpuThreshold, setCpuThreshold] = useState(70);
  const [processCpuBudget, setProcessCpuBudget] = useState(15);
  const [memThreshold, setMemThreshold] = useState(95);
  const [maxConcurrentScans, setMaxConcurrentScans] = useState(2);
  const [liveGovernorStatus, setLiveGovernorStatus] = useState<any>(null);

  useEffect(() => {
    const currentTheme = ThemeManager.getTheme();
    setThemeMode(currentTheme.mode);
    setReducedMotion(Boolean(currentTheme.reducedMotion));
    setPerformanceMode(currentTheme.performanceMode || "auto");

    const savedEntropy = localStorage.getItem("cybershield_entropy_threshold");
    if (savedEntropy) setEntropyThreshold(Number.parseFloat(savedEntropy));
    const savedEbpf = localStorage.getItem("cybershield_ebpf_interval");
    if (savedEbpf) setEbpfInterval(Number.parseInt(savedEbpf, 10));
    const savedCpu = localStorage.getItem("cybershield_cpu_threshold");
    if (savedCpu) setCpuThreshold(Number.parseInt(savedCpu, 10));
    const savedMode = localStorage.getItem("cybershield_governor_mode") as any;
    if (savedMode) setGovernorMode(savedMode);
    const savedProcBudget = localStorage.getItem("cybershield_proc_budget");
    if (savedProcBudget) setProcessCpuBudget(Number.parseInt(savedProcBudget, 10));
    const savedMem = localStorage.getItem("cybershield_mem_threshold");
    if (savedMem) setMemThreshold(Number.parseInt(savedMem, 10));
    const savedConcurrency = localStorage.getItem("cybershield_scan_concurrency");
    if (savedConcurrency) setMaxConcurrentScans(Number.parseInt(savedConcurrency, 10));

    const fetchGov = async () => {
      try {
        const res = await fetch("/api/governor");
        if (res.ok) {
          const data = await res.json();
          setLiveGovernorStatus(data);
          if (data.mode && !savedMode) setGovernorMode(data.mode);
          if (data.cpuThreshold && !savedCpu) setCpuThreshold(data.cpuThreshold);
          if (data.processCpuBudget && !savedProcBudget) setProcessCpuBudget(data.processCpuBudget);
          if (data.memThreshold && !savedMem) setMemThreshold(data.memThreshold);
          if (data.maxConcurrentScans && !savedConcurrency) setMaxConcurrentScans(data.maxConcurrentScans);
        }
      } catch (_) {}
    };
    fetchGov();
    const interval = setInterval(fetchGov, 2500);
    return () => clearInterval(interval);
  }, []);

  const applyThemePatch = (patch: Partial<{ mode: ThemeMode; reducedMotion: boolean; performanceMode: GlassPerformanceMode }>) => {
    const cur = ThemeManager.getTheme();
    ThemeManager.applyTheme({
      ...cur,
      mode: patch.mode ?? themeMode,
      reducedMotion: patch.reducedMotion ?? reducedMotion,
      performanceMode: patch.performanceMode ?? performanceMode,
    });
  };

  const handleGovernorModeSelect = (nextMode: "NORMAL" | "BALANCED" | "LOW_RESOURCE") => {
    setGovernorMode(nextMode);
    if (nextMode === "LOW_RESOURCE" && performanceMode === "auto") {
      ThemeManager.syncGovernorLowResource(true);
    } else if (performanceMode === "auto") {
      ThemeManager.syncGovernorLowResource(false);
    }
  };

  const handleResetToDefaults = async () => {
    const defaultConf = ThemeManager.resetToDefault();
    setThemeMode(defaultConf.mode);
    setReducedMotion(false);
    setPerformanceMode("auto");
    setEntropyThreshold(7.5);
    setEbpfInterval(250);
    setCpuThreshold(70);
    setGovernorMode("NORMAL");
    setProcessCpuBudget(15);
    setMemThreshold(95);
    setMaxConcurrentScans(2);

    localStorage.setItem("cybershield_entropy_threshold", "7.5");
    localStorage.setItem("cybershield_ebpf_interval", "250");
    localStorage.setItem("cybershield_cpu_threshold", "70");
    localStorage.setItem("cybershield_governor_mode", "NORMAL");
    localStorage.setItem("cybershield_proc_budget", "15");
    localStorage.setItem("cybershield_mem_threshold", "95");
    localStorage.setItem("cybershield_scan_concurrency", "2");

    try {
      await fetch("/api/governor/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "NORMAL",
          cpuThreshold: 70,
          processCpuBudget: 15,
          memThreshold: 95,
          maxConcurrentScans: 2,
        }),
      });
    } catch (_) {}

    glassToast.info("Restored Default Preferences", "Light Glass & Normal Resource Governor active");
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("cybershield_entropy_threshold", entropyThreshold.toString());
    localStorage.setItem("cybershield_ebpf_interval", ebpfInterval.toString());
    localStorage.setItem("cybershield_cpu_threshold", cpuThreshold.toString());
    localStorage.setItem("cybershield_governor_mode", governorMode);
    localStorage.setItem("cybershield_proc_budget", processCpuBudget.toString());
    localStorage.setItem("cybershield_mem_threshold", memThreshold.toString());
    localStorage.setItem("cybershield_scan_concurrency", maxConcurrentScans.toString());

    try {
      await fetch("/api/governor/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: governorMode,
          cpuThreshold,
          processCpuBudget,
          memThreshold,
          maxConcurrentScans,
        }),
      });
    } catch (_) {}

    applyThemePatch({ mode: themeMode, reducedMotion, performanceMode });
    glassToast.success("Preferences Saved", "Theme, accessibility, and Resource Governor updated.");
  };

  return (
    <form onSubmit={handleSaveConfig} className="space-y-4">
      {/* Live Resource Governor Metric Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Governor Mode"
          value={liveGovernorStatus?.mode || governorMode}
          delta={liveGovernorStatus?.isThrottled ? "Throttling Active" : "Operating Normally"}
          deltaTone={liveGovernorStatus?.isThrottled ? "warn" : "healthy"}
          icon={<Gauge className="w-4 h-4" />}
        />
        <MetricCard
          label="System CPU Load"
          value={
            liveGovernorStatus?.systemCpuPercent !== undefined
              ? `${liveGovernorStatus.systemCpuPercent}%`
              : null
          }
          delta={`Threshold: ${cpuThreshold}%`}
          icon={<Cpu className="w-4 h-4" />}
        />
        <MetricCard
          label="CyberShield Process Budget"
          value={
            liveGovernorStatus?.processCpuPercent !== undefined
              ? `${liveGovernorStatus.processCpuPercent}%`
              : null
          }
          delta={`${liveGovernorStatus?.processMemMb ?? "—"} MB working set`}
          icon={<Activity className="w-4 h-4" />}
        />
        <MetricCard
          label="Active Concurrent Scans"
          value={`${liveGovernorStatus?.activeScans ?? 0} / ${maxConcurrentScans}`}
          delta={`Queue: ${liveGovernorStatus?.queuedScans ?? 0} waiting`}
          icon={<Sliders className="w-4 h-4" />}
        />
      </div>

      {/* Appearance & Accessibility (Theme, Reduced Motion, Blur Performance Mode) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <GlassCard
          title="Glassmorphism Theme & Accessibility"
          subtitle="Unified across every page in Light Glass or Dark Glass"
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Color Theme
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Light Glass (pastel mint/lavender/sky) or Dark Glass
                </div>
              </div>
              <SegmentedControl<ThemeMode>
                ariaLabel="Theme mode"
                value={themeMode}
                onChange={(m) => {
                  setThemeMode(m);
                  applyThemePatch({ mode: m });
                }}
                options={[
                  { id: "light", label: "Light Glass" },
                  { id: "dark", label: "Dark Glass" },
                  { id: "system", label: "System" },
                ]}
              />
            </div>

            <div
              className="pt-3 border-t flex flex-wrap items-center justify-between gap-3"
              style={{ borderColor: "var(--cs-border-subtle)" }}
            >
              <div>
                <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                  <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                  <span>Blur / Performance Mode</span>
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Auto disables backdrop-filter blur (`0px`) whenever Resource Governor enters LOW_RESOURCE
                </div>
              </div>
              <SegmentedControl<GlassPerformanceMode>
                ariaLabel="Blur performance mode"
                value={performanceMode}
                onChange={(pm) => {
                  setPerformanceMode(pm);
                  applyThemePatch({ performanceMode: pm });
                }}
                options={[
                  { id: "auto", label: "Auto (Governor)" },
                  { id: "glass", label: "Full Blur" },
                  { id: "low-resource", label: "Opaque (0px)" },
                ]}
              />
            </div>

            <label
              className="pt-3 border-t flex items-center justify-between gap-3 cursor-pointer"
              style={{ borderColor: "var(--cs-border-subtle)" }}
            >
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Reduced Motion
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  Disable spring animations and transitions across all glass surfaces
                </div>
              </div>
              <input
                type="checkbox"
                checked={reducedMotion}
                onChange={(e) => {
                  setReducedMotion(e.target.checked);
                  applyThemePatch({ reducedMotion: e.target.checked });
                }}
                className="w-4 h-4 accent-[#2F5BFF] cursor-pointer"
              />
            </label>
          </div>
        </GlassCard>

        {/* Resource Governor & Thresholds */}
        <GlassCard
          title="Resource Governor Policy"
          subtitle="Adaptive CPU/RAM throttling & scan concurrency limits"
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Governor Profile
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  LOW_RESOURCE reduces polling frequency and disables glass blur when in Auto mode
                </div>
              </div>
              <SegmentedControl<"NORMAL" | "BALANCED" | "LOW_RESOURCE">
                ariaLabel="Resource governor mode"
                value={governorMode}
                onChange={handleGovernorModeSelect}
                options={[
                  { id: "NORMAL", label: "Normal" },
                  { id: "BALANCED", label: "Balanced" },
                  { id: "LOW_RESOURCE", label: "Low Resource" },
                ]}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Host CPU Threshold</span>
                  <span className="font-mono font-bold">{cpuThreshold}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={95}
                  value={cpuThreshold}
                  onChange={(e) => setCpuThreshold(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Process CPU Soft Budget</span>
                  <span className="font-mono font-bold">{processCpuBudget}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={50}
                  value={processCpuBudget}
                  onChange={(e) => setProcessCpuBudget(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Memory Pressure Cap</span>
                  <span className="font-mono font-bold">{memThreshold}%</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={98}
                  value={memThreshold}
                  onChange={(e) => setMemThreshold(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between">
                  <span style={{ color: "var(--cs-text-secondary)" }}>Max Concurrent Scans</span>
                  <span className="font-mono font-bold">{maxConcurrentScans}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={4}
                  value={maxConcurrentScans}
                  onChange={(e) => setMaxConcurrentScans(Number(e.target.value))}
                  className="w-full accent-[#2F5BFF] cursor-pointer"
                />
              </label>
            </div>
          </div>
        </GlassCard>
      </div>

      {/* Save / Reset Footer Bar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
          <CheckCircle2 className="w-4 h-4" style={{ color: "var(--cs-healthy)" }} />
          <span>Settings persist locally via `localStorage` and Electron `governor:updatePreferences` IPC.</span>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton
            variant="secondary"
            size="md"
            onClick={handleResetToDefaults}
            icon={<RotateCcw className="w-3.5 h-3.5" />}
          >
            Reset Defaults
          </GlassButton>
          <GlassButton
            type="submit"
            variant="primary"
            size="md"
            icon={<Save className="w-3.5 h-3.5" />}
          >
            Save Settings
          </GlassButton>
        </div>
      </GlassCard>
    </form>
  );
};
