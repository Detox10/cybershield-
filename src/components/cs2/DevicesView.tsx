"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Laptop,
  Plus,
  Radio,
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Clock,
  Cpu,
  HardDrive,
  Trash2,
  X,
  AlertTriangle,
  Activity,
  Server,
  Network,
  Play,
  Loader2,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  DeviceDiagnosticsPayload,
  EnrollmentCodePayload,
  FleetDevice,
  FleetListenerStatus,
} from "./types";
import { QrCodeSvg } from "./QrCodeSvg";

export const DevicesView: React.FC = () => {
  const {
    telemetryStatus,
    cpuLoad,
    memUsagePercent,
    memUsedGb,
    memTotalGb,
    diskUsagePercent,
    osBuild,
    fetchSystemStats,
  } = useTelemetryStore();

  const [localHostname, setLocalHostname] = useState<string>("This Workstation");
  const [fleetStatus, setFleetStatus] = useState<FleetListenerStatus | null>(null);
  const [devices, setDevices] = useState<FleetDevice[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isTogglingListener, setIsTogglingListener] = useState<boolean>(false);
  const [listenerError, setListenerError] = useState<string | null>(null);
  const [ipcUnavailable, setIpcUnavailable] = useState<boolean>(false);
  const [bindHostChoice, setBindHostChoice] = useState<string>("");
  const [isUpdatingIdle, setIsUpdatingIdle] = useState<boolean>(false);

  // Add Device modal state
  const [isAddOpen, setIsAddOpen] = useState<boolean>(false);
  const [deviceLabel, setDeviceLabel] = useState<string>("");
  const [enrollmentData, setEnrollmentData] = useState<EnrollmentCodePayload | null>(null);
  const [selectedHostIp, setSelectedHostIp] = useState<string>("");
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Revoke confirmation state
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  // Remote Diagnostics Drawer state
  const [diagDevice, setDiagDevice] = useState<FleetDevice | null>(null);
  const [diagData, setDiagData] = useState<DeviceDiagnosticsPayload | null>(null);
  const [isLoadingDiag, setIsLoadingDiag] = useState<boolean>(false);
  const [isRequestingDiag, setIsRequestingDiag] = useState<boolean>(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [deviceTags, setDeviceTags] = useState<Record<string, string>>({});
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [draftTag, setDraftTag] = useState<string>("");

  const loadTagsFromDb = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const tags = cy?.getDeviceTags
        ? await cy.getDeviceTags()
        : await fetch("/api/persistence/device-tags").then((r) => (r.ok ? r.json() : {}));
      if (tags && typeof tags === "object") setDeviceTags(tags);
    } catch (_) {}
  }, []);

  useEffect(() => {
    loadTagsFromDb();
  }, [loadTagsFromDb]);

  const saveDeviceTag = async (deviceId: string) => {
    const cleanTag = draftTag.trim() || "Endpoint";
    setDeviceTags((prev) => ({ ...prev, [deviceId]: cleanTag }));
    setEditingTagId(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.setDeviceTag) {
        await cy.setDeviceTag({ deviceId, tag: cleanTag });
      } else {
        await fetch("/api/persistence/device-tags", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId, tag: cleanTag }),
        });
      }
    } catch (_) {}
  };

  const loadFleetData = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.getStats) {
        const st = await cy.getStats();
        if (st?.host?.hostname) setLocalHostname(st.host.hostname);
      }

      if (cy?.getFleetStatus && cy?.listFleetDevices) {
        const [statusRes, devicesRes] = await Promise.all([
          cy.getFleetStatus(),
          cy.listFleetDevices(),
        ]);
        setIpcUnavailable(false);
        setFleetStatus(statusRes);
        setListenerError(statusRes?.lastError || null);
        setDevices(Array.isArray(devicesRes) ? devicesRes : []);
        return;
      }

      const [statusHttp, devicesHttp] = await Promise.all([
        fetch("/api/fleet/status").catch(() => null),
        fetch("/api/fleet/devices").catch(() => null),
      ]);
      if (!statusHttp?.ok || !devicesHttp?.ok) {
        setIpcUnavailable(true);
        return;
      }
      const statusJson = await statusHttp.json();
      const devicesJson = await devicesHttp.json();
      if (statusJson?.error === "Unmapped route") {
        setIpcUnavailable(true);
        return;
      }
      setIpcUnavailable(false);
      setFleetStatus(statusJson);
      setListenerError(statusJson?.lastError || null);
      setDevices(Array.isArray(devicesJson) ? devicesJson : []);
    } catch (err) {
      console.error("Failed to load fleet devices:", err);
      setIpcUnavailable(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSystemStats();
    loadFleetData();
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.onFleetStatusChanged) {
      return cy.onFleetStatusChanged((updatedStatus: FleetListenerStatus) => {
        setFleetStatus((prev) => ({ ...(prev || {}), ...updatedStatus }));
        if (updatedStatus && "lastError" in updatedStatus) {
          setListenerError(updatedStatus.lastError || null);
        }
      });
    }
  }, [fetchSystemStats, loadFleetData]);

  // Zero background polling when listener is OFF and no remote devices are enrolled
  useEffect(() => {
    const shouldPoll = Boolean(fleetStatus?.running) || devices.length > 0;
    if (!shouldPoll) return;
    const timer = setInterval(() => {
      loadFleetData();
    }, 5000);
    return () => clearInterval(timer);
  }, [fleetStatus?.running, devices.length, loadFleetData]);

  // Enrollment code countdown timer
  useEffect(() => {
    if (!enrollmentData?.expiresAt) {
      setRemainingSeconds(0);
      return;
    }
    const updateCountdown = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(enrollmentData.expiresAt).getTime() - Date.now()) / 1000)
      );
      setRemainingSeconds(diff);
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [enrollmentData]);

  const handleToggleListener = async () => {
    if (!fleetStatus || isTogglingListener) return;
    setIsTogglingListener(true);
    setListenerError(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const nextEnabled = !fleetStatus.running;
      const reqPayload: Record<string, any> = {
        enabled: nextEnabled,
        port: fleetStatus.port,
      };
      if (nextEnabled && bindHostChoice) {
        reqPayload.host = bindHostChoice;
      }
      let res: any = null;
      if (cy?.setFleetListener) {
        res = await cy.setFleetListener(reqPayload);
      } else {
        const httpRes = await fetch("/api/fleet/listener", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reqPayload),
        });
        res = await httpRes.json();
      }

      if (res && res.success === false && res.error) {
        setListenerError(res.error);
      }
      await loadFleetData();
    } catch (err: any) {
      setListenerError(String(err?.message || err));
    } finally {
      setIsTogglingListener(false);
    }
  };

  const handleIdleMinutesChange = async (minutes: number) => {
    if (isUpdatingIdle) return;
    setIsUpdatingIdle(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.setFleetIdleAutoOff) {
        await cy.setFleetIdleAutoOff({ minutes });
      } else {
        await fetch("/api/fleet/idle-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minutes }),
        });
      }
      await loadFleetData();
    } catch (err: any) {
      setListenerError(String(err?.message || err));
    } finally {
      setIsUpdatingIdle(false);
    }
  };

  const handleGenerateCode = async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let payload: EnrollmentCodePayload | null = null;
      if (cy?.generateEnrollmentCode) {
        payload = await cy.generateEnrollmentCode({ label: deviceLabel.trim() });
      } else {
        const res = await fetch("/api/fleet/enrollment-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: deviceLabel.trim() }),
        });
        payload = await res.json();
      }
      if (payload?.code) {
        setEnrollmentData(payload);
        setSelectedHostIp(payload.hostAddresses?.[0] || fleetStatus?.hostAddresses?.[0] || "127.0.0.1");
      }
    } catch (err) {
      console.error("Failed to generate enrollment code:", err);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setRevokingId(deviceId);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.revokeFleetDevice) {
        await cy.revokeFleetDevice(deviceId);
      } else {
        await fetch("/api/fleet/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId }),
        });
      }
      setConfirmRevokeId(null);
      await loadFleetData();
    } catch (err) {
      console.error("Failed to revoke device:", err);
    } finally {
      setRevokingId(null);
    }
  };

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const formatBytes = (bytes?: number | null) => {
    if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "—";
    const gb = bytes / (1024 * 1024 * 1024);
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  };

  const loadDeviceDiagnostics = useCallback(async (deviceId: string, silent = false) => {
    if (!silent) setIsLoadingDiag(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.getDeviceDiagnostics) {
        res = await cy.getDeviceDiagnostics({ deviceId });
      } else {
        const httpRes = await fetch("/api/fleet/diagnostics/get", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId }),
        });
        res = await httpRes.json();
      }
      if (res?.error) {
        setDiagError(res.error);
      } else {
        setDiagData(res);
      }
    } catch (err: any) {
      setDiagError(String(err?.message || err));
    } finally {
      if (!silent) setIsLoadingDiag(false);
    }
  }, []);

  const handleOpenDiagnostics = (device: FleetDevice) => {
    setDiagDevice(device);
    setDiagData(null);
    setDiagError(null);
    loadDeviceDiagnostics(device.id);
  };

  const handleRequestDiagnostic = async () => {
    if (!diagDevice || isRequestingDiag) return;
    setIsRequestingDiag(true);
    setDiagError(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.requestRemoteDiagnostics) {
        res = await cy.requestRemoteDiagnostics({
          deviceId: diagDevice.id,
          action: "COLLECT_SYSTEM_DIAGNOSTICS",
        });
      } else {
        const httpRes = await fetch("/api/fleet/diagnostics/request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deviceId: diagDevice.id,
            action: "COLLECT_SYSTEM_DIAGNOSTICS",
          }),
        });
        res = await httpRes.json();
      }
      if (res && res.success === false && res.error) {
        setDiagError(res.error);
      } else {
        await loadDeviceDiagnostics(diagDevice.id, true);
      }
    } catch (err: any) {
      setDiagError(String(err?.message || err));
    } finally {
      setIsRequestingDiag(false);
    }
  };

  // Gentle 3s polling ONLY while Diagnostics Drawer is open and job is PENDING or DELIVERED
  useEffect(() => {
    const jobStatus = diagData?.latestJobStatus;
    if (!diagDevice || (jobStatus !== "PENDING" && jobStatus !== "DELIVERED")) {
      return;
    }
    const timer = setInterval(() => {
      loadDeviceDiagnostics(diagDevice.id, true);
    }, 3000);
    return () => clearInterval(timer);
  }, [diagDevice, diagData?.latestJobStatus, loadDeviceDiagnostics]);

  const primaryLanIp = fleetStatus?.boundHost || fleetStatus?.hostAddresses?.[0] || "127.0.0.1";
  const activeModalIp = selectedHostIp || enrollmentData?.preferredIp || enrollmentData?.hostAddresses?.[0] || primaryLanIp;
  const activeProtocol = enrollmentData?.protocol || fleetStatus?.protocol || "https";
  const activeTlsFp = enrollmentData?.tlsFingerprint || fleetStatus?.tlsFingerprint || "";
  const serverBaseUrl = `${activeProtocol}://${activeModalIp}:${enrollmentData?.listenPort || fleetStatus?.port || 18495}`;
  const singleTokenEnrollCmd = enrollmentData?.enrollCommand
    ? enrollmentData.enrollCommand
    : enrollmentData?.enrollmentToken
      ? `node agent/cybershield-agent.js enroll ${enrollmentData.enrollmentToken}`
      : "";
  const enrollCmd = enrollmentData
    ? `node agent/cybershield-agent.js enroll --server ${serverBaseUrl} --code ${enrollmentData.code}${activeTlsFp ? ` --fingerprint ${activeTlsFp}` : ""}`
    : "";
  const runCmd = "node agent/cybershield-agent.js run";
  const idleMinutes = fleetStatus?.idleAutoOffMinutes ?? 30;
  const idleRemainingMinutes =
    fleetStatus?.running && typeof fleetStatus.idleRemainingMs === "number"
      ? Math.max(1, Math.ceil(fleetStatus.idleRemainingMs / 60000))
      : null;

  return (
    <div className="space-y-5">
      {/* Pinned Card 1: This Computer (Local) */}
      <section aria-label="Local Device" className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#2F5BFF]/10 border border-[#2F5BFF]/20 flex items-center justify-center shrink-0">
              <Laptop className="w-5 h-5 text-[#2F5BFF]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                  {localHostname}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#2F5BFF]/10 text-[#2F5BFF] border border-[#2F5BFF]/20">
                  This Computer (Local)
                </span>
              </div>
              <p className="text-xs truncate mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                {osBuild || "Inspecting OS build..."}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border self-start sm:self-center ${
              telemetryStatus === "LIVE"
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                : "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20"
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${telemetryStatus === "LIVE" ? "bg-emerald-500" : "bg-slate-400"}`} />
            <span>{telemetryStatus === "LIVE" ? "ONLINE" : "STANDBY"}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl border flex items-center justify-between" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-text-secondary)" }}>
              <Cpu className="w-3.5 h-3.5 text-[#2F5BFF]" />
              <span>CPU Load</span>
            </span>
            <span className="font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
              {cpuLoad !== null ? `${cpuLoad}%` : "—"}
            </span>
          </div>

          <div className="p-3 rounded-xl border flex items-center justify-between" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <span style={{ color: "var(--cs-text-secondary)" }}>Memory (RAM)</span>
            <span className="font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
              {memUsagePercent !== null ? `${memUsagePercent}%` : "—"}
              {memUsedGb !== null && memTotalGb !== null ? ` (${memUsedGb}/${memTotalGb} GB)` : ""}
            </span>
          </div>

          <div className="p-3 rounded-xl border flex items-center justify-between" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-text-secondary)" }}>
              <HardDrive className="w-3.5 h-3.5 text-emerald-500" />
              <span>Disk (C:\)</span>
            </span>
            <span className="font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
              {diskUsagePercent !== null ? `${diskUsagePercent}%` : "—"}
            </span>
          </div>
        </div>
      </section>

      {/* Card 2: Opt-In LAN Fleet Receiver Toggle */}
      <section aria-label="LAN Fleet Receiver" className="cs2-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
                fleetStatus?.running
                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400"
                  : "bg-slate-500/10 border-slate-500/20 text-slate-500"
              }`}
            >
              <Radio className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  LAN Fleet Receiver
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                    fleetStatus?.running
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                      : "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20"
                  }`}
                >
                  {fleetStatus?.running
                    ? `LISTENING on ${fleetStatus.boundHost || primaryLanIp}:${fleetStatus.port}`
                    : "OFF (Local-Only Default)"}
                </span>
                {fleetStatus?.networkProfile && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                      fleetStatus.networkProfile.status === "PUBLIC" || fleetStatus.networkProfile.status === "UNKNOWN"
                        ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
                        : "bg-[#2F5BFF]/10 text-[#2F5BFF] border-[#2F5BFF]/20"
                    }`}
                  >
                    Network: {fleetStatus.networkProfile.status}
                  </span>
                )}
                {idleRemainingMinutes !== null && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                    Idle auto-off ~{idleRemainingMinutes}m
                  </span>
                )}
              </div>
              <p className="text-xs mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                Private-interface TLS receiver (never <code>0.0.0.0</code>, refused on Public Wi-Fi, 64 KB payload limit).
              </p>
              <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                <label className="inline-flex items-center gap-1.5">
                  <span>Bind interface:</span>
                  <select
                    value={bindHostChoice}
                    onChange={(e) => setBindHostChoice(e.target.value)}
                    disabled={Boolean(fleetStatus?.running) || isTogglingListener}
                    className="px-2 py-0.5 rounded-lg border text-[11px] font-mono disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--cs-bg-input)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
                  >
                    <option value="">Auto Private LAN</option>
                    {(fleetStatus?.privateInterfaces || []).map((iface) => (
                      <option key={iface.address} value={iface.address}>
                        {iface.address} ({iface.name})
                      </option>
                    ))}
                    <option value="127.0.0.1">127.0.0.1 (Loopback only)</option>
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5">
                  <span>Idle auto-off:</span>
                  <select
                    value={idleMinutes}
                    onChange={(e) => handleIdleMinutesChange(Number(e.target.value))}
                    disabled={isUpdatingIdle}
                    className="px-2 py-0.5 rounded-lg border text-[11px] disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--cs-bg-input)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
                  >
                    <option value={5}>5 min</option>
                    <option value={15}>15 min</option>
                    <option value={30}>30 min (Default)</option>
                    <option value={60}>60 min</option>
                    <option value={120}>120 min</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleListener}
              disabled={isTogglingListener || ipcUnavailable}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                fleetStatus?.running
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15"
              }`}
            >
              {isTogglingListener
                ? "Updating..."
                : fleetStatus?.running
                ? "Stop Listener"
                : "Enable LAN Listener"}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsAddOpen(true);
                setEnrollmentData(null);
              }}
              disabled={ipcUnavailable}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-50 text-white text-xs font-medium shadow-sm cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Device</span>
            </button>
          </div>
        </div>

        {listenerError && (
          <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{listenerError}</span>
          </div>
        )}
      </section>

      {/* Card 3: Enrolled Remote Devices */}
      <section aria-label="Enrolled Remote Devices" className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Enrolled Remote Devices ({devices.length})
            </h3>
            <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
              Devices authenticate with per-device SHA-256 hashed tokens and transition to OFFLINE after 60s without heartbeat.
            </p>
          </div>

          <button
            type="button"
            onClick={loadFleetData}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
            style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        {ipcUnavailable ? (
          <div className="p-6 rounded-xl text-center text-xs" style={{ backgroundColor: "var(--cs-glass-subtle)", color: "var(--cs-text-muted)" }}>
            Desktop IPC unavailable. Launch CyberShield in Electron to manage enrolled fleet devices.
          </div>
        ) : devices.length === 0 ? (
          <div className="p-8 rounded-xl text-center space-y-2.5" style={{ backgroundColor: "var(--cs-glass-subtle)" }}>
            <CheckCircle2 className="w-7 h-7 text-[#2F5BFF] mx-auto" />
            <p className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              No remote devices enrolled yet
            </p>
            <p className="text-[11px] max-w-md mx-auto" style={{ color: "var(--cs-text-muted)" }}>
              Enable the LAN Fleet Receiver above and click <strong>Add Device</strong> to generate a single-use cryptographic enrollment code.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b text-[11px]" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}>
                  <th className="py-2.5 px-3 font-medium">Hostname</th>
                  <th className="py-2.5 px-3 font-medium">OS</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">CPU / RAM / Disk</th>
                  <th className="py-2.5 px-3 font-medium">Last Seen</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: "var(--cs-border)" }}>
                {devices.map((dev) => {
                  const statusBadge =
                    dev.status === "ONLINE"
                      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                      : dev.status === "REVOKED"
                      ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
                      : "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20";

                  const t = dev.telemetry;
                  const telemetryText = t
                    ? `${t.cpuLoadPercent ?? "—"}% / ${t.memUsagePercent ?? "—"}% / ${t.diskUsagePercent ?? "—"}%`
                    : "Awaiting heartbeat";

                  return (
                    <tr key={dev.id}>
                      <td className="py-3 px-3 font-medium" style={{ color: "var(--cs-text-primary)" }}>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{dev.hostname}</span>
                          {editingTagId === dev.id ? (
                            <span className="inline-flex items-center gap-1">
                              <input
                                type="text"
                                value={draftTag}
                                onChange={(e) => setDraftTag(e.target.value)}
                                placeholder="Tag..."
                                className="w-20 px-1.5 py-0.5 rounded border text-[10px]"
                                style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                              />
                              <button
                                type="button"
                                onClick={() => saveDeviceTag(dev.id)}
                                className="text-[10px] text-[#2F5BFF] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTagId(dev.id);
                                setDraftTag(deviceTags[dev.id] || "Workstation");
                              }}
                              className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-[#2F5BFF]/10 text-[#2F5BFF] cursor-pointer"
                              title="Click to edit device tag/group"
                            >
                              {deviceTags[dev.id] || "+ Tag"}
                            </button>
                          )}
                        </div>
                        <div className="text-[10px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                          {dev.id.slice(0, 8)}... · Health{" "}
                          {dev.status === "ONLINE" && t
                            ? `${Math.max(40, Math.round(100 - ((t.cpuLoadPercent || 0) * 0.25 + (t.memUsagePercent || 0) * 0.25)))}%`
                            : "—"}
                        </div>
                      </td>
                      <td className="py-3 px-3" style={{ color: "var(--cs-text-secondary)" }}>
                        {dev.osBuild}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${statusBadge}`}>
                          {dev.status === "ONLINE" ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : dev.status === "REVOKED" ? (
                            <XCircle className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          <span>{dev.status}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-[11px]" style={{ color: "var(--cs-text-primary)" }}>
                        {telemetryText}
                      </td>
                      <td className="py-3 px-3 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                        {dev.lastSeenAt
                          ? new Date(dev.lastSeenAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                          : "—"}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {dev.status === "REVOKED" ? (
                          <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                            Revoked
                          </span>
                        ) : confirmRevokeId === dev.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRevokeDevice(dev.id)}
                              disabled={revokingId === dev.id}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium cursor-pointer"
                            >
                              {revokingId === dev.id ? "Revoking..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(null)}
                              className="px-2 py-1 rounded-lg border text-[11px] cursor-pointer"
                              style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenDiagnostics(dev)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#2F5BFF]/30 text-[#2F5BFF] hover:bg-[#2F5BFF]/10 text-[11px] font-medium cursor-pointer"
                            >
                              <Activity className="w-3 h-3" />
                              <span>Diagnose</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(dev.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-[11px] font-medium cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Revoke</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add Device Modal */}
      {isAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Enroll Remote Device"
            className="cs2-card w-full max-w-lg rounded-2xl p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b" style={{ borderColor: "var(--cs-border)" }}>
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#2F5BFF]" />
                <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Add Remote Device (One-Time Enrollment)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                aria-label="Close modal"
                className="p-1 rounded-lg hover:bg-slate-500/10 cursor-pointer"
                style={{ color: "var(--cs-text-muted)" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!enrollmentData ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium block" style={{ color: "var(--cs-text-secondary)" }}>
                    Device Label (optional)
                  </label>
                  <input
                    type="text"
                    value={deviceLabel}
                    onChange={(e) => setDeviceLabel(e.target.value)}
                    placeholder="e.g. Lab-Workstation-02"
                    className="w-full px-3 py-2 rounded-xl border text-xs focus:outline-none focus:ring-2 focus:ring-[#2F5BFF]"
                    style={{
                      backgroundColor: "var(--cs-bg-input)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
                  />
                </div>

                {!fleetStatus?.running && (
                  <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                    Notice: Your LAN Fleet Receiver is currently OFF. Enable it so the remote device can reach the enrollment endpoint.
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAddOpen(false)}
                    className="px-3.5 py-2 rounded-xl border text-xs font-medium cursor-pointer"
                    style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerateCode}
                    className="px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] text-white text-xs font-medium cursor-pointer"
                  >
                    Generate One-Time Code
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-4 rounded-xl border flex flex-col sm:flex-row items-center justify-between gap-4" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="text-center sm:text-left space-y-1.5 flex-1">
                    <div className="text-[11px] uppercase tracking-wider font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      Single-Use Enrollment Code
                    </div>
                    <div className="text-2xl font-mono font-bold tracking-widest text-[#2F5BFF]">
                      {enrollmentData.code}
                    </div>
                    <div className="flex items-center justify-center sm:justify-start gap-3 text-xs">
                      <span className="inline-flex items-center gap-1" style={{ color: remainingSeconds > 0 ? "var(--cs-text-secondary)" : "#EF4444" }}>
                        <Clock className="w-3.5 h-3.5" />
                        <span>
                          {remainingSeconds > 0 ? `Expires in ${formatCountdown(remainingSeconds)}` : "Expired"}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy("code", enrollmentData.code)}
                        className="inline-flex items-center gap-1 text-[#2F5BFF] font-medium hover:underline cursor-pointer"
                      >
                        {copiedField === "code" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedField === "code" ? "Copied" : "Copy Code"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="shrink-0 flex flex-col items-center gap-1">
                    <QrCodeSvg
                      value={`cybershield://enroll?s=${encodeURIComponent(activeModalIp)}:${enrollmentData.listenPort}&c=${enrollmentData.code}&fp=${encodeURIComponent(activeTlsFp.slice(0, 16))}`}
                      size={112}
                    />
                    <span className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                      Scan / Pair URI
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  {enrollmentData.hostAddresses && enrollmentData.hostAddresses.length > 1 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                        Host LAN Address
                      </span>
                      <select
                        value={activeModalIp}
                        onChange={(e) => setSelectedHostIp(e.target.value)}
                        className="px-2.5 py-1 rounded-lg border text-[11px] font-mono"
                        style={{
                          backgroundColor: "var(--cs-bg-input)",
                          borderColor: "var(--cs-border)",
                          color: "var(--cs-text-primary)",
                        }}
                      >
                        {enrollmentData.hostAddresses.map((ip) => (
                          <option key={ip} value={ip}>
                            {ip}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {singleTokenEnrollCmd && (
                    <>
                      <div className="font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                        1. One-Command Companion Agent Enroll (includes TLS pin &amp; DHCP hostname fallback)
                      </div>
                      <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border font-mono text-[11px]" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}>
                        <span className="break-all select-all">{singleTokenEnrollCmd}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy("singleTokenEnrollCmd", singleTokenEnrollCmd)}
                          className="shrink-0 inline-flex items-center gap-1 text-[#2F5BFF] hover:underline cursor-pointer"
                        >
                          {copiedField === "singleTokenEnrollCmd" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedField === "singleTokenEnrollCmd" ? "Copied" : "Copy"}</span>
                        </button>
                      </div>
                    </>
                  )}

                  <details className="rounded-xl border p-2.5" style={{ borderColor: "var(--cs-border)" }}>
                    <summary className="cursor-pointer font-medium text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      Manual explicit flags (--server / --code / --fingerprint)
                    </summary>
                    <div className="flex items-center justify-between gap-2 pt-2 font-mono text-[11px]" style={{ color: "var(--cs-text-primary)" }}>
                      <span className="break-all select-all">{enrollCmd}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy("enrollCmd", enrollCmd)}
                        className="shrink-0 inline-flex items-center gap-1 text-[#2F5BFF] hover:underline cursor-pointer"
                      >
                        {copiedField === "enrollCmd" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedField === "enrollCmd" ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </details>

                  <div className="font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    2. Start Telemetry Heartbeat Daemon
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border font-mono text-[11px]" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}>
                    <span className="select-all">{runCmd}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy("runCmd", runCmd)}
                      className="shrink-0 inline-flex items-center gap-1 text-[#2F5BFF] hover:underline cursor-pointer"
                    >
                      {copiedField === "runCmd" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedField === "runCmd" ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setIsAddOpen(false)}
                    className="px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] text-white text-xs font-medium cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Remote Device Diagnostics Drawer / Modal */}
      {diagDevice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Remote Device Diagnostics"
        >
          <div
            className="w-full max-w-xl h-full overflow-y-auto p-6 border-l shadow-2xl space-y-5"
            style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b pb-4" style={{ borderColor: "var(--cs-border)" }}>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#2F5BFF] shrink-0" />
                  <h3 className="text-base font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                    {diagDevice.hostname}
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                      diagDevice.status === "ONLINE"
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-slate-500/10 text-slate-500"
                    }`}
                  >
                    {diagDevice.status}
                  </span>
                </div>
                <p className="text-xs mt-1 truncate" style={{ color: "var(--cs-text-secondary)" }}>
                  {diagDevice.osBuild} {diagDevice.arch ? `(${diagDevice.arch})` : ""} · Allowlisted Read-Only Inspector
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDiagDevice(null)}
                className="p-1.5 rounded-lg hover:bg-slate-500/10 cursor-pointer"
                aria-label="Close Diagnostics Drawer"
              >
                <X className="w-4 h-4" style={{ color: "var(--cs-text-secondary)" }} />
              </button>
            </div>

            {/* Trigger & Job Status Bar */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border"
              style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
            >
              <div className="flex items-center gap-2 text-xs">
                <span style={{ color: "var(--cs-text-secondary)" }}>Latest Job:</span>
                {diagData?.latestJobStatus ? (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      diagData.latestJobStatus === "COMPLETED"
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : diagData.latestJobStatus === "FAILED"
                        ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                        : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {diagData.latestJobStatus}
                  </span>
                ) : (
                  <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    None run yet
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleRequestDiagnostic}
                disabled={isRequestingDiag || diagDevice.status === "REVOKED"}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
              >
                {isRequestingDiag ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isRequestingDiag ? "Queuing..." : "Run Remote Diagnostic"}</span>
              </button>
            </div>

            {/* Offline queued banner */}
            {diagDevice.status === "OFFLINE" &&
              (diagData?.latestJobStatus === "PENDING" || diagData?.latestJobStatus === "DELIVERED") && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
                  <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Queued — waiting for next device heartbeat. The companion agent will execute{" "}
                    <code className="font-mono">COLLECT_SYSTEM_DIAGNOSTICS</code> automatically when it reconnects.
                  </span>
                </div>
              )}

            {diagError && (
              <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{diagError}</span>
              </div>
            )}

            {/* Latest Completed Diagnostic Breakdown */}
            {isLoadingDiag && !diagData ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                <Loader2 className="w-4 h-4 animate-spin text-[#2F5BFF]" />
                <span>Loading diagnostic history...</span>
              </div>
            ) : diagData?.latestReport?.report ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    Latest Verified System Report
                  </span>
                  <span style={{ color: "var(--cs-text-muted)" }}>
                    Collected{" "}
                    {diagData.latestReport.report.collectedAt
                      ? new Date(diagData.latestReport.report.collectedAt).toLocaleString()
                      : "—"}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* OS & Uptime */}
                  <div className="p-3.5 rounded-xl border space-y-1.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                    <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      <Server className="w-3.5 h-3.5 text-[#2F5BFF]" />
                      <span>OS & Uptime</span>
                    </div>
                    <div className="text-xs font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                      {diagData.latestReport.report.platform} {diagData.latestReport.report.release} ({diagData.latestReport.report.arch})
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      Uptime: {Math.floor((diagData.latestReport.report.uptimeSeconds || 0) / 3600)}h{" "}
                      {Math.floor(((diagData.latestReport.report.uptimeSeconds || 0) % 3600) / 60)}m · Agent v
                      {diagData.latestReport.report.agentVersion || "2.0.0"}
                    </div>
                  </div>

                  {/* CPU */}
                  <div className="p-3.5 rounded-xl border space-y-1.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                    <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      <Cpu className="w-3.5 h-3.5 text-[#2F5BFF]" />
                      <span>Processor</span>
                    </div>
                    <div className="text-xs font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                      {diagData.latestReport.report.cpu?.model || "Unknown CPU"}
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      {diagData.latestReport.report.cpu?.cores ?? "—"} cores ·{" "}
                      {diagData.latestReport.report.cpu?.speedMhz ?? "—"} MHz
                    </div>
                  </div>

                  {/* Memory */}
                  <div className="p-3.5 rounded-xl border space-y-1.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                    <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      <Activity className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Memory</span>
                    </div>
                    <div className="text-xs font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                      {diagData.latestReport.report.memory?.usedPercent?.toFixed(1) ?? "—"}% used
                    </div>
                    <div className="text-[11px] tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
                      Free {formatBytes(diagData.latestReport.report.memory?.freeBytes)} / Total{" "}
                      {formatBytes(diagData.latestReport.report.memory?.totalBytes)}
                    </div>
                  </div>

                  {/* Disk */}
                  <div className="p-3.5 rounded-xl border space-y-1.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                    <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      <HardDrive className="w-3.5 h-3.5 text-amber-500" />
                      <span>Storage ({diagData.latestReport.report.disk?.root || "Root"})</span>
                    </div>
                    <div className="text-xs font-semibold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                      {diagData.latestReport.report.disk
                        ? `${diagData.latestReport.report.disk.usedPercent.toFixed(1)}% used`
                        : "Unavailable"}
                    </div>
                    <div className="text-[11px] tabular-nums" style={{ color: "var(--cs-text-secondary)" }}>
                      {diagData.latestReport.report.disk
                        ? `Free ${formatBytes(diagData.latestReport.report.disk.freeBytes)} / ${formatBytes(
                            diagData.latestReport.report.disk.totalBytes
                          )}`
                        : "Disk statfs unavailable on host"}
                    </div>
                  </div>
                </div>

                {/* Network Interfaces */}
                <div className="p-3.5 rounded-xl border space-y-2" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--cs-text-muted)" }}>
                    <Network className="w-3.5 h-3.5 text-[#2F5BFF]" />
                    <span>Non-Internal Network Interfaces</span>
                  </div>
                  {diagData.latestReport.report.networkInterfaces &&
                  diagData.latestReport.report.networkInterfaces.length > 0 ? (
                    <div className="space-y-1.5">
                      {diagData.latestReport.report.networkInterfaces.map((nic, idx) => (
                        <div
                          key={`${nic.name}-${nic.address}-${idx}`}
                          className="flex items-center justify-between text-[11px] font-mono"
                          style={{ color: "var(--cs-text-secondary)" }}
                        >
                          <span>
                            {nic.name} ({nic.family})
                          </span>
                          <span style={{ color: "var(--cs-text-primary)" }}>{nic.address}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      No non-internal interfaces reported.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div
                className="p-5 rounded-xl border text-center space-y-2"
                style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
              >
                <Activity className="w-6 h-6 mx-auto" style={{ color: "var(--cs-text-muted)" }} />
                <div className="text-xs font-medium" style={{ color: "var(--cs-text-primary)" }}>
                  No Diagnostic Reports Yet
                </div>
                <p className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                  Click &quot;Run Remote Diagnostic&quot; above to queue a safe, allowlisted{" "}
                  <code className="font-mono">COLLECT_SYSTEM_DIAGNOSTICS</code> inspection for this device.
                </p>
              </div>
            )}

            {/* Auditable Run History */}
            <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
              <h4 className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                Auditable Diagnostic Run History
              </h4>
              {diagData?.history && diagData.history.length > 0 ? (
                <div className="space-y-2">
                  {diagData.history.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs"
                      style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-medium truncate" style={{ color: "var(--cs-text-primary)" }}>
                          {item.action}
                        </div>
                        <div className="text-[10px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                          ID: {item.id.slice(0, 8)}... ·{" "}
                          {item.requestedAt ? new Date(item.requestedAt).toLocaleString() : "—"}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                          item.status === "COMPLETED"
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : item.status === "FAILED"
                            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                            : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                  No diagnostic jobs recorded for this device.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
