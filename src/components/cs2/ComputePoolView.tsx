"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Cpu,
  OctagonAlert,
  Play,
  Pause,
  ShieldCheck,
  AlertTriangle,
  ZapOff,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Layers,
  FolderOpen,
  RotateCcw,
  Ban,
  BatteryCharging,
  CalendarClock,
} from "lucide-react";
import {
  ComputePoolStatePayload,
  ComputePoolStatus,
  ComputeWorkloadType,
} from "./types";

const SAMPLE_SHA256_LINES = [
  "cybershield-telemetry-snapshot-v2",
  "audit-log-entry-001",
  "zero-dependency-companion-agent",
].join("\n");

const SAMPLE_ENTROPY_LINES = [
  "normal-readable-ascii-configuration-text-line",
  "a9f3e7b1c4d8f0291e6b5a4c8d7f2310a5e9c8d7b6f4e3d2c1a0f9e8d7c6b5a4",
].join("\n");

const SAMPLE_LOG_LINES = [
  "2026-12-11T10:12:01Z sshd[1422]: Failed password for invalid user admin from 198.51.100.44 port 55211",
  "2026-12-11T10:13:45Z nginx[80]: GET /health HTTP/1.1 200 OK",
  "2026-12-11T10:14:09Z endpoint[401]: powershell.exe -NoP -W Hidden -EncodedCommand UABvAHcAZQByAFMAaABlAGwAbAA=",
].join("\n");

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const POOL_STATUS_STYLES: Record<ComputePoolStatus, string> = {
  DISABLED: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20",
  PAUSED: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25",
  THROTTLED: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25",
  COMPUTING: "bg-[#2F5BFF]/10 text-[#2F5BFF] border-[#2F5BFF]/25",
  READY: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
};

