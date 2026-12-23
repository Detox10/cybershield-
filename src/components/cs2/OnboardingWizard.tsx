"use client";

import React, { useState } from "react";
import { ShieldCheck, CheckCircle2, ArrowRight, Sparkles, Lock, Gauge } from "lucide-react";
import { GlassButton, GlassCard, StatusPill } from "@/components/glass";

export interface OnboardingWizardProps {
  open: boolean;
  onComplete: (prefs?: { governorMode: string; notifyDesktop: boolean; weeklyReportEnabled: boolean }) => void;
  onRunInitialCheck: () => Promise<void>;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  open,
  onComplete,
  onRunInitialCheck,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const [governorMode, setGovernorMode] = useState<"LOW_RESOURCE" | "BALANCED" | "NORMAL">("BALANCED");
  const [notifyDesktop, setNotifyDesktop] = useState(true);
  const [weeklyReportEnabled, setWeeklyReportEnabled] = useState(false);

  if (!open) return null;

  const handleRunCheck = async () => {
    setChecking(true);
    try {
      await onRunInitialCheck();
      setChecked(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="CyberShield First-Run Onboarding"
    >
      <GlassCard variant="elevated" padding="lg" className="w-full max-w-lg space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              className="w-9 h-9 rounded-2xl flex items-center justify-center text-white"
              style={{ backgroundColor: "var(--cs-accent)" }}
            >
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold" style={{ color: "var(--cs-text-primary)" }}>
                Welcome to CyberShield v1.1
              </h2>
              <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Step {step} of 3 &bull; Offline-First Endpoint Defense &amp; Remote Support
              </p>
            </div>
          </div>
          <StatusPill tone="accent" label="First-Run Setup" />
        </div>

        {step === 1 && (
          <div className="space-y-3 text-xs">
            <p style={{ color: "var(--cs-text-secondary)" }}>
              CyberShield inspects your local Windows posture, executable PE/Authenticode signatures, network connections, Event Logs, and emails <strong>100% locally</strong> in SQLite with zero telemetry upload.
            </p>
            <div className="p-3.5 rounded-2xl cs-glass-subtle space-y-2">
              <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                <Lock className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
                <span>Default Consent Guarantees</span>
              </div>
              <ul className="space-y-1 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                <li>• LAN Fleet Receiver &amp; Compute Pool start <strong>OFF</strong> until you opt in.</li>
                <li>• Attended Remote Support requires explicit consent + screen selection.</li>
                <li>• Press <kbd className="font-mono px-1 rounded bg-black/10">Ctrl+K</kbd> to search everywhere or <kbd className="font-mono px-1 rounded bg-black/10">Ctrl+/</kbd> for shortcuts.</li>
              </ul>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3 text-xs">
            <p style={{ color: "var(--cs-text-secondary)" }}>
              Run a quick baseline check across Windows Defender, Windows Firewall, and UEFI Secure Boot to establish your initial security score.
            </p>
            <div className="p-4 rounded-2xl cs-glass-subtle flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Baseline Posture Scan
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  {checked ? "Initial posture verified and recorded." : "Ready to verify Defender, Firewall & Secure Boot."}
                </div>
              </div>
              <GlassButton
                variant={checked ? "secondary" : "primary"}
                size="sm"
                loading={checking}
                onClick={handleRunCheck}
                icon={checked ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              >
                {checked ? "Verified" : "Run Check"}
              </GlassButton>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3 text-xs">
            <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
              <Gauge className="w-3.5 h-3.5" style={{ color: "var(--cs-accent)" }} />
              <span>Performance &amp; Alert Preferences (Saved in SQLite)</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["LOW_RESOURCE", "BALANCED", "NORMAL"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setGovernorMode(m)}
                  className="p-2.5 rounded-xl cs-glass-subtle text-left cursor-pointer border transition-all"
                  style={{
                    borderColor: governorMode === m ? "var(--cs-accent)" : "transparent",
                    backgroundColor: governorMode === m ? "var(--cs-accent-bg)" : undefined,
                  }}
                >
                  <div className="text-[11px] font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    {m === "LOW_RESOURCE" ? "LOW RESOURCE" : m}
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                    {m === "LOW_RESOURCE" ? "Quiet battery mode" : m === "BALANCED" ? "Recommended" : "Full polling"}
                  </div>
                </button>
              ))}
            </div>
            <label className="flex items-center justify-between p-2.5 rounded-xl cs-glass-subtle cursor-pointer">
              <span style={{ color: "var(--cs-text-primary)" }}>Desktop notifications for critical security alerts</span>
              <input
                type="checkbox"
                checked={notifyDesktop}
                onChange={(e) => setNotifyDesktop(e.target.checked)}
                className="accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between p-2.5 rounded-xl cs-glass-subtle cursor-pointer">
              <span style={{ color: "var(--cs-text-primary)" }}>Auto-generate weekly offline PDF security report</span>
              <input
                type="checkbox"
                checked={weeklyReportEnabled}
                onChange={(e) => setWeeklyReportEnabled(e.target.checked)}
                className="accent-blue-600"
              />
            </label>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
          <button
            type="button"
            onClick={() => onComplete()}
            className="text-xs font-medium hover:underline cursor-pointer"
            style={{ color: "var(--cs-text-muted)" }}
          >
            Skip setup
          </button>

          <div className="flex items-center gap-2">
            {step > 1 && (
              <GlassButton variant="secondary" size="sm" onClick={() => setStep((s) => (s === 3 ? 2 : 1))}>
                Back
              </GlassButton>
            )}
            {step < 3 ? (
              <GlassButton
                variant="primary"
                size="sm"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                icon={<ArrowRight className="w-3.5 h-3.5" />}
              >
                Next
              </GlassButton>
            ) : (
              <GlassButton
                variant="primary"
                size="sm"
                onClick={() => onComplete({ governorMode, notifyDesktop, weeklyReportEnabled })}
              >
                Enter CyberShield
              </GlassButton>
            )}
          </div>
        </div>
      </GlassCard>
    </div>
  );
};
