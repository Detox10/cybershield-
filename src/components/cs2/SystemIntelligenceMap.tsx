"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  Cpu,
  Database,
  Mail,
  Globe,
  Shield,
  Layout,
  Server,
  Activity,
  ArrowRight,
  Clock,
} from "lucide-react";
import {
  Cs2Tab,
  HealthMapEdge,
  HealthMapNode,
  HealthNodeStatus,
  SystemHealthMapPayload,
} from "./types";

interface SystemIntelligenceMapProps {
  onNavigateTab: (tab: Cs2Tab) => void;
}

interface NodeLayout {
  x: number; // center-left anchor in 0..920 SVG viewBox
  y: number;
  w: number;
  h: number;
}

const NODE_LAYOUT: Record<string, NodeLayout> = {
  "renderer-ui": { x: 24, y: 76, w: 210, h: 86 },
  "extension-bridge": { x: 24, y: 266, w: 210, h: 86 },
  "electron-ipc": { x: 334, y: 76, w: 224, h: 86 },
  "email-engine": { x: 334, y: 266, w: 224, h: 86 },
  "telemetry-engine": { x: 656, y: 18, w: 236, h: 78 },
  "resource-governor": { x: 656, y: 112, w: 236, h: 78 },
  "diagnostics-engine": { x: 656, y: 206, w: 236, h: 78 },
  "sqlite-db": { x: 656, y: 300, w: 236, h: 78 },
};

const NODE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "renderer-ui": Layout,
  "electron-ipc": Server,
  "telemetry-engine": Cpu,
  "resource-governor": Activity,
  "diagnostics-engine": Shield,
  "sqlite-db": Database,
  "email-engine": Mail,
  "extension-bridge": Globe,
};

function getStatusStyles(status: HealthNodeStatus) {
  switch (status) {
    case "HEALTHY":
      return {
        badge: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
        dot: "bg-emerald-500",
        stroke: "#10B981",
        Icon: CheckCircle2,
      };
    case "WARNING":
    case "DEGRADED":
      return {
        badge: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25",
        dot: "bg-amber-500",
        stroke: "#F59E0B",
        Icon: AlertTriangle,
      };
    case "FAILED":
    case "DISCONNECTED":
      return {
        badge: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25",
        dot: "bg-rose-500",
        stroke: "#EF4444",
        Icon: XCircle,
      };
    default:
      return {
        badge: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25",
        dot: "bg-slate-400",
        stroke: "#94A3B8",
        Icon: HelpCircle,
      };
  }
}

