"use client";

import React, { useEffect, useState } from "react";
import { ShieldAlert, Terminal, Lock, Monitor } from "lucide-react";
import { AppShell } from "@/components/cs2/AppShell";

export default function CyberShieldApp() {
  const [runtimeState, setRuntimeState] = useState<"CHECKING" | "ELECTRON" | "BROWSER_ONLY">("CHECKING");

  useEffect(() => {
    const hasBridge = typeof window !== "undefined" && Boolean((window as any).cybershield);
    setRuntimeState(hasBridge ? "ELECTRON" : "BROWSER_ONLY");
  }, []);

  if (runtimeState === "CHECKING") {
    return null;
  }

  if (runtimeState === "BROWSER_ONLY") {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <div
          className="w-full max-w-xl cs-glass-elevated rounded-3xl p-8 space-y-6 border"
          style={{ borderColor: "var(--cs-border-strong)" }}
        >
          <div className="flex items-start gap-4">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
            >
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <span
                className="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full"
                style={{ backgroundColor: "var(--cs-warn-bg)", color: "var(--cs-warn-text)" }}
              >
                Desktop Runtime Required
              </span>
              <h1 className="text-xl font-bold tracking-tight" style={{ color: "var(--cs-text-primary)" }}>
                CyberShield needs the desktop app for system access
              </h1>
            </div>
          </div>

          <p className="text-sm leading-relaxed" style={{ color: "var(--cs-text-secondary)" }}>
            You are viewing the static renderer interface inside a standard web browser. Host telemetry, Windows Defender diagnostics, local PE/YARA scanning, SQLite persistence, OS keychain secrets, and firewall remediation cannot execute inside a browser tab.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl cs-glass-subtle space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                <Monitor className="w-4 h-4" style={{ color: "var(--cs-accent)" }} />
                <span>Packaged Desktop App</span>
              </div>
              <p style={{ color: "var(--cs-text-muted)" }}>
                Launch <strong>CyberShield Command Center</strong> from the Windows Start Menu or run <code className="font-mono">CyberShield Setup</code>.
              </p>
            </div>
            <div className="p-3.5 rounded-2xl cs-glass-subtle space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                <Terminal className="w-4 h-4" style={{ color: "var(--cs-accent)" }} />
                <span>Developer Launch</span>
              </div>
              <p className="font-mono text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                npm run build; npx electron .
              </p>
            </div>
          </div>

          <div
            className="p-3 rounded-2xl flex items-center gap-2 text-xs"
            style={{ backgroundColor: "var(--cs-glass-subtle)", color: "var(--cs-text-muted)" }}
          >
            <Lock className="w-4 h-4 shrink-0" style={{ color: "var(--cs-accent)" }} />
            <span>
              Zero simulated telemetry or fallback mock data is served outside the authenticated Electron <code className="font-mono">app://-/</code> IPC bridge.
            </span>
          </div>
        </div>
      </main>
    );
  }

  return <AppShell />;
}
