"use client";

export type ThemeMode = "dark" | "light" | "system";
export type AccentColor = "amber" | "cyan" | "emerald" | "indigo" | "crimson";
export type GradientTheme =
  | "cyber-aurora"
  | "solar-flare"
  | "neon-cyber"
  | "deep-space"
  | "emerald-pulse";
export type GlassPerformanceMode = "auto" | "glass" | "low-resource";

export interface ThemeConfig {
  mode: ThemeMode;
  accent: AccentColor;
  gradient: GradientTheme;
  reducedMotion?: boolean;
  performanceMode?: GlassPerformanceMode;
}

export const DEFAULT_THEME: ThemeConfig = {
  mode: "light",
  accent: "indigo",
  gradient: "deep-space",
  reducedMotion: false,
  performanceMode: "auto",
};

export const ACCENT_PALETTES: Record<
  AccentColor,
  { name: string; hex: string; lightBg: string; border: string; glow: string }
> = {
  indigo: {
    name: "Royal Blue (Reference)",
    hex: "#2F5BFF",
    lightBg: "rgba(47, 91, 255, 0.12)",
    border: "#2F5BFF",
    glow: "rgba(47, 91, 255, 0.38)",
  },
  amber: {
    name: "Cyber Amber",
    hex: "#F59E0B",
    lightBg: "rgba(245, 158, 11, 0.12)",
    border: "#F59E0B",
    glow: "rgba(245, 158, 11, 0.35)",
  },
  cyan: {
    name: "Electric Cyan",
    hex: "#06B6D4",
    lightBg: "rgba(6, 182, 212, 0.12)",
    border: "#06B6D4",
    glow: "rgba(6, 182, 212, 0.35)",
  },
  emerald: {
    name: "Emerald",
    hex: "#10B981",
    lightBg: "rgba(16, 185, 129, 0.12)",
    border: "#10B981",
    glow: "rgba(16, 185, 129, 0.35)",
  },
  crimson: {
    name: "Crimson Sentinel",
    hex: "#EF4444",
    lightBg: "rgba(239, 68, 68, 0.12)",
    border: "#EF4444",
    glow: "rgba(239, 68, 68, 0.35)",
  },
};

export const GRADIENT_THEMES: Record<
  GradientTheme,
  { name: string; css: string; preview: string }
> = {
  "deep-space": {
    name: "Pastel Glass (Mint / Lavender / Sky)",
    css: "linear-gradient(135deg, #EAF6F3 0%, #F1EEFB 50%, #EEF2FB 100%)",
    preview: "from-[#EAF6F3] via-[#F1EEFB] to-[#EEF2FB]",
  },
  "cyber-aurora": {
    name: "Aurora Soft",
    css: "linear-gradient(135deg, #E0F2FE 0%, #F3E8FF 50%, #DCFCE7 100%)",
    preview: "from-[#E0F2FE] via-[#F3E8FF] to-[#DCFCE7]",
  },
  "solar-flare": {
    name: "Warm Daylight",
    css: "linear-gradient(135deg, #FFF7ED 0%, #F1EEFB 50%, #EEF2FB 100%)",
    preview: "from-[#FFF7ED] via-[#F1EEFB] to-[#EEF2FB]",
  },
  "neon-cyber": {
    name: "Ocean Breeze",
    css: "linear-gradient(135deg, #ECFEFF 0%, #EEF2FF 50%, #F0FDF4 100%)",
    preview: "from-[#ECFEFF] via-[#EEF2FF] to-[#F0FDF4]",
  },
  "emerald-pulse": {
    name: "Mint Pulse",
    css: "linear-gradient(135deg, #ECFDF5 0%, #EEF2FB 50%, #F5F3FF 100%)",
    preview: "from-[#ECFDF5] via-[#EEF2FB] to-[#F5F3FF]",
  },
};

export class ThemeManager {
  private static readonly STORAGE_KEY = "cybershield_theme_config";

  static getTheme(): ThemeConfig {
    if (typeof window === "undefined") return DEFAULT_THEME;
    try {
      const stored = localStorage.getItem(this.STORAGE_KEY);
      if (stored) {
        return { ...DEFAULT_THEME, ...JSON.parse(stored) };
      }
    } catch (e) {
      console.warn("Error reading theme config:", e);
    }
    return DEFAULT_THEME;
  }

  static syncGovernorLowResource(isLowResourceGovernor: boolean) {
    if (typeof window === "undefined") return;
    const cfg = this.getTheme();
    if ((cfg.performanceMode || "auto") === "auto") {
      document.documentElement.dataset.lowResource = isLowResourceGovernor ? "true" : "false";
    }
  }

  static applyTheme(config: ThemeConfig) {
    if (typeof window === "undefined") return;

    const merged: ThemeConfig = { ...DEFAULT_THEME, ...config };
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(merged));

    let effectiveMode: "light" | "dark" = "light";
    if (merged.mode === "dark") {
      effectiveMode = "dark";
    } else if (merged.mode === "system") {
      effectiveMode = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }

    const root = document.documentElement;
    root.dataset.theme = effectiveMode;

    if (effectiveMode === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
    }

    const perf = merged.performanceMode || "auto";
    if (perf === "low-resource") {
      root.dataset.lowResource = "true";
    } else if (perf === "glass") {
      root.dataset.lowResource = "false";
    } else if (!root.dataset.lowResource) {
      root.dataset.lowResource = "false";
    }

    root.dataset.reducedMotion = merged.reducedMotion ? "true" : "false";

    window.dispatchEvent(new CustomEvent("cybershield_theme_changed", { detail: merged }));
  }

  static resetToDefault(): ThemeConfig {
    if (typeof window !== "undefined") {
      localStorage.removeItem(this.STORAGE_KEY);
    }
    this.applyTheme(DEFAULT_THEME);
    return DEFAULT_THEME;
  }
}