export const SystemIntelligenceMap: React.FC<SystemIntelligenceMapProps> = ({
  onNavigateTab,
}) => {
  const [healthMap, setHealthMap] = useState<SystemHealthMapPayload | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string>("electron-ipc");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [ipcUnavailable, setIpcUnavailable] = useState<boolean>(false);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<"name" | "status" | "latency">("name");

  const fetchHealthMap = useCallback(async () => {
    setIsLoading(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (!cy?.getSystemHealthMap) {
        // Fallback try /api/system/health-map in case bridged
        const res = await fetch("/api/system/health-map").catch(() => null);
        if (!res || !res.ok) {
          setIpcUnavailable(true);
          setHealthMap(null);
          return;
        }
        const json = await res.json();
        if (!json || !Array.isArray(json.nodes)) {
          setIpcUnavailable(true);
          setHealthMap(null);
          return;
        }
        setIpcUnavailable(false);
        setHealthMap(json);
        return;
      }

      const data: SystemHealthMapPayload = await cy.getSystemHealthMap();
      if (!data || !Array.isArray(data.nodes)) {
        setIpcUnavailable(true);
        setHealthMap(null);
        return;
      }
      setIpcUnavailable(false);
      setHealthMap(data);
    } catch (err) {
      console.error("Failed to fetch system health map:", err);
      setIpcUnavailable(true);
      setHealthMap(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHealthMap();
  }, [fetchHealthMap]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(fetchHealthMap, 10000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchHealthMap]);

  const selectedNode: HealthMapNode | null = useMemo(() => {
    if (!healthMap) return null;
    return (
      healthMap.nodes.find((n) => n.id === selectedNodeId) ||
      healthMap.nodes[0] ||
      null
    );
  }, [healthMap, selectedNodeId]);

  const connectedIds = useMemo(() => {
    const ids = new Set<string>();
    if (!healthMap || !selectedNode) return ids;
    ids.add(selectedNode.id);
    for (const edge of healthMap.edges) {
      if (edge.source === selectedNode.id) ids.add(edge.target);
      if (edge.target === selectedNode.id) ids.add(edge.source);
    }
    return ids;
  }, [healthMap, selectedNode]);

  const upstreamByNode = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!healthMap) return map;
    for (const edge of healthMap.edges) {
      const existing = map.get(edge.target) || [];
      existing.push(edge.source);
      map.set(edge.target, existing);
    }
    return map;
  }, [healthMap]);

  const sortedNodes = useMemo(() => {
    if (!healthMap) return [];
    const copy = [...healthMap.nodes];
    if (sortBy === "latency") {
      copy.sort((a, b) => (b.latencyMs ?? -1) - (a.latencyMs ?? -1));
    } else if (sortBy === "status") {
      copy.sort((a, b) => a.status.localeCompare(b.status));
    } else {
      copy.sort((a, b) => a.name.localeCompare(b.name));
    }
    return copy;
  }, [healthMap, sortBy]);

  if (ipcUnavailable) {
    return (
      <div className="cs2-card rounded-2xl p-8 text-center space-y-3">
        <XCircle className="w-8 h-8 text-rose-500 mx-auto" />
        <h2 className="text-base font-semibold" style={{ color: "var(--cs-text-primary)" }}>
          Desktop IPC Unavailable
        </h2>
        <p className="text-xs max-w-md mx-auto" style={{ color: "var(--cs-text-secondary)" }}>
          The live System Intelligence Map requires the Electron desktop IPC channel (<code>system:getHealthMap</code>). Launch CyberShield inside the desktop app to inspect real subsystem latency and dependency health.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={fetchHealthMap}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] text-white text-xs font-medium cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    );
  }

  const summary = healthMap?.summary;
  const warnDegradedCount = (summary?.warning ?? 0) + (summary?.degraded ?? 0) + (summary?.notConfigured ?? 0);
  const failedDisconnCount = (summary?.failed ?? 0) + (summary?.disconnected ?? 0);

  return (
    <div className="space-y-5">
      {/* Top Summary Strip */}
      <section
        aria-label="Subsystem Health Summary"
        className="cs2-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="px-3.5 py-2 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>Components</div>
            <div className="text-lg font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
              {summary?.total ?? "—"}
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400">Healthy</div>
            <div className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {summary?.healthy ?? "—"}
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-xl border border-amber-500/20 bg-amber-500/5">
            <div className="text-[11px] text-amber-600 dark:text-amber-400">Warning / Degraded</div>
            <div className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
              {healthMap ? warnDegradedCount : "—"}
            </div>
          </div>

          <div className="px-3.5 py-2 rounded-xl border border-rose-500/20 bg-rose-500/5">
            <div className="text-[11px] text-rose-600 dark:text-rose-400">Failed / Disconnected</div>
            <div className="text-lg font-bold tabular-nums text-rose-600 dark:text-rose-400">
              {healthMap ? failedDisconnCount : "—"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: "var(--cs-text-secondary)" }}>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-slate-300 text-[#2F5BFF] focus:ring-[#2F5BFF]"
            />
            <span>Auto-refresh (10s)</span>
          </label>

          <button
            type="button"
            onClick={fetchHealthMap}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-60 text-white text-xs font-medium shadow-sm transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>{isLoading ? "Measuring..." : "Refresh Health"}</span>
          </button>
        </div>
      </section>

      {/* Main Graph Canvas + Component Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Interactive Node-and-Edge Canvas (8 cols) */}
        <div className="xl:col-span-8 cs2-card rounded-2xl p-5 space-y-3 overflow-x-auto">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold tracking-tight" style={{ color: "var(--cs-text-primary)" }}>
                Live Subsystem Dependency Graph
              </h2>
              <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Click any component node to inspect measured latency, error state, and upstream/downstream links.
              </p>
            </div>
            {healthMap?.timestamp && (
              <span className="text-[11px] inline-flex items-center gap-1" style={{ color: "var(--cs-text-muted)" }}>
                <Clock className="w-3 h-3" />
                <span>{new Date(healthMap.timestamp).toLocaleTimeString()}</span>
              </span>
            )}
          </div>

          <div className="relative min-w-[780px] h-[396px] rounded-xl border overflow-hidden" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
            {/* SVG Dependency Edges Layer */}
            <svg
              viewBox="0 0 920 396"
              className="absolute inset-0 w-full h-full pointer-events-none"
              aria-hidden="true"
            >
              <defs>
                <marker id="arrow-healthy" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                  <polygon points="0 0, 7 3.5, 0 7" fill="#10B981" />
                </marker>
                <marker id="arrow-degraded" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                  <polygon points="0 0, 7 3.5, 0 7" fill="#F59E0B" />
                </marker>
                <marker id="arrow-failed" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                  <polygon points="0 0, 7 3.5, 0 7" fill="#EF4444" />
                </marker>
              </defs>

              {healthMap?.edges.map((edge: HealthMapEdge) => {
                const src = NODE_LAYOUT[edge.source];
                const dst = NODE_LAYOUT[edge.target];
                if (!src || !dst) return null;

                const isHighlighted =
                  !selectedNode ||
                  edge.source === selectedNode.id ||
                  edge.target === selectedNode.id;

                // Connect from right center of source to left center of target (or bottom-to-top if same column)
                const sameColumn = Math.abs(src.x - dst.x) < 20;
                const x1 = sameColumn ? src.x + src.w / 2 : src.x + src.w;
                const y1 = sameColumn ? src.y : src.y + src.h / 2;
                const x2 = sameColumn ? dst.x + dst.w / 2 : dst.x;
                const y2 = sameColumn ? dst.y + dst.h : dst.y + dst.h / 2;

                const mx = (x1 + x2) / 2;
                const path = sameColumn
                  ? `M ${x1} ${y1} C ${x1 - 50} ${(y1 + y2) / 2}, ${x2 - 50} ${(y1 + y2) / 2}, ${x2} ${y2}`
                  : `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;

                const color =
                  edge.status === "FAILED"
                    ? "#EF4444"
                    : edge.status === "DEGRADED"
                    ? "#F59E0B"
                    : "#10B981";
                const marker =
                  edge.status === "FAILED"
                    ? "url(#arrow-failed)"
                    : edge.status === "DEGRADED"
                    ? "url(#arrow-degraded)"
                    : "url(#arrow-healthy)";

                return (
                  <g key={edge.id} opacity={isHighlighted ? 0.95 : 0.2}>
                    <path
                      d={path}
                      fill="none"
                      stroke={color}
                      strokeWidth={isHighlighted ? 2.2 : 1.4}
                      strokeDasharray={edge.status === "FAILED" ? "5 4" : undefined}
                      markerEnd={marker}
                    />
                  </g>
                );
              })}
            </svg>

            {/* Interactive Node Cards */}
            {healthMap?.nodes.map((node) => {
              const layout = NODE_LAYOUT[node.id];
              if (!layout) return null;
              const style = getStatusStyles(node.status);
              const Icon = NODE_ICONS[node.id] || Server;
              const isSelected = selectedNode?.id === node.id;
              const isRelated = connectedIds.has(node.id);

              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedNodeId(node.id)}
                  style={{
                    left: `${(layout.x / 920) * 100}%`,
                    top: `${(layout.y / 396) * 100}%`,
                    width: `${(layout.w / 920) * 100}%`,
                    height: `${(layout.h / 396) * 100}%`,
                    backgroundColor: "var(--cs-glass-elevated)",
                    borderColor: isSelected ? "#2F5BFF" : "var(--cs-border)",
                  }}
                  className={`absolute rounded-xl border p-2.5 text-left transition-all cursor-pointer flex flex-col justify-between focus:outline-none focus:ring-2 focus:ring-[#2F5BFF] ${
                    isSelected
                      ? "ring-2 ring-[#2F5BFF]/30 shadow-md z-10"
                      : isRelated
                      ? "shadow-sm"
                      : "opacity-55 hover:opacity-100"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className="w-3.5 h-3.5 text-[#2F5BFF] shrink-0" />
                      <span
                        className="text-[11px] font-semibold truncate"
                        style={{ color: "var(--cs-text-primary)" }}
                        title={node.name}
                      >
                        {node.name}
                      </span>
                    </div>
                    <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
                  </div>

                  <div className="flex items-center justify-between gap-1 pt-1">
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-medium border ${style.badge}`}>
                      {node.status}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums" style={{ color: "var(--cs-text-muted)" }}>
                      {node.latencyMs !== null ? `${node.latencyMs}ms` : "—"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Component Inspector Panel (4 cols) */}
        <aside
          aria-label="Component Inspector"
          className="xl:col-span-4 cs2-card rounded-2xl p-5 space-y-4"
        >
          {selectedNode ? (
            <>
              <div className="flex items-start justify-between gap-3 pb-3 border-b" style={{ borderColor: "var(--cs-border)" }}>
                <div className="min-w-0">
                  <span className="text-[10px] font-medium uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
                    {selectedNode.category}
                  </span>
                  <h3 className="text-sm font-semibold truncate mt-0.5" style={{ color: "var(--cs-text-primary)" }}>
                    {selectedNode.name}
                  </h3>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${getStatusStyles(selectedNode.status).badge}`}>
                  {selectedNode.status}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>Measured Latency</div>
                  <div className="font-semibold tabular-nums mt-0.5" style={{ color: "var(--cs-text-primary)" }}>
                    {selectedNode.latencyMs !== null ? `${selectedNode.latencyMs} ms` : "N/A"}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>Last Success</div>
                  <div className="font-semibold tabular-nums mt-0.5 truncate" style={{ color: "var(--cs-text-primary)" }}>
                    {selectedNode.lastSuccessAt
                      ? new Date(selectedNode.lastSuccessAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                      : "None"}
                  </div>
                </div>
              </div>

              {selectedNode.lastError && (
                <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
                  <div className="font-semibold text-[11px] mb-0.5">Observed Notice / Error</div>
                  <p className="text-[11px] leading-relaxed break-words">{selectedNode.lastError}</p>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                  Runtime Metrics
                </div>
                <div className="rounded-xl border divide-y text-xs" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  {Object.entries(selectedNode.metrics || {}).length === 0 ? (
                    <div className="p-2.5 text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      No metrics reported
                    </div>
                  ) : (
                    Object.entries(selectedNode.metrics).map(([k, v]) => (
                      <div key={k} className="px-3 py-2 flex items-center justify-between gap-2" style={{ borderColor: "var(--cs-border)" }}>
                        <span className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>{k}</span>
                        <span className="font-mono text-[11px] font-medium truncate max-w-[160px]" style={{ color: "var(--cs-text-primary)" }}>
                          {String(v)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                  Dependencies ({selectedNode.dependencies.length})
                </div>
                {selectedNode.dependencies.length === 0 ? (
                  <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>Leaf subsystem (no downstream dependencies)</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNode.dependencies.map((depId) => (
                      <button
                        key={depId}
                        type="button"
                        onClick={() => setSelectedNodeId(depId)}
                        className="px-2 py-1 rounded-lg text-[11px] border hover:border-[#2F5BFF] transition-colors cursor-pointer"
                        style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                      >
                        {depId}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Safe Actions */}
              <div className="pt-2 border-t flex flex-wrap gap-2" style={{ borderColor: "var(--cs-border)" }}>
                <button
                  type="button"
                  onClick={fetchHealthMap}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2F5BFF] hover:bg-[#2248E0] text-white text-xs font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Re-check Component</span>
                </button>

                {selectedNode.id === "diagnostics-engine" && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("diagnostics")}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
                  >
                    <span>Open Diagnostics</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
                {selectedNode.id === "resource-governor" && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("settings")}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
                  >
                    <span>Open Settings</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
                {(selectedNode.id === "email-engine" || selectedNode.id === "extension-bridge") && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("email")}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
                  >
                    <span>Open Email Security</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs" style={{ color: "var(--cs-text-muted)" }}>
              Select a component node to inspect details.
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Service Overview Table */}
      <section className="cs2-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-semibold tracking-tight" style={{ color: "var(--cs-text-primary)" }}>
            Service Overview
          </h3>
          <div className="flex items-center gap-1.5 text-xs">
            <span style={{ color: "var(--cs-text-muted)" }}>Sort by:</span>
            {(["name", "status", "latency"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortBy(key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer ${
                  sortBy === key ? "bg-[#2F5BFF] text-white" : "hover:bg-slate-500/10"
                }`}
                style={sortBy !== key ? { color: "var(--cs-text-secondary)" } : undefined}
              >
                {key}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b text-[11px]" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}>
                <th className="py-2.5 px-3 font-medium">Component</th>
                <th className="py-2.5 px-3 font-medium">Category</th>
                <th className="py-2.5 px-3 font-medium">Upstream Source</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "var(--cs-border)" }}>
              {sortedNodes.map((node) => {
                const style = getStatusStyles(node.status);
                const upstream = upstreamByNode.get(node.id) || [];
                const isSelected = selectedNode?.id === node.id;

                return (
                  <tr
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? "bg-[#2F5BFF]/5" : "hover:bg-slate-500/5"
                    }`}
                  >
                    <td className="py-2.5 px-3 font-medium" style={{ color: "var(--cs-text-primary)" }}>
                      {node.name}
                    </td>
                    <td className="py-2.5 px-3" style={{ color: "var(--cs-text-secondary)" }}>
                      {node.category}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      {upstream.length > 0 ? upstream.join(", ") : "Entrypoint"}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${style.badge}`}>
                        {node.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                      {node.latencyMs !== null ? `${node.latencyMs} ms` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