export const ComputePoolView: React.FC = () => {
  const [poolState, setPoolState] = useState<ComputePoolStatePayload | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Batch submission form
  const [workloadType, setWorkloadType] = useState<ComputeWorkloadType>("SHA256_BATCH_VERIFY");
  const [rawLines, setRawLines] = useState<string>(SAMPLE_SHA256_LINES);
  const [manifestDirPath, setManifestDirPath] = useState<string>("");

  const loadState = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.getComputeState) {
        res = await cy.getComputeState();
      } else {
        const httpRes = await fetch("/api/compute/state").catch(() => null);
        if (httpRes?.ok) res = await httpRes.json();
      }
      if (res && res.policy) {
        setPoolState(res);
      }
    } catch (err: any) {
      setActionError(String(err?.message || err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Poll gently ONLY when jobs are queued or actively computing
  useEffect(() => {
    const activeCount = (poolState?.stats?.activeWorkers || 0) + (poolState?.stats?.queued || 0);
    if (activeCount === 0) return;
    const timer = setInterval(() => {
      loadState();
    }, 1500);
    return () => clearInterval(timer);
  }, [poolState?.stats?.activeWorkers, poolState?.stats?.queued, loadState]);

  const updatePolicy = async (partial: Record<string, any>) => {
    setActionError(null);
    setStatusNotice(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.setComputePolicy) {
        res = await cy.setComputePolicy(partial);
      } else {
        const httpRes = await fetch("/api/compute/policy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(partial),
        });
        res = await httpRes.json();
      }
      if (res?.state) {
        setPoolState(res.state);
      } else {
        await loadState();
      }
    } catch (err: any) {
      setActionError(String(err?.message || err));
    }
  };

  const handleEmergencyStop = async () => {
    setActionError(null);
    setStatusNotice(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.emergencyStopCompute) {
        res = await cy.emergencyStopCompute();
      } else {
        const httpRes = await fetch("/api/compute/emergency-stop", { method: "POST" });
        res = await httpRes.json();
      }
      if (res?.state) {
        setPoolState(res.state);
      } else {
        await loadState();
      }
    } catch (err: any) {
      setActionError(String(err?.message || err));
    }
  };

  const handlePickManifestDirectory = async () => {
    setActionError(null);
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.selectDirectory) {
      setActionError("Directory picker is available in the Electron desktop app.");
      return;
    }
    const picked = await cy.selectDirectory();
    const resolved = typeof picked === "string" ? picked : picked?.path;
    if (resolved && typeof resolved === "string") {
      setManifestDirPath(resolved);
    }
  };

  const handleSubmitJob = async () => {
    setActionError(null);
    setStatusNotice(null);

    let items: any[] = [];
    if (workloadType === "FILE_HASH_MANIFEST") {
      if (!manifestDirPath.trim()) {
        setActionError("Select a directory using 'Choose Folder' before running FILE_HASH_MANIFEST.");
        return;
      }
      items = [{ directoryPath: manifestDirPath.trim() }];
    } else if (workloadType === "LOG_PATTERN_SCAN") {
      const lines = rawLines
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 500);
      if (lines.length === 0) {
        setActionError("Enter at least 1 log line (up to 500 lines).");
        return;
      }
      items = lines.map((line, idx) => ({
        id: `log-${idx + 1}`,
        lineNumber: idx + 1,
        data: line,
      }));
    } else {
      const lines = rawLines
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 50);

      if (lines.length === 0) {
        setActionError("Enter at least 1 non-empty item line.");
        return;
      }

      items = lines.map((line, idx) => ({
        id: `item-${idx + 1}`,
        data: line,
        ...(workloadType === "ENTROPY_INDICATOR_SCAN" && /^[0-9a-fA-F]{16,}$/.test(line) && line.length % 2 === 0
          ? { encoding: "hex" }
          : {}),
      }));
    }

    setIsSubmitting(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.submitComputeJob) {
        res = await cy.submitComputeJob({ workloadType, owner: "local-owner", items });
      } else {
        const httpRes = await fetch("/api/compute/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workloadType, owner: "local-owner", items }),
        });
        res = await httpRes.json();
      }
      if (res && res.ok === false && res.error) {
        setActionError(res.error);
      } else if (res?.deferred && res?.deferredReason) {
        setStatusNotice(res.deferredReason);
      }
      setTimeout(() => {
        loadState();
      }, 200);
      await loadState();
    } catch (err: any) {
      setActionError(String(err?.message || err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    setActionError(null);
    setStatusNotice(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.retryComputeJob) {
        res = await cy.retryComputeJob({ jobId });
      } else {
        const httpRes = await fetch("/api/compute/retry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId }),
        });
        res = await httpRes.json();
      }
      if (res && res.ok === false && res.error) {
        setActionError(res.error);
      } else if (res?.deferred && res?.deferredReason) {
        setStatusNotice(res.deferredReason);
      }
      setTimeout(() => {
        loadState();
      }, 200);
      await loadState();
    } catch (err: any) {
      setActionError(String(err?.message || err));
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setActionError(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.cancelComputeJob) {
        const res = await cy.cancelComputeJob({ jobId });
        if (res?.state) setPoolState(res.state);
      } else {
        const httpRes = await fetch("/api/compute/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId }),
        });
        const res = await httpRes.json();
        if (res?.state) setPoolState(res.state);
      }
    } catch (err: any) {
      setActionError(String(err?.message || err));
    }
  };

  const handleSelectWorkload = (next: ComputeWorkloadType) => {
    setWorkloadType(next);
    setActionError(null);
    if (next === "SHA256_BATCH_VERIFY") setRawLines(SAMPLE_SHA256_LINES);
    else if (next === "ENTROPY_INDICATOR_SCAN") setRawLines(SAMPLE_ENTROPY_LINES);
    else if (next === "LOG_PATTERN_SCAN") setRawLines(SAMPLE_LOG_LINES);
  };

  const toggleAllowedDay = (dayIndex: number) => {
    const current = Array.isArray(poolState?.policy?.allowedDays) ? poolState.policy.allowedDays : [0, 1, 2, 3, 4, 5, 6];
    const next = current.includes(dayIndex)
      ? current.filter((d) => d !== dayIndex)
      : [...current, dayIndex].sort();
    updatePolicy({ allowedDays: next });
  };

  if (isLoading && !poolState) {
    return (
      <div className="cs2-card rounded-2xl p-6 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
        Loading Compute Pool state...
      </div>
    );
  }

  const policy = poolState?.policy;
  const capabilities = poolState?.capabilities;
  const poolStatus: ComputePoolStatus = poolState?.poolStatus || "DISABLED";
  const allowedDays = Array.isArray(policy?.allowedDays) ? policy.allowedDays : [0, 1, 2, 3, 4, 5, 6];

  return (
    <div className="space-y-5">
      {/* Honest Labs / Experimental Banner */}
      <div className="p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold">Labs / Experimental — Frozen for v1.1:</span>{" "}
          Compute Pool runs strictly local-only allowlisted <code className="font-mono">worker_threads</code> verification jobs on this machine. There is no external peer network or redeemable credit counterparty; turn it back OFF anytime in{" "}
          <span className="font-semibold">Settings → Labs (Experimental)</span>.
        </div>
      </div>

      {/* Top Contribution Control Header */}
      <section className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#2F5BFF]/10 border border-[#2F5BFF]/20 flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5 text-[#2F5BFF]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Opt-In Bounded Compute Pool
                </h2>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${POOL_STATUS_STYLES[poolStatus]}`}>
                  {poolStatus}
                </span>
              </div>
              <p className="text-xs mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                Isolated Node.js <code className="font-mono">worker_threads</code> execution for allowlisted batch tasks only with V8 memory caps, battery/idle/schedule gates, and persisted SQLite credits.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => updatePolicy({ enabled: !policy?.enabled, paused: false })}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                policy?.enabled
                  ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                  : "bg-slate-600 hover:bg-slate-500 text-white"
              }`}
            >
              {policy?.enabled ? "Contribute CPU Resources: ON" : "Contribute CPU Resources: OFF"}
            </button>

            {policy?.enabled && (
              <button
                type="button"
                onClick={() => updatePolicy({ paused: !policy.paused })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer"
                style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
              >
                {policy.paused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5 text-amber-500" />}
                <span>{policy.paused ? "Resume" : "Pause"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleEmergencyStop}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              <span>Emergency Stop</span>
            </button>
          </div>
        </div>

        {poolState?.pauseReason && (
          <div className="flex items-start gap-2 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{poolState.pauseReason}</span>
          </div>
        )}

        {statusNotice && (
          <div className="flex items-start gap-2 p-3 rounded-xl border border-[#2F5BFF]/30 bg-[#2F5BFF]/5 text-xs text-[#2F5BFF]">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusNotice}</span>
          </div>
        )}

        {actionError && (
          <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}
      </section>

      {/* Resource Policy & Hardware Capability Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Enforced Resource Policy Controls */}
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            Enforced Resource Policies &amp; Schedule
          </h3>

          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <label htmlFor="cs2-cpu-cap" style={{ color: "var(--cs-text-secondary)" }}>
                  Max CPU Thread Budget %
                </label>
                <span className="font-mono font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                  {policy?.maxCpuPercent ?? 50}%
                </span>
              </div>
              <input
                id="cs2-cpu-cap"
                type="range"
                min={10}
                max={80}
                step={5}
                value={policy?.maxCpuPercent ?? 50}
                onChange={(e) => updatePolicy({ maxCpuPercent: Number(e.target.value) })}
                className="w-full accent-[#2F5BFF] cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
              <div className="space-y-1">
                <label className="block" style={{ color: "var(--cs-text-secondary)" }}>
                  Max Concurrent Workers
                </label>
                <select
                  value={policy?.maxConcurrentJobs ?? 1}
                  onChange={(e) => updatePolicy({ maxConcurrentJobs: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{
                    backgroundColor: "var(--cs-glass-subtle)",
                    borderColor: "var(--cs-border)",
                    color: "var(--cs-text-primary)",
                  }}
                >
                  <option value={1}>1 Worker Thread</option>
                  <option value={2}>2 Worker Threads (Max)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--cs-text-secondary)" }}>
                  Memory Cap (V8 Limits)
                </label>
                <select
                  value={policy?.maxRamMb ?? 512}
                  onChange={(e) => updatePolicy({ maxRamMb: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{
                    backgroundColor: "var(--cs-glass-subtle)",
                    borderColor: "var(--cs-border)",
                    color: "var(--cs-text-primary)",
                  }}
                >
                  <option value={128}>128 MB</option>
                  <option value={256}>256 MB</option>
                  <option value={512}>512 MB</option>
                  <option value={1024}>1,024 MB</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--cs-text-secondary)" }}>
                  Bandwidth Cap (Token Bucket)
                </label>
                <select
                  value={policy?.bandwidthCapMbps ?? 25}
                  onChange={(e) => updatePolicy({ bandwidthCapMbps: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{
                    backgroundColor: "var(--cs-glass-subtle)",
                    borderColor: "var(--cs-border)",
                    color: "var(--cs-text-primary)",
                  }}
                >
                  <option value={0.5}>0.5 Mbps (Strict)</option>
                  <option value={2}>2 Mbps</option>
                  <option value={5}>5 Mbps</option>
                  <option value={10}>10 Mbps</option>
                  <option value={25}>25 Mbps</option>
                  <option value={50}>50 Mbps</option>
                  <option value={100}>100 Mbps</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--cs-text-secondary)" }}>
                  Per-Job Hard Timeout
                </label>
                <select
                  value={policy?.maxJobTimeoutMs ?? 10000}
                  onChange={(e) => updatePolicy({ maxJobTimeoutMs: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{
                    backgroundColor: "var(--cs-glass-subtle)",
                    borderColor: "var(--cs-border)",
                    color: "var(--cs-text-primary)",
                  }}
                >
                  <option value={3000}>3,000 ms (3s)</option>
                  <option value={5000}>5,000 ms (5s)</option>
                  <option value={10000}>10,000 ms (10s)</option>
                  <option value={15000}>15,000 ms (15s max)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--cs-text-secondary)" }}>
                  Idle Threshold
                </label>
                <select
                  value={policy?.idleThresholdSeconds ?? 120}
                  onChange={(e) => updatePolicy({ idleThresholdSeconds: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{
                    backgroundColor: "var(--cs-glass-subtle)",
                    borderColor: "var(--cs-border)",
                    color: "var(--cs-text-primary)",
                  }}
                >
                  <option value={30}>30 seconds</option>
                  <option value={60}>60 seconds</option>
                  <option value={120}>120 seconds</option>
                  <option value={300}>300 seconds</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--cs-text-secondary)" }}>
                  Pool Visibility
                </label>
                <select
                  value={policy?.poolScope ?? "PRIVATE"}
                  onChange={(e) => updatePolicy({ poolScope: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{
                    backgroundColor: "var(--cs-glass-subtle)",
                    borderColor: "var(--cs-border)",
                    color: "var(--cs-text-primary)",
                  }}
                >
                  <option value="PRIVATE">Private (This PC)</option>
                  <option value="TEAM">Trusted LAN Team</option>
                  <option value="PUBLIC">Opt-In Verified Pool</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(policy?.acPowerOnly)}
                  onChange={(e) => updatePolicy({ acPowerOnly: e.target.checked })}
                  className="accent-[#2F5BFF] w-4 h-4 cursor-pointer"
                />
                <span style={{ color: "var(--cs-text-secondary)" }}>AC Power Only</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(policy?.idleOnly)}
                  onChange={(e) => updatePolicy({ idleOnly: e.target.checked })}
                  className="accent-[#2F5BFF] w-4 h-4 cursor-pointer"
                />
                <span style={{ color: "var(--cs-text-secondary)" }}>Wait for Host Idle</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(policy?.scheduleEnabled)}
                  onChange={(e) => updatePolicy({ scheduleEnabled: e.target.checked })}
                  className="accent-[#2F5BFF] w-4 h-4 cursor-pointer"
                />
                <span style={{ color: "var(--cs-text-secondary)" }}>Allowed Hours Schedule</span>
              </label>
            </div>

            {policy?.scheduleEnabled && (
              <div className="p-3 rounded-xl border space-y-2.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--cs-text-primary)" }}>
                    <CalendarClock className="w-3.5 h-3.5 text-[#2F5BFF]" />
                    <span>Schedule Window (supports overnight ranges)</span>
                  </span>
                  <span className="text-[11px] font-mono" style={{ color: policy?.scheduleEnabled && !capabilities?.withinSchedule ? "#ef4444" : "#10b981" }}>
                    {capabilities?.withinSchedule ? "INSIDE WINDOW" : "OUTSIDE WINDOW"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {DAY_LABELS.map((label, idx) => {
                    const active = allowedDays.includes(idx);
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => toggleAllowedDay(idx)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-medium border cursor-pointer ${
                          active ? "bg-[#2F5BFF] border-[#2F5BFF] text-white" : ""
                        }`}
                        style={!active ? { borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" } : undefined}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      Start Hour
                    </label>
                    <select
                      value={policy?.startHour ?? 22}
                      onChange={(e) => updatePolicy({ startHour: Number(e.target.value) })}
                      className="w-full px-2 py-1 rounded-lg border text-xs"
                      style={{ backgroundColor: "var(--cs-glass-surface)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      End Hour
                    </label>
                    <select
                      value={policy?.endHour ?? 6}
                      onChange={(e) => updatePolicy({ endHour: Number(e.target.value) })}
                      className="w-full px-2 py-1 rounded-lg border text-xs"
                      style={{ backgroundColor: "var(--cs-glass-surface)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Honest Hardware Capabilities & Live Gates */}
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Detected Hardware Capabilities &amp; Runtime Gates
            </h3>
            <button
              type="button"
              onClick={loadState}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs cursor-pointer"
              style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
              <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Host CPU Worker Pool
              </div>
              <div className="font-semibold mt-0.5 truncate" style={{ color: "var(--cs-text-primary)" }}>
                {capabilities?.cpuModel || "Detecting CPU..."}
              </div>
              <div className="text-[11px] mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                {capabilities?.logicalCores ?? "—"} logical cores · Capped to {capabilities?.allowedWorkerThreads ?? 1} concurrent thread(s) · V8 limit {policy?.maxRamMb ?? 512} MB
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>Power Source</div>
                <div className="font-semibold mt-0.5 flex items-center gap-1" style={{ color: capabilities?.onBattery ? "#f59e0b" : "#10b981" }}>
                  <BatteryCharging className="w-3.5 h-3.5" />
                  <span>{capabilities?.onBattery ? "Battery" : "AC Mains"}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>Host Idle Time</div>
                <div className="font-semibold font-mono mt-0.5 tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                  {capabilities?.systemIdleSeconds ?? 0}s
                </div>
              </div>
              <div className="p-2.5 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>Bandwidth Cap</div>
                <div className="font-semibold font-mono mt-0.5 tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                  {poolState?.bandwidthStats?.capMbps ?? policy?.bandwidthCapMbps ?? 25} Mbps
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <ZapOff className="w-3.5 h-3.5" />
                  <span>{capabilities?.gpu?.label || "GPU COMPUTE UNAVAILABLE"}</span>
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  CPU-ONLY
                </span>
              </div>
              <p className="text-[11px] text-amber-700/90 dark:text-amber-200/90">
                {capabilities?.gpu?.reason || "No supported CUDA/ROCm/OpenCL runtime configured (CPU worker mode active)."}
              </p>
            </div>

            <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
              <span>Resource Governor Status ({poolState?.governorMode || "NORMAL"}):</span>
              <span className={poolState?.governorThrottled ? "text-rose-500 font-semibold" : "text-emerald-600 dark:text-emerald-400 font-medium"}>
                {poolState?.governorThrottled ? "THROTTLED (Compute Paused)" : "Clear"}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Submit Bounded Allowlisted Batch Job */}
      <section className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Submit Bounded Verification Workload
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
              Allowlisted deterministic CPU worker jobs only (SHA-256 verification, Shannon entropy scan, folder hash manifest, and log pattern indicator scan).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                "SHA256_BATCH_VERIFY",
                "ENTROPY_INDICATOR_SCAN",
                "FILE_HASH_MANIFEST",
                "LOG_PATTERN_SCAN",
              ] as ComputeWorkloadType[]
            ).map((wl) => (
              <button
                key={wl}
                type="button"
                onClick={() => handleSelectWorkload(wl)}
                className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-medium cursor-pointer ${
                  workloadType === wl ? "bg-[#2F5BFF]/10 border-[#2F5BFF] text-[#2F5BFF]" : ""
                }`}
                style={workloadType !== wl ? { borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" } : undefined}
              >
                {wl}
              </button>
            ))}
          </div>
        </div>

        {workloadType === "FILE_HASH_MANIFEST" ? (
          <div className="p-3.5 rounded-xl border space-y-2" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                Explicit user-selected folder only (capped at 250 regular files / 500 MB cumulative; symlinks skipped).
              </div>
              <button
                type="button"
                onClick={handlePickManifestDirectory}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-white text-xs font-medium cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Choose Folder</span>
              </button>
            </div>
            <div className="font-mono text-[11px] truncate" style={{ color: "var(--cs-text-primary)" }}>
              {manifestDirPath || "No directory selected yet."}
            </div>
          </div>
        ) : (
          <textarea
            rows={3}
            value={rawLines}
            onChange={(e) => setRawLines(e.target.value)}
            placeholder={
              workloadType === "LOG_PATTERN_SCAN"
                ? "Paste up to 500 log lines (max 64 KB) to scan against built-in ReDoS-safe security indicators..."
                : "One payload string or hex string per line (max 50 lines)..."
            }
            className="w-full p-3 rounded-xl border font-mono text-xs"
            style={{
              backgroundColor: "var(--cs-glass-subtle)",
              borderColor: "var(--cs-border)",
              color: "var(--cs-text-primary)",
            }}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
            All payloads are validated, metered by <code className="font-mono">BandwidthLimiter</code>, and verified by coordinator SHA-256 checksum.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setActionError(null);
                const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                const res = cy?.submitComputeJob
                  ? await cy.submitComputeJob({ workloadType: "HASH_CRACK", items: [{ id: "1", data: "test" }] })
                  : await fetch("/api/compute/submit", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ workloadType: "HASH_CRACK", items: [{ id: "1", data: "test" }] }),
                    }).then((r) => r.json());
                if (res && !res.ok) setActionError(res.error);
                await loadState();
              }}
              className="px-3 py-2 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
            >
              Test Hash-Crack Block
            </button>
            <button
              type="button"
              onClick={handleSubmitJob}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{isSubmitting ? "Submitting..." : "Run Bounded Batch Job"}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Measured CPU-Seconds Credits Ledger & Host Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="cs2-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                CPU-Seconds Credits Ledger
              </h3>
              <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                Measured via <code className="font-mono">process.hrtime.bigint()</code> (CPU seconds × thread weight).
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold tabular-nums">
              {Number(poolState?.creditsTotal ?? 0).toFixed(3)} CR ({Number(poolState?.totalCpuSeconds ?? 0).toFixed(3)} CPU-s)
            </span>
          </div>

          <div className="p-3 rounded-xl border flex items-center justify-between text-xs" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <div>
              <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                This Workstation (Real Host Node)
              </div>
              <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                CPU Load {capabilities?.hostCpuPercent ?? 0}% · RAM {capabilities?.hostMemPercent ?? 0}% · {capabilities?.logicalCores ?? 1} cores (Cap {policy?.maxCpuPercent ?? 50}%)
              </div>
            </div>
            <span className="font-mono font-bold text-[#2F5BFF] tabular-nums">
              {Number(poolState?.creditsTotal ?? 0).toFixed(3)} CR
            </span>
          </div>

          {!poolState?.creditsLedger || poolState.creditsLedger.length === 0 ? (
            <p className="text-xs py-3 text-center" style={{ color: "var(--cs-text-muted)" }}>
              No verified credit ledger entries yet. Complete a digest-verified batch job to record CPU-seconds earned.
            </p>
          ) : (
            <div className="max-h-48 overflow-y-auto overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}>
                    <th className="py-1.5 pr-2 font-medium">Workload</th>
                    <th className="py-1.5 px-2 font-medium">CPU-s</th>
                    <th className="py-1.5 px-2 font-medium">Weight</th>
                    <th className="py-1.5 pl-2 font-medium text-right">Credits</th>
                  </tr>
                </thead>
                <tbody>
                  {poolState.creditsLedger.map((entry) => (
                    <tr key={entry.id} className="border-b last:border-b-0" style={{ borderColor: "var(--cs-border)" }}>
                      <td className="py-1.5 pr-2 font-mono" style={{ color: "var(--cs-text-primary)" }}>{entry.workloadType}</td>
                      <td className="py-1.5 px-2 font-mono tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
                        {Number(entry.cpuSeconds ?? 0).toFixed(3)}s
                      </td>
                      <td className="py-1.5 px-2 font-mono tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
                        ×{Number(entry.threadWeight ?? 1).toFixed(2)}
                      </td>
                      <td className="py-1.5 pl-2 font-mono font-semibold text-right text-emerald-600 dark:text-emerald-400 tabular-nums">
                        +{Number(entry.creditsEarned).toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Rejected Job Reasons Audit Log */}
        <section className="cs2-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
              <Ban className="w-4 h-4 text-rose-500" />
              <span>Rejected &amp; Policy-Gated Attempts</span>
            </h3>
            <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
              Persisted in SQLite
            </span>
          </div>

          {!poolState?.rejectedReasons || poolState.rejectedReasons.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: "var(--cs-text-muted)" }}>
              No policy rejections recorded. Submissions blocked by battery, schedule, governor, size, or abuse checks appear here.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto space-y-2">
              {poolState.rejectedReasons.map((rej) => (
                <div
                  key={rej.id}
                  className="p-2.5 rounded-xl border text-[11px] space-y-0.5"
                  style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                      {rej.reasonCode}
                    </span>
                    <span className="font-mono text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                      {new Date(rej.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <div style={{ color: "var(--cs-text-primary)" }}>{rej.message}</div>
                  <div className="font-mono text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                    Workload: {rej.workloadType}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Workers & Bounded Job History */}
      <section className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            Worker Pool &amp; Persistent Job History ({poolState?.stats?.total ?? 0})
          </h3>
          <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
            <span>Active Workers: <strong>{poolState?.stats?.activeWorkers ?? 0}</strong></span>
            <span>Queued: <strong>{poolState?.stats?.queued ?? 0}</strong></span>
            <span>Completed: <strong>{poolState?.stats?.completed ?? 0}</strong></span>
            <span>Failed/Cancelled: <strong>{(poolState?.stats?.cancelled ?? 0) + (poolState?.stats?.timedOut ?? 0) + (poolState?.stats?.failed ?? 0)}</strong></span>
          </div>
        </div>

        {!poolState?.jobs || poolState.jobs.length === 0 ? (
          <p className="text-xs py-4 text-center" style={{ color: "var(--cs-text-muted)" }}>
            No compute jobs submitted yet. Enable contribution above to run bounded local verification batches.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}>
                  <th className="py-2 pr-3 font-medium">Workload</th>
                  <th className="py-2 px-3 font-medium">Items</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium">Duration / CPU</th>
                  <th className="py-2 px-3 font-medium">Verified Checksum / Output</th>
                  <th className="py-2 pl-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {poolState.jobs.map((job) => (
                  <tr key={job.id} className="border-b last:border-b-0" style={{ borderColor: "var(--cs-border)" }}>
                    <td className="py-2.5 pr-3 font-mono text-[11px]" style={{ color: "var(--cs-text-primary)" }}>
                      {job.workloadType}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
                      {job.workloadType === "FILE_HASH_MANIFEST" && job.result?.processedCount !== undefined
                        ? `${job.result.processedCount} files`
                        : job.itemCount}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          job.status === "COMPLETED"
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : job.status === "RUNNING" || job.status === "QUEUED"
                            ? "bg-[#2F5BFF]/10 text-[#2F5BFF]"
                            : job.status === "TIMED_OUT" || job.status === "FAILED"
                            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                            : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {job.status === "COMPLETED" ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : job.status === "CANCELLED" || job.status === "FAILED" || job.status === "TIMED_OUT" ? (
                          <XCircle className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        <span>{job.status}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums font-mono text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      {job.durationMs !== null ? `${job.durationMs}ms` : "—"}
                      {job.cpuSeconds !== null && job.cpuSeconds !== undefined ? ` (${Number(job.cpuSeconds).toFixed(3)}s)` : ""}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      {job.batchDigest ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>{job.batchDigest.slice(0, 16)}...</span>
                          </span>
                          <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                            {job.workloadType === "ENTROPY_INDICATOR_SCAN"
                              ? `${job.result?.flaggedCount ?? 0} high-entropy`
                              : job.workloadType === "LOG_PATTERN_SCAN"
                              ? `${job.result?.flaggedCount ?? 0} flagged lines (${job.result?.matchCount ?? 0} rule hits)`
                              : job.workloadType === "FILE_HASH_MANIFEST"
                              ? `${job.result?.processedCount ?? 0} files (${((job.result?.totalBytes || 0) / 1024).toFixed(1)} KB)`
                              : `${job.result?.processedCount ?? job.itemCount} verified`}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: "var(--cs-text-muted)" }}>{job.error || "—"}</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      {job.status === "RUNNING" || job.status === "QUEUED" ? (
                        <button
                          type="button"
                          onClick={() => handleCancelJob(job.id)}
                          className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-[11px] font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                      ) : job.canRetry ? (
                        <button
                          type="button"
                          onClick={() => handleRetryJob(job.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium hover:bg-[#2F5BFF]/10 text-[#2F5BFF] border-[#2F5BFF]/30 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      ) : (
                        <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>Done</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
