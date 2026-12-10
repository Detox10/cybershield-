"use client";

import React, { useState, useEffect } from "react";
import {
  Sliders,
  Save,
  CheckCircle2,
  Sun,
  Moon,
  Laptop,
  Palette,
  RotateCcw,
  Cpu,
  Gauge,
  Activity,
  Layers,
  AlertTriangle,
  Info,
  Clock,
  ShieldAlert,
  Zap,
} from "lucide-react";
import {
  ThemeManager,
  ThemeMode,
  AccentColor,
  GradientTheme,
  ACCENT_PALETTES,
  GRADIENT_THEMES,
} from "@/tokens/themeManager";

export const SettingsFlow: React.FC = () => {
  // Theme state
  const [themeMode, setThemeMode] = useState<ThemeMode>("dark");
  const [accentColor, setAccentColor] = useState<AccentColor>("amber");
  const [gradientTheme, setGradientTheme] = useState<GradientTheme>("cyber-aurora");

  // API credentials state
  const [vtApiKey, setVtApiKey] = useState("");
  const [geminiApiKey, setGeminiApiKey] = useState("");

  // Sensitivity parameters
  const [entropyThreshold, setEntropyThreshold] = useState(7.5);
  const [ebpfInterval, setEbpfInterval] = useState(250);
  
  // Resource Governor State
  const [governorMode, setGovernorMode] = useState<"NORMAL" | "BALANCED" | "LOW_RESOURCE">("NORMAL");
  const [cpuThreshold, setCpuThreshold] = useState(70);
  const [processCpuBudget, setProcessCpuBudget] = useState(15);
  const [memThreshold, setMemThreshold] = useState(95);
  const [maxConcurrentScans, setMaxConcurrentScans] = useState(2);
  const [liveGovernorStatus, setLiveGovernorStatus] = useState<any>(null);

  // Status banners
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);

  useEffect(() => {
    // Load stored theme configuration
    const currentTheme = ThemeManager.getTheme();
    setThemeMode(currentTheme.mode);
    setAccentColor(currentTheme.accent);
    setGradientTheme(currentTheme.gradient);

    // Load from local storage if existing
    setVtApiKey(localStorage.getItem("cybershield_vt_key") || "");
    setGeminiApiKey(localStorage.getItem("cybershield_gemini_key") || "");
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

    // Fetch live governor status and sync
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

  const handleThemeModeChange = (mode: ThemeMode) => {
    setThemeMode(mode);
    ThemeManager.applyTheme({
      mode,
      accent: accentColor,
      gradient: gradientTheme,
    });
  };

  const handleAccentChange = (accent: AccentColor) => {
    setAccentColor(accent);
    ThemeManager.applyTheme({
      mode: themeMode,
      accent,
      gradient: gradientTheme,
    });
  };

  const handleGradientChange = (gradient: GradientTheme) => {
    setGradientTheme(gradient);
    ThemeManager.applyTheme({
      mode: themeMode,
      accent: accentColor,
      gradient,
    });
  };

  const handleResetToDefaults = () => {
    const defaultConf = ThemeManager.resetToDefault();
    setThemeMode(defaultConf.mode);
    setAccentColor(defaultConf.accent);
    setGradientTheme(defaultConf.gradient);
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
      fetch("/api/governor/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "NORMAL",
          cpuThreshold: 70,
          processCpuBudget: 15,
          memThreshold: 95,
          maxConcurrentScans: 2
        })
      });
    } catch (_) {}

    setResetSuccess(true);
    setTimeout(() => setResetSuccess(false), 3500);
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("cybershield_entropy_threshold", entropyThreshold.toString());
    localStorage.setItem("cybershield_ebpf_interval", ebpfInterval.toString());
    localStorage.setItem("cybershield_cpu_threshold", cpuThreshold.toString());
    localStorage.setItem("cybershield_governor_mode", governorMode);
    localStorage.setItem("cybershield_proc_budget", processCpuBudget.toString());
    localStorage.setItem("cybershield_mem_threshold", memThreshold.toString());
    localStorage.setItem("cybershield_scan_concurrency", maxConcurrentScans.toString());

    try {
      fetch("/api/governor/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: governorMode,
          cpuThreshold,
          processCpuBudget,
          memThreshold,
          maxConcurrentScans
        })
      });
    } catch (_) {}

    ThemeManager.applyTheme({
      mode: themeMode,
      accent: accentColor,
      gradient: gradientTheme,
    });

    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  return (
    <div className="space-y-6 select-none" style={{ color: 'var(--cs-text-primary)' }}>
      {/* Header with Save & Reset buttons */}
      <div className="rounded-3xl p-6 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4" style={{ backgroundColor: 'var(--cs-bg-card)', border: '1px solid var(--cs-border)' }}>
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--cs-accent)' }} />
            <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--cs-text-primary)' }}>
              Defense Engine, Theme &amp; Integration Settings
            </h2>
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded" style={{ backgroundColor: 'var(--cs-accent-bg)', border: '1px solid var(--cs-accent)', color: 'var(--cs-accent)' }}>
              SENTINEL v2.4
            </span>
          </div>
          <p className="text-xs mt-1" style={{ color: 'var(--cs-text-muted)' }}>
            Customize appearance, light/dark themes, accent colors, and connect Google Gemini &amp; VirusTotal APIs.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleResetToDefaults}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer hover:opacity-80"
            style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)', color: 'var(--cs-text-secondary)' }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Defaults</span>
          </button>

          {savedSuccess && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-950/80 border border-emerald-700 text-emerald-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              <span>Config Saved</span>
            </div>
          )}

          {resetSuccess && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-950/80 border border-amber-700 text-amber-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              <span>Restored Defaults</span>
            </div>
          )}
        </div>
      </div>

      <form onSubmit={handleSaveConfig} className="space-y-6">
        {/* 1. Appearance, Light/Dark Theme & Color Swatches */}
        <div className="rounded-3xl p-6 shadow-xl space-y-6" style={{ backgroundColor: 'var(--cs-bg-card)', border: '1px solid var(--cs-border)' }}>
          <div className="flex items-center justify-between pb-3" style={{ borderBottom: '1px solid var(--cs-border)' }}>
            <div className="flex items-center gap-2 text-xs font-bold uppercase font-mono tracking-wider" style={{ color: 'var(--cs-text-primary)' }}>
              <Palette className="w-4 h-4" style={{ color: 'var(--cs-accent)' }} />
              <span>Appearance, Theme Mode &amp; Color Accent</span>
            </div>
            <span className="text-[10px] font-mono" style={{ color: 'var(--cs-text-muted)' }}>
              Live Real-Time Reactive
            </span>
          </div>

          {/* Theme Mode Selector (Dark, Light, System) */}
          <div className="space-y-3">
            <span className="text-xs font-semibold" style={{ color: 'var(--cs-text-secondary)' }}>Application Canvas Mode</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <button
                type="button"
                onClick={() => handleThemeModeChange("dark")}
                className="p-4 rounded-2xl transition-all cursor-pointer flex items-center gap-3 text-left w-full"
                style={{
                  backgroundColor: themeMode === "dark" ? 'var(--cs-bg-hover)' : 'var(--cs-bg-surface)',
                  border: themeMode === "dark" ? '2px solid var(--cs-accent)' : '1px solid var(--cs-border)',
                  boxShadow: themeMode === "dark" ? '0 0 15px var(--cs-accent-glow)' : 'none',
                }}
              >
                <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--cs-border)', color: 'var(--cs-accent)' }}>
                  <Moon className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>Dark Obsidian</div>
                  <div className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>Deep luxury glassmorphism</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleThemeModeChange("light")}
                className="p-4 rounded-2xl transition-all cursor-pointer flex items-center gap-3 text-left w-full"
                style={{
                  backgroundColor: themeMode === "light" ? 'var(--cs-bg-hover)' : 'var(--cs-bg-surface)',
                  border: themeMode === "light" ? '2px solid var(--cs-accent)' : '1px solid var(--cs-border)',
                  boxShadow: themeMode === "light" ? '0 0 15px var(--cs-accent-glow)' : 'none',
                }}
              >
                <div className="p-2.5 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-500">
                  <Sun className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>Light Enterprise</div>
                  <div className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>Ultra-crisp off-white canvas</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleThemeModeChange("system")}
                className="p-4 rounded-2xl transition-all cursor-pointer flex items-center gap-3 text-left w-full"
                style={{
                  backgroundColor: themeMode === "system" ? 'var(--cs-bg-hover)' : 'var(--cs-bg-surface)',
                  border: themeMode === "system" ? '2px solid var(--cs-accent)' : '1px solid var(--cs-border)',
                  boxShadow: themeMode === "system" ? '0 0 15px var(--cs-accent-glow)' : 'none',
                }}
              >
                <div className="p-2.5 rounded-xl bg-sky-500/20 border border-sky-500/30 text-sky-400">
                  <Laptop className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>System Auto</div>
                  <div className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>Synchronize with OS</div>
                </div>
              </button>
            </div>
          </div>

          {/* Accent Color Palette Switcher */}
          <div className="space-y-3">
            <span className="text-xs font-semibold" style={{ color: 'var(--cs-text-secondary)' }}>Accent Color Swatch</span>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {(Object.keys(ACCENT_PALETTES) as AccentColor[]).map((key) => {
                const item = ACCENT_PALETTES[key];
                const isSelected = accentColor === key;
                return (
                  <button
                    type="button"
                    key={key}
                    onClick={() => handleAccentChange(key)}
                    className="p-3 rounded-2xl transition-all cursor-pointer flex flex-col items-center gap-2"
                    style={{
                      backgroundColor: isSelected ? 'var(--cs-bg-hover)' : 'var(--cs-bg-surface)',
                      border: isSelected ? `2px solid ${item.hex}` : '1px solid var(--cs-border)',
                      boxShadow: isSelected ? `0 0 12px ${item.glow}` : 'none',
                      transform: isSelected ? 'scale(1.05)' : 'scale(1)',
                    }}
                  >
                    <div
                      className="w-6 h-6 rounded-full border border-white/20 shadow-md"
                      style={{ backgroundColor: item.hex }}
                    />
                    <span className="text-[11px] font-bold text-center" style={{ color: 'var(--cs-text-secondary)' }}>
                      {item.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Gradient Theme Switcher */}
          <div className="space-y-3">
            <span className="text-xs font-semibold" style={{ color: 'var(--cs-text-secondary)' }}>Dynamic Aurora Gradient Theme</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(Object.keys(GRADIENT_THEMES) as GradientTheme[]).map((key) => {
                const item = GRADIENT_THEMES[key];
                const isSelected = gradientTheme === key;
                return (
                  <button
                    type="button"
                    key={key}
                    onClick={() => handleGradientChange(key)}
                    className="p-3.5 rounded-2xl transition-all cursor-pointer space-y-2 w-full text-left"
                    style={{
                      backgroundColor: isSelected ? 'var(--cs-bg-hover)' : 'var(--cs-bg-surface)',
                      border: isSelected ? '2px solid var(--cs-border-strong)' : '1px solid var(--cs-border)',
                      boxShadow: isSelected ? '0 4px 12px rgba(0,0,0,0.15)' : 'none',
                    }}
                  >
                    <div
                      className="w-full h-3 rounded-full shadow-inner"
                      style={{ background: item.css }}
                    />
                    <div className="text-[11px] font-bold" style={{ color: 'var(--cs-text-primary)' }}>{item.name}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 2. Resource Management & System Governor */}
        <div className="rounded-3xl p-6 shadow-xl space-y-6" style={{ backgroundColor: 'var(--cs-bg-card)', border: '1px solid var(--cs-border)' }}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 gap-2" style={{ borderBottom: '1px solid var(--cs-border)' }}>
            <div className="flex items-center gap-2 text-xs font-bold uppercase font-mono tracking-wider" style={{ color: 'var(--cs-text-primary)' }}>
              <Cpu className="w-4 h-4" style={{ color: 'var(--cs-accent)' }} />
              <span>Resource Management &amp; System Governor</span>
            </div>
            {/* Live Governor Status Indicator */}
            <div className="flex items-center gap-2">
              {liveGovernorStatus?.isThrottled ? (
                <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold font-mono bg-amber-500/10 text-amber-400 border border-amber-500/30 animate-pulse">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  THROTTLED (ACTIVE RECOVERY)
                </span>
              ) : (
                <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold font-mono bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  GOVERNOR: OPTIMAL
                </span>
              )}
            </div>
          </div>

          {/* Real-time Telemetry Comparison Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <span className="text-[10px] uppercase font-mono font-bold" style={{ color: 'var(--cs-text-muted)' }}>Total Host CPU</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className="text-xl font-bold font-mono" style={{ color: (liveGovernorStatus?.systemCpuPercent || 0) > cpuThreshold ? '#F87171' : 'var(--cs-text-primary)' }}>
                  {liveGovernorStatus?.systemCpuPercent ?? '--'}%
                </span>
                <span className="text-[10px] text-gray-500">/ {cpuThreshold}%</span>
              </div>
            </div>

            <div className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <span className="text-[10px] uppercase font-mono font-bold" style={{ color: 'var(--cs-text-muted)' }}>CyberShield App CPU</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className="text-xl font-bold font-mono text-cyan-400">
                  {liveGovernorStatus?.processCpuPercent ?? '--'}%
                </span>
                <span className="text-[10px] text-gray-500">/ {processCpuBudget}%</span>
              </div>
            </div>

            <div className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <span className="text-[10px] uppercase font-mono font-bold" style={{ color: 'var(--cs-text-muted)' }}>CyberShield App RAM</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className="text-xl font-bold font-mono text-purple-400">
                  {liveGovernorStatus?.processMemMb ?? '--'} MB
                </span>
                <span className="text-[10px] text-gray-500">({liveGovernorStatus?.processTreeCount ?? 1} proc)</span>
              </div>
            </div>

            <div className="p-3 rounded-2xl" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <span className="text-[10px] uppercase font-mono font-bold" style={{ color: 'var(--cs-text-muted)' }}>Host RAM Pressure</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className="text-xl font-bold font-mono" style={{ color: (liveGovernorStatus?.systemMemPercent || 0) > memThreshold ? '#F87171' : 'var(--cs-text-primary)' }}>
                  {liveGovernorStatus?.systemMemPercent ?? '--'}%
                </span>
                <span className="text-[10px] text-gray-500">/ {memThreshold}%</span>
              </div>
            </div>
          </div>

          {/* Active Throttle Notice if throttled */}
          {liveGovernorStatus?.isThrottled && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-amber-200">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-bold text-amber-300">Governor Self-Throttling Engaged</div>
                <div>{liveGovernorStatus?.throttleReason}</div>
                <div className="text-[11px] text-amber-400/80 font-mono">
                  Telemetry sampling intervals increased. Non-critical background scans &amp; mailbox synchronization paused. Hysteresis will disengage throttling once host CPU stabilizes below {Math.max(20, cpuThreshold - 5)}% for 3 cycles.
                </div>
              </div>
            </div>
          )}

          {/* Explanation Callout */}
          <div className="p-4 rounded-2xl flex items-start gap-3 text-xs" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
            <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--cs-accent)' }} />
            <div className="space-y-1" style={{ color: 'var(--cs-text-secondary)' }}>
              <span className="font-bold" style={{ color: 'var(--cs-text-primary)' }}>System CPU vs. CyberShield CPU Utilization</span>
              <p>
                <strong>Total Host CPU</strong> measures overall Windows utilization across all running programs and background services.
                <strong> CyberShield App CPU</strong> is measured separately across the entire Electron process tree (main process, GPU acceleration, renderers, and background workers).
                CyberShield respects your PC by automatically backing off when overall system load spikes.
              </p>
            </div>
          </div>

          {/* Operating Mode Selector */}
          <div className="space-y-3">
            <span className="text-xs font-semibold" style={{ color: 'var(--cs-text-secondary)' }}>Resource Governor Profile</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  id: "NORMAL",
                  title: "Normal Mode",
                  desc: "Optimal 2s telemetry, full scan concurrency, standard background sync.",
                  icon: Activity
                },
                {
                  id: "BALANCED",
                  title: "Balanced Mode",
                  desc: "Adaptive 3-6s intervals, scan concurrency capped at 2, moderate CPU backoff.",
                  icon: Gauge
                },
                {
                  id: "LOW_RESOURCE",
                  title: "Low Resource Mode",
                  desc: "Lightweight 5-8s intervals, single scan queue, pauses non-critical background jobs.",
                  icon: Zap
                }
              ].map((m) => {
                const isSelected = governorMode === m.id;
                const IconComponent = m.icon;
                return (
                  <button
                    type="button"
                    key={m.id}
                    onClick={() => setGovernorMode(m.id as any)}
                    className="p-4 rounded-2xl transition-all cursor-pointer text-left space-y-2"
                    style={{
                      backgroundColor: isSelected ? 'var(--cs-bg-hover)' : 'var(--cs-bg-surface)',
                      border: isSelected ? '2px solid var(--cs-accent)' : '1px solid var(--cs-border)',
                      boxShadow: isSelected ? '0 0 15px var(--cs-accent-bg)' : 'none',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <IconComponent className="w-4 h-4" style={{ color: isSelected ? 'var(--cs-accent)' : 'var(--cs-text-muted)' }} />
                        <span className="text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>{m.title}</span>
                      </div>
                      {isSelected && <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--cs-accent)' }} />}
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--cs-text-muted)' }}>{m.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sliders and Selectors Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Host CPU Threshold */}
            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>Host CPU Threshold</span>
                <span className="font-mono text-emerald-400">{cpuThreshold}%</span>
              </div>
              <input
                type="range"
                min="30"
                max="90"
                step="5"
                value={cpuThreshold}
                onChange={(e) => setCpuThreshold(Number.parseInt(e.target.value, 10))}
                className="w-full accent-emerald-400 cursor-pointer"
              />
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Sustained Windows host load exceeding this limit triggers self-throttling.
              </p>
            </div>

            {/* 2. Soft Process CPU Budget */}
            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>App Soft CPU Budget</span>
                <span className="font-mono text-cyan-400">{processCpuBudget}%</span>
              </div>
              <input
                type="range"
                min="5"
                max="40"
                step="1"
                value={processCpuBudget}
                onChange={(e) => setProcessCpuBudget(Number.parseInt(e.target.value, 10))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Target soft budget: applies internal backpressure and limits queue concurrency (heuristic soft target).
              </p>
            </div>

            {/* 3. Host Memory Pressure Threshold */}
            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>Host RAM Pressure</span>
                <span className="font-mono text-purple-400">{memThreshold}%</span>
              </div>
              <input
                type="range"
                min="70"
                max="98"
                step="1"
                value={memThreshold}
                onChange={(e) => setMemThreshold(Number.parseInt(e.target.value, 10))}
                className="w-full accent-purple-400 cursor-pointer"
              />
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Safeguards Windows against memory starvation by pausing heavy caches.
              </p>
            </div>

            {/* 4. Scan Concurrency */}
            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>Scan Concurrency</span>
                <span className="font-mono text-amber-400">{maxConcurrentScans} Thread{maxConcurrentScans > 1 ? 's' : ''}</span>
              </div>
              <select
                value={maxConcurrentScans}
                onChange={(e) => setMaxConcurrentScans(Number.parseInt(e.target.value, 10))}
                className="w-full px-3 py-2 rounded-xl text-xs font-bold cursor-pointer"
                style={{ backgroundColor: 'var(--cs-bg-card)', border: '1px solid var(--cs-border)', color: 'var(--cs-text-primary)' }}
              >
                <option value={1}>1 Worker (Conservative)</option>
                <option value={2}>2 Workers (Standard)</option>
                <option value={3}>3 Workers (High Performance)</option>
                <option value={4}>4 Workers (Maximum Speed)</option>
              </select>
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Max concurrent file sha256 &amp; entropy checks. Drops to 1 when throttled.
              </p>
            </div>
          </div>

          {/* Sampling Intervals Table */}
          <div className="p-4 rounded-2xl space-y-2" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
            <div className="flex items-center justify-between text-xs font-mono font-bold" style={{ color: 'var(--cs-text-primary)' }}>
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" style={{ color: 'var(--cs-accent)' }} />
                Dynamic Telemetry Dispatch Schedule
              </span>
              <span className="text-[10px] text-gray-500 font-mono">
                {liveGovernorStatus?.isThrottled ? 'Throttled Rates Active' : 'Standard Baseline Rates'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
              <div className="p-2 rounded-lg bg-black/20">
                <span className="text-gray-400 block text-[10px]">CPU &amp; RAM</span>
                <span className="font-bold text-emerald-400">{liveGovernorStatus?.samplingIntervals?.cpuRam ? liveGovernorStatus.samplingIntervals.cpuRam / 1000 : 2}s interval</span>
              </div>
              <div className="p-2 rounded-lg bg-black/20">
                <span className="text-gray-400 block text-[10px]">Storage Volumes</span>
                <span className="font-bold text-sky-400">{liveGovernorStatus?.samplingIntervals?.disk ? liveGovernorStatus.samplingIntervals.disk / 1000 : 10}s interval</span>
              </div>
              <div className="p-2 rounded-lg bg-black/20">
                <span className="text-gray-400 block text-[10px]">Process Snapshot</span>
                <span className="font-bold text-indigo-400">{liveGovernorStatus?.samplingIntervals?.processes ? liveGovernorStatus.samplingIntervals.processes / 1000 : 8}s interval</span>
              </div>
              <div className="p-2 rounded-lg bg-black/20">
                <span className="text-gray-400 block text-[10px]">Network Ports</span>
                <span className="font-bold text-amber-400">{liveGovernorStatus?.samplingIntervals?.network ? liveGovernorStatus.samplingIntervals.network / 1000 : 6}s interval</span>
              </div>
            </div>
          </div>
        </div>

        {/* 3. Advanced Heuristics */}
        <div className="rounded-3xl p-6 shadow-xl space-y-6" style={{ backgroundColor: 'var(--cs-bg-card)', border: '1px solid var(--cs-border)' }}>
          <div className="flex items-center justify-between pb-3" style={{ borderBottom: '1px solid var(--cs-border)' }}>
            <div className="flex items-center gap-2 text-xs font-bold uppercase font-mono tracking-wider" style={{ color: 'var(--cs-text-primary)' }}>
              <Sliders className="w-4 h-4" style={{ color: 'var(--cs-accent)' }} />
              <span>Advanced Heuristics &amp; Engine Parameters</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>Entropy Auto-Quarantine Trigger</span>
                <span className="font-mono" style={{ color: 'var(--cs-accent)' }}>{entropyThreshold} / 8.0</span>
              </div>
              <input
                type="range"
                min="6.0"
                max="8.0"
                step="0.1"
                value={entropyThreshold}
                onChange={(e) => setEntropyThreshold(Number.parseFloat(e.target.value))}
                className="w-full accent-[#FF7A00] cursor-pointer"
              />
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Binaries exceeding this Shannon entropy threshold automatically trigger microVM sandbox isolation.
              </p>
            </div>

            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>eBPF Telemetry Stream Frequency</span>
                <span className="font-mono text-sky-400">{ebpfInterval} ms</span>
              </div>
              <input
                type="range"
                min="100"
                max="1000"
                step="50"
                value={ebpfInterval}
                onChange={(e) => setEbpfInterval(Number.parseInt(e.target.value, 10))}
                className="w-full accent-sky-400 cursor-pointer"
              />
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Sampling frequency for ring-0 syscall interception and volumetric packet buffers.
              </p>
            </div>

            <div className="p-4 rounded-2xl space-y-3" style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)' }}>
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: 'var(--cs-text-primary)' }}>
                <span>Resource Governor CPU Threshold</span>
                <span className="font-mono text-emerald-400">{cpuThreshold}%</span>
              </div>
              <input
                type="range"
                min="40"
                max="90"
                step="5"
                value={cpuThreshold}
                onChange={(e) => setCpuThreshold(Number.parseInt(e.target.value, 10))}
                className="w-full accent-emerald-400 cursor-pointer"
              />
              <p className="text-[10px]" style={{ color: 'var(--cs-text-muted)' }}>
                Sustained host CPU utilization above this threshold triggers telemetry backpressure and throttles non-essential background collectors.
              </p>
            </div>
          </div>

          {/* Action Row */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2" style={{ borderTop: '1px solid var(--cs-border)' }}>
            <button
              type="submit"
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-white text-xs font-bold shadow-lg transition-all cursor-pointer hover:opacity-90"
              style={{ backgroundColor: 'var(--cs-accent)' }}
            >
              <Save className="w-4 h-4" />
              <span>Save &amp; Apply All Settings</span>
            </button>

            <button
              type="button"
              onClick={handleResetToDefaults}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs font-semibold transition-all cursor-pointer hover:opacity-80"
              style={{ backgroundColor: 'var(--cs-bg-surface)', border: '1px solid var(--cs-border)', color: 'var(--cs-text-secondary)' }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Default System Baseline</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
export default SettingsFlow;
