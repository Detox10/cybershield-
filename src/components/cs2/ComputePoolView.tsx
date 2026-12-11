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
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [poolDemoMode, setPoolDemoMode] = useState<boolean>(false);

  // Batch submission form
  const [workloadType, setWorkloadType] = useState<ComputeWorkloadType>("SHA256_BATCH_VERIFY");
  const [rawLines, setRawLines] = useState<string>(SAMPLE_SHA256_LINES);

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

  const handleSubmitJob = async () => {
    setActionError(null);
    const lines = rawLines
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 50);

    if (lines.length === 0) {
      setActionError("Enter at least 1 non-empty item line.");
      return;
    }

    const items = lines.map((line, idx) => ({
      id: `item-${idx + 1}`,
      data: line,
      ...(workloadType === "ENTROPY_INDICATOR_SCAN" && /^[0-9a-fA-F]{16,}$/.test(line) && line.length % 2 === 0
        ? { encoding: "hex" }
        : {}),
    }));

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
      }
      setTimeout(() => {
        loadState();
      }, 150);
      await loadState();
    } catch (err: any) {
      setActionError(String(err?.message || err));
    } finally {
      setIsSubmitting(false);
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
    setRawLines(next === "SHA256_BATCH_VERIFY" ? SAMPLE_SHA256_LINES : SAMPLE_ENTROPY_LINES);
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

  return (
    <div className="space-y-5">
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
                Isolated Node.js <code className="font-mono">worker_threads</code> execution for allowlisted batch tasks only. Disabled by default (<code className="font-mono">OFF</code>) until you opt in.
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

        {actionError && (
          <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}
      </section>

      {/* Resource Policy & Hardware Capability Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Resource Policy Controls */}
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            Resource Policies & Caps
          </h3>

          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <label htmlFor="cs2-cpu-cap" style={{ color: "var(--cs-text-secondary)" }}>
                  Max CPU Allocation %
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

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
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
                  Memory Cap (MB)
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
                  <option value={256}>256 MB</option>
                  <option value={512}>512 MB</option>
                  <option value={1024}>1,024 MB</option>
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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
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
                <span style={{ color: "var(--cs-text-secondary)" }}>Idle Host Priority</span>
              </label>

              <button
                type="button"
                onClick={() => setPoolDemoMode((d) => !d)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                  poolDemoMode ? "bg-[#2F5BFF]/10 border-[#2F5BFF] text-[#2F5BFF]" : ""
                }`}
                style={!poolDemoMode ? { borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" } : undefined}
              >
                {poolDemoMode ? "2-Device Pool Demo: ON" : "2-Device Pool Demo: OFF"}
              </button>
            </div>
          </div>
        </section>

        {/* Honest Hardware Capabilities */}
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Detected Hardware Capabilities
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
                {capabilities?.logicalCores ?? "—"} logical cores · Capped to {capabilities?.allowedWorkerThreads ?? 1} concurrent thread(s)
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
                {capabilities?.gpu?.reason || "No GPU worker runtime configured."}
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Submit Bounded Verification Workload
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
              Runs deterministic SHA-256 verification or Shannon entropy anomaly scoring on up to 50 items (max 64 KB).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectWorkload("SHA256_BATCH_VERIFY")}
              className={`px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                workloadType === "SHA256_BATCH_VERIFY"
                  ? "bg-[#2F5BFF]/10 border-[#2F5BFF] text-[#2F5BFF]"
                  : ""
              }`}
              style={workloadType !== "SHA256_BATCH_VERIFY" ? { borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" } : undefined}
            >
              SHA256_BATCH_VERIFY
            </button>
            <button
              type="button"
              onClick={() => handleSelectWorkload("ENTROPY_INDICATOR_SCAN")}
              className={`px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                workloadType === "ENTROPY_INDICATOR_SCAN"
                  ? "bg-[#2F5BFF]/10 border-[#2F5BFF] text-[#2F5BFF]"
                  : ""
              }`}
              style={workloadType !== "ENTROPY_INDICATOR_SCAN" ? { borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" } : undefined}
            >
              ENTROPY_INDICATOR_SCAN
            </button>
          </div>
        </div>

        <textarea
          rows={3}
          value={rawLines}
          onChange={(e) => setRawLines(e.target.value)}
          placeholder="One payload string or hex string per line (max 50 lines)..."
          className="w-full p-3 rounded-xl border font-mono text-xs"
          style={{
            backgroundColor: "var(--cs-glass-subtle)",
            borderColor: "var(--cs-border)",
            color: "var(--cs-text-primary)",
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
            Only allowlisted deterministic workloads run inside isolated <code className="font-mono">worker_threads</code>.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setActionError(null);
                const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                const res = cy?.submitComputeJob
                  ? await cy.submitComputeJob({ workloadType: "HASH_CRACK", items: [{ id: "1", data: "test" }] })
                  : null;
                if (res && !res.ok) setActionError(res.error);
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

      {/* Credits Ledger & Contributor Pool Summary */}
      <section className="cs2-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Credits Ledger &amp; Pool Contributors ({poolState?.policy?.poolScope || "PRIVATE"})
            </h3>
            <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
              Verified batch completion credits earned deterministically from digest-checked tasks.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold tabular-nums">
              Balance: {poolState?.creditsTotal ?? 0} Credits
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl border flex items-center justify-between" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <div>
              <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                This Workstation (Owner Node)
              </div>
              <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                {capabilities?.logicalCores ?? 1} CPU threads · Cap {policy?.maxCpuPercent ?? 50}%
              </div>
            </div>
            <span className="font-mono font-bold text-[#2F5BFF]">
              {poolState?.creditsTotal ?? 0} CR
            </span>
          </div>

          {poolDemoMode ? (
            <div className="p-3 rounded-xl border border-[#2F5BFF]/30 bg-[#2F5BFF]/5 flex items-center justify-between">
              <div>
                <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                  <span>LAB-PEER-02 (Simulated Peer)</span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#2F5BFF] text-white">DEMO MODE</span>
                </div>
                <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                  TEAM Pool · Max 40% CPU · AC Only · SHA256_BATCH_VERIFY
                </div>
              </div>
              <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                128 CR
              </span>
            </div>
          ) : (
            <div className="p-3 rounded-xl border flex items-center justify-between" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
              <span style={{ color: "var(--cs-text-muted)" }}>
                Private mode active. Toggle &quot;2-Device Pool Demo&quot; above to preview peer contribution.
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Workers & Bounded Job History */}
      <section className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            Worker Pool & Job History ({poolState?.stats?.total ?? 0})
          </h3>
          <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
            <span>Active Workers: <strong>{poolState?.stats?.activeWorkers ?? 0}</strong></span>
            <span>Completed: <strong>{poolState?.stats?.completed ?? 0}</strong></span>
            <span>Cancelled/Timed Out: <strong>{(poolState?.stats?.cancelled ?? 0) + (poolState?.stats?.timedOut ?? 0)}</strong></span>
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
                  <th className="py-2 px-3 font-medium">Duration</th>
                  <th className="py-2 px-3 font-medium">Verified Batch Digest</th>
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
                      {job.itemCount}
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
                        ) : job.status === "CANCELLED" || job.status === "FAILED" ? (
                          <XCircle className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        <span>{job.status}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
                      {job.durationMs !== null ? `${job.durationMs} ms` : "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      {job.batchDigest ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>{job.batchDigest.slice(0, 16)}...</span>
                        </span>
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
                      ) : (
                        <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                          {job.status === "COMPLETED" && job.result?.flaggedCount !== undefined
                            ? `${job.result.flaggedCount} high-entropy`
                            : job.status === "COMPLETED"
                            ? `${job.result?.processedCount ?? job.itemCount} verified`
                            : "Done"}
                        </span>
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
