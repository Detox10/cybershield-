"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Shield,
  Cpu,
  Globe,
  Mail,
  RotateCcw,
  Download,
  ChevronDown,
  ChevronRight,
  Activity,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  AlertDrawerItem,
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  MiniMap,
  PillFilter,
  StatusPill,
  StatusTone,
  TimelineScrubber,
  TimelineSeverityMarker,
  glassToast,
} from "@/components/glass";

export interface ThreatGraphViewProps {
  onOpenAlert?: (item: AlertDrawerItem) => void;
}

type GraphNodeType = "host" | "process" | "endpoint" | "email";
type GraphStatus = "HEALTHY" | "WARNING" | "CRITICAL";

interface GraphNode {
  id: string;
  type: GraphNodeType;
  title: string;
  subtitle: string;
  status: GraphStatus;
  x: number;
  y: number;
  metrics: Record<string, string | number>;
  raw: Record<string, unknown>;
}

interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  status: GraphStatus;
}

interface OverviewTableRow {
  id: string;
  nodeId: string;
  name: string;
  type: GraphNodeType;
  detail: string;
  status: GraphStatus;
  raw: Record<string, unknown>;
}

const NODE_WIDTH = 196;
const CANVAS_W = 1040;
const CANVAS_H = 560;

const STATUS_TO_TONE: Record<GraphStatus, StatusTone> = {
  HEALTHY: "healthy",
  WARNING: "warn",
  CRITICAL: "critical",
};

const STATUS_TO_PILL_LABEL: Record<GraphStatus, string> = {
  HEALTHY: "Healthy",
  WARNING: "Warn",
  CRITICAL: "Alert",
};

const STATUS_TO_COLOR: Record<GraphStatus, string> = {
  HEALTHY: "#2F5BFF",
  WARNING: "#F59E0B",
  CRITICAL: "#EF4444",
};

const StackedTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="cs-glass-elevated rounded-2xl px-3 py-2 text-xs space-y-1">
      <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
        {label}
      </div>
      {payload.map((entry: any) => (
        <div key={entry.dataKey} className="flex items-center justify-between gap-4 text-[11px]">
          <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-text-secondary)" }}>
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
            <span>{entry.name}</span>
          </span>
          <span className="font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
            {entry.value}
          </span>
        </div>
      ))}
    </div>
  );
};

export const ThreatGraphView: React.FC<ThreatGraphViewProps> = ({ onOpenAlert }) => {
  const {
    hostname,
    osBuild,
    cpuLoad,
    memUsagePercent,
    processes,
    networkConnections,
    incidents,
    scans,
    emails,
    ringBuffer,
    scrubTimestamp,
    setScrubTimestamp,
  } = useTelemetryStore();

  const [typeFilters, setTypeFilters] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>("host-local");
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStateRef = useRef<{ dragging: boolean; startX: number; startY: number; origX: number; origY: number }>({
    dragging: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // Build real topology from processes, netstat connections, and SQLite emails/incidents
  const { nodes, edges } = useMemo(() => {
    const builtNodes: GraphNode[] = [];
    const builtEdges: GraphEdge[] = [];

    const hasCritIncident = incidents.some((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
    const hostStatus: GraphStatus = hasCritIncident
      ? "WARNING"
      : (cpuLoad ?? 0) > 90
      ? "WARNING"
      : "HEALTHY";

    const hostNode: GraphNode = {
      id: "host-local",
      type: "host",
      title: hostname || "Local Workstation",
      subtitle: osBuild || "Windows Host Core",
      status: hostStatus,
      x: CANVAS_W / 2 - NODE_WIDTH / 2,
      y: CANVAS_H / 2 - 48,
      metrics: {
        CPU: cpuLoad !== null ? `${cpuLoad}%` : "—",
        RAM: memUsagePercent !== null ? `${memUsagePercent}%` : "—",
        Sockets: networkConnections.length,
      },
      raw: { hostname, osBuild, cpuLoad, memUsagePercent, activeSockets: networkConnections.length },
    };
    builtNodes.push(hostNode);

    // Map processes by PID and count sockets per PID
    const procByPid = new Map<number, any>();
    for (const p of processes) {
      if (p && typeof p.pid === "number") procByPid.set(p.pid, p);
    }

    const pidConnCount = new Map<number, number>();
    for (const c of networkConnections) {
      if (c && typeof c.pid === "number" && c.pid > 0) {
        pidConnCount.set(c.pid, (pidConnCount.get(c.pid) || 0) + 1);
      }
    }

    // Left column: top 5 active networked processes (fallback to top RAM processes if idle)
    const networkedPids = Array.from(pidConnCount.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([pid]) => procByPid.get(pid) || { pid, name: `PID ${pid}`, memoryMb: 0 });

    const leftProcs =
      networkedPids.length > 0 ? networkedPids : processes.slice(0, 5);

    const leftSpacing = leftProcs.length > 1 ? 390 / (leftProcs.length - 1) : 0;
    leftProcs.forEach((proc, idx) => {
      const nodeId = `proc-${proc.pid}`;
      const sockCount = pidConnCount.get(proc.pid) || 0;
      const procStatus: GraphStatus =
        Number(proc.memoryMb || 0) > 2048 ? "WARNING" : "HEALTHY";
      const y = leftProcs.length === 1 ? CANVAS_H / 2 - 46 : 45 + idx * leftSpacing;
      builtNodes.push({
        id: nodeId,
        type: "process",
        title: proc.name || `PID ${proc.pid}`,
        subtitle: `PID ${proc.pid} • ${proc.memoryMb ?? 0} MB`,
        status: procStatus,
        x: 34,
        y,
        metrics: {
          PID: proc.pid,
          Memory: `${proc.memoryMb ?? 0} MB`,
          Sockets: sockCount,
        },
        raw: proc,
      });

      builtEdges.push({
        id: `edge-${nodeId}-host`,
        sourceId: nodeId,
        targetId: "host-local",
        label: sockCount > 0 ? `${sockCount} socket${sockCount > 1 ? "s" : ""}` : `${proc.memoryMb ?? 0} MB`,
        status: procStatus,
      });
    });

    interface GroupedEndpoint {
      protocol: string;
      remoteAddress: string;
      remotePort: string;
      count: number;
      pids: number[];
    }

    // Group remote endpoints from netstat connections (no invented kbps!)
    const endpointMap = new Map<string, GroupedEndpoint>();
    for (const c of networkConnections) {
      const addr = c.remoteAddress || "0.0.0.0";
      const port = String(c.remotePort || "*");
      const proto = String(c.protocol || "TCP").toUpperCase();
      if (addr === "127.0.0.1" || addr === "::1" || addr === "0.0.0.0") continue;
      const key = `${proto}:${addr}:${port}`;
      const existing: GroupedEndpoint = endpointMap.get(key) || {
        protocol: proto,
        remoteAddress: addr,
        remotePort: port,
        count: 0,
        pids: [],
      };
      existing.count += 1;
      if (c.pid && !existing.pids.includes(c.pid)) existing.pids.push(c.pid);
      endpointMap.set(key, existing);
    }

    const topEndpoints = Array.from(endpointMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    // Recent analyzed email senders (filtered by scrubTimestamp if active)
    const filteredEmails = emails
      .filter((em: any) => {
        if (scrubTimestamp === null || !em.date) return true;
        const ts = new Date(em.date).getTime();
        return Number.isNaN(ts) || ts <= scrubTimestamp;
      })
      .slice(0, 3);

    const rightItems: Array<
      | { kind: "endpoint"; data: GroupedEndpoint }
      | { kind: "email"; data: any }
    > = [
      ...topEndpoints.map((ep) => ({ kind: "endpoint" as const, data: ep })),
      ...filteredEmails.map((em) => ({ kind: "email" as const, data: em })),
    ];

    const rightSpacing = rightItems.length > 1 ? 400 / (rightItems.length - 1) : 0;
    rightItems.forEach((entry, idx) => {
      const y = rightItems.length === 1 ? CANVAS_H / 2 - 46 : 40 + idx * rightSpacing;
      if (entry.kind === "endpoint") {
        const ep = entry.data;
        const nodeId = `ep-${ep.protocol}-${ep.remoteAddress}-${ep.remotePort}`;
        const unusualPort = !["443", "80", "53", "993", "587"].includes(ep.remotePort);
        const epStatus: GraphStatus = unusualPort ? "WARNING" : "HEALTHY";
        builtNodes.push({
          id: nodeId,
          type: "endpoint",
          title: ep.remoteAddress,
          subtitle: `${ep.protocol} :${ep.remotePort} • ${ep.count} conn`,
          status: epStatus,
          x: CANVAS_W - NODE_WIDTH - 34,
          y,
          metrics: {
            Port: `:${ep.remotePort}`,
            Connections: ep.count,
            Protocol: ep.protocol,
          },
          raw: { ...ep },
        });
        builtEdges.push({
          id: `edge-host-${nodeId}`,
          sourceId: "host-local",
          targetId: nodeId,
          label: `${ep.protocol} :${ep.remotePort} • ${ep.count} conn`,
          status: epStatus,
        });
      } else {
        const em = entry.data;
        const nodeId = `email-${em.id}`;
        const risk = String(em.riskLevel || "UNKNOWN").toUpperCase();
        const emStatus: GraphStatus =
          risk === "HIGH_RISK" ? "CRITICAL" : risk === "SUSPICIOUS" ? "WARNING" : "HEALTHY";
        builtNodes.push({
          id: nodeId,
          type: "email",
          title: em.sender || "Email Sender",
          subtitle: em.subject || "(No Subject)",
          status: emStatus,
          x: CANVAS_W - NODE_WIDTH - 34,
          y,
          metrics: {
            Verdict: risk,
            Score: em.riskScore ?? 0,
          },
          raw: em,
        });
        builtEdges.push({
          id: `edge-host-${nodeId}`,
          sourceId: "host-local",
          targetId: nodeId,
          label: `Email • ${risk}`,
          status: emStatus,
        });
      }
    });

    return { nodes: builtNodes, edges: builtEdges };
  }, [
    hostname,
    osBuild,
    cpuLoad,
    memUsagePercent,
    processes,
    networkConnections,
    incidents,
    emails,
    scrubTimestamp,
  ]);

  const visibleNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (typeFilters.length > 0 && !typeFilters.includes(n.type)) return false;
      if (statusFilters.length > 0 && !statusFilters.includes(n.status)) return false;
      return true;
    });
  }, [nodes, typeFilters, statusFilters]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(
    () => edges.filter((e) => visibleNodeIds.has(e.sourceId) && visibleNodeIds.has(e.targetId)),
    [edges, visibleNodeIds]
  );

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleSaveSnapshot = useCallback(() => {
    const snapshot = {
      capturedAt: new Date().toISOString(),
      hostname: hostname || "Local Workstation",
      nodeCount: visibleNodes.length,
      edgeCount: visibleEdges.length,
      nodes: visibleNodes.map(({ id, type, title, subtitle, status, metrics }) => ({
        id,
        type,
        title,
        subtitle,
        status,
        metrics,
      })),
      edges: visibleEdges,
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cybershield-threat-graph-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    glassToast.success("Threat Graph Snapshot Saved", `${visibleNodes.length} nodes & ${visibleEdges.length} edges exported`);
  }, [hostname, visibleNodes, visibleEdges]);

  useEffect(() => {
    const onSave = () => handleSaveSnapshot();
    window.addEventListener("cs2:save-graph-snapshot", onSave);
    return () => window.removeEventListener("cs2:save-graph-snapshot", onSave);
  }, [handleSaveSnapshot]);

  // Stacked severity bar chart data from REAL SQLite/telemetry data
  const stackedData = useMemo(() => {
    const scanLow = scans.filter((s: any) => !s.isMalicious).length;
    const scanHigh = scans.filter((s: any) => s.isMalicious).length;

    const emailLow = emails.filter((e: any) => e.riskLevel === "CLEAN").length;
    const emailMed = emails.filter((e: any) => e.riskLevel === "SUSPICIOUS").length;
    const emailHigh = emails.filter((e: any) => e.riskLevel === "HIGH_RISK").length;

    const incMed = incidents.filter((i) => i.severity === "ELEVATED" || i.severity === "MITIGATED").length;
    const incHigh = incidents.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH").length;

    const netHealthy = nodes.filter((n) => n.type === "endpoint" && n.status === "HEALTHY").length;
    const netWarn = nodes.filter((n) => n.type === "endpoint" && n.status === "WARNING").length;

    return [
      { bucket: "Network", low: netHealthy, medium: netWarn, high: 0 },
      { bucket: "Processes", low: nodes.filter((n) => n.type === "process" && n.status === "HEALTHY").length, medium: nodes.filter((n) => n.type === "process" && n.status === "WARNING").length, high: 0 },
      { bucket: "File Scans", low: scanLow, medium: 0, high: scanHigh },
      { bucket: "Emails", low: emailLow, medium: emailMed, high: emailHigh },
      { bucket: "Incidents", low: 0, medium: incMed, high: incHigh },
    ];
  }, [scans, emails, incidents, nodes]);

  const totalAlertsCount = useMemo(
    () =>
      stackedData.reduce((acc, row) => acc + row.medium + row.high, 0),
    [stackedData]
  );

  const tableRows = useMemo<OverviewTableRow[]>(
    () =>
      visibleNodes.map((n) => ({
        id: n.id,
        nodeId: n.id,
        name: n.title,
        type: n.type,
        detail: n.subtitle,
        status: n.status,
        raw: n.raw,
      })),
    [visibleNodes]
  );

  const tableCols = useMemo<Array<DataTableColumn<OverviewTableRow>>>(
    () => [
      {
        key: "name",
        header: "Service / Node",
        sortable: true,
        sortValue: (r) => r.name,
        render: (r) => (
          <div className="min-w-0">
            <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
              {r.name}
            </div>
            <div className="text-[10px] truncate font-mono" style={{ color: "var(--cs-text-muted)" }}>
              {r.detail}
            </div>
          </div>
        ),
      },
      {
        key: "type",
        header: "Type",
        sortable: true,
        sortValue: (r) => r.type,
        render: (r) => (
          <span className="capitalize text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
            {r.type}
          </span>
        ),
      },
      {
        key: "status",
        header: "Status",
        align: "right",
        sortable: true,
        sortValue: (r) => r.status,
        render: (r) => (
          <StatusPill tone={STATUS_TO_TONE[r.status]} label={STATUS_TO_PILL_LABEL[r.status]} />
        ),
      },
    ],
    []
  );

  const timelineMarkers = useMemo<TimelineSeverityMarker[]>(
    () =>
      emails.slice(0, 12).map((em: any) => ({
        id: `tg-${em.id}`,
        timestamp: em.date ? new Date(em.date).getTime() : Date.now(),
        severity:
          em.riskLevel === "HIGH_RISK"
            ? "critical"
            : em.riskLevel === "SUSPICIOUS"
            ? "warn"
            : "healthy",
        label: em.subject || em.sender,
      })),
    [emails]
  );

  return (
    <div className="space-y-4">
      {/* Graph Toolbar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PillFilter
            label="Node Type"
            options={[
              { id: "host", label: "Local Host", count: nodes.filter((n) => n.type === "host").length },
              { id: "process", label: "Network Process", count: nodes.filter((n) => n.type === "process").length },
              { id: "endpoint", label: "Remote Endpoint", count: nodes.filter((n) => n.type === "endpoint").length },
              { id: "email", label: "Email Sender", count: nodes.filter((n) => n.type === "email").length },
            ]}
            selected={typeFilters}
            onChange={setTypeFilters}
          />
          <PillFilter
            label="Status"
            options={[
              { id: "CRITICAL", label: "Alert", count: nodes.filter((n) => n.status === "CRITICAL").length },
              { id: "WARNING", label: "Warn", count: nodes.filter((n) => n.status === "WARNING").length },
              { id: "HEALTHY", label: "Healthy", count: nodes.filter((n) => n.status === "HEALTHY").length },
            ]}
            selected={statusFilters}
            onChange={setStatusFilters}
          />
          <GlassButton variant="secondary" size="sm" onClick={handleResetView} icon={<RotateCcw className="w-3.5 h-3.5" />}>
            Reset View
          </GlassButton>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <TimelineScrubber
            compact
            windowId="5m"
            scrubTimestamp={scrubTimestamp}
            onScrubChange={setScrubTimestamp}
            markers={timelineMarkers}
            sampleTimestamps={ringBuffer.map((s) => s.timestamp)}
          />
          <GlassButton variant="primary" size="sm" onClick={handleSaveSnapshot} icon={<Download className="w-3.5 h-3.5" />}>
            Save Snapshot
          </GlassButton>
        </div>
      </GlassCard>

      {/* Main Interactive Graph Canvas + Bottom-Left MiniMap */}
      <GlassCard padding="none" className="relative overflow-hidden">
        <div
          className="relative w-full h-[500px] overflow-hidden cursor-grab active:cursor-grabbing select-none"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("[data-graph-node]")) return;
            dragStateRef.current = {
              dragging: true,
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            };
          }}
          onPointerMove={(e) => {
            if (!dragStateRef.current.dragging) return;
            setPan({
              x: dragStateRef.current.origX + (e.clientX - dragStateRef.current.startX),
              y: dragStateRef.current.origY + (e.clientY - dragStateRef.current.startY),
            });
          }}
          onPointerUp={() => {
            dragStateRef.current.dragging = false;
          }}
          onPointerLeave={() => {
            dragStateRef.current.dragging = false;
          }}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              setZoom((z) =>
                Math.min(1.8, Math.max(0.55, Number((z - Math.sign(e.deltaY) * 0.1).toFixed(2))))
              );
            }
          }}
        >
          {/* Transformed Graph Layer */}
          <div
            className="absolute inset-0 origin-center transition-transform duration-75"
            style={{
              width: CANVAS_W,
              height: CANVAS_H,
              left: "50%",
              top: "50%",
              marginLeft: -CANVAS_W / 2,
              marginTop: -CANVAS_H / 2,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
          >
            {/* Curved Bezier Edges */}
            <svg width={CANVAS_W} height={CANVAS_H} className="absolute inset-0 pointer-events-none">
              {visibleEdges.map((edge) => {
                const src = visibleNodes.find((n) => n.id === edge.sourceId);
                const tgt = visibleNodes.find((n) => n.id === edge.targetId);
                if (!src || !tgt) return null;

                const sx = src.x + NODE_WIDTH / 2;
                const sy = src.y + 42;
                const tx = tgt.x + NODE_WIDTH / 2;
                const ty = tgt.y + 42;
                const c1x = sx + (tx - sx) * 0.45;
                const c2x = sx + (tx - sx) * 0.55;
                const d = `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`;

                const isConnectedToSelected =
                  edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId;
                const strokeColor =
                  edge.status === "CRITICAL"
                    ? "#EF4444"
                    : edge.status === "WARNING"
                    ? "#F59E0B"
                    : isConnectedToSelected
                    ? "#2F5BFF"
                    : "#94A3B8";

                return (
                  <path
                    key={edge.id}
                    d={d}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isConnectedToSelected ? 2.5 : 1.75}
                    strokeOpacity={isConnectedToSelected ? 0.95 : 0.55}
                  />
                );
              })}
            </svg>

            {/* Frosted Pill Edge Labels */}
            {visibleEdges.map((edge) => {
              const src = visibleNodes.find((n) => n.id === edge.sourceId);
              const tgt = visibleNodes.find((n) => n.id === edge.targetId);
              if (!src || !tgt) return null;
              const mx = (src.x + NODE_WIDTH / 2 + tgt.x + NODE_WIDTH / 2) / 2;
              const my = (src.y + 42 + tgt.y + 42) / 2;
              return (
                <div
                  key={`lbl-${edge.id}`}
                  className="absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded-full text-[10px] font-mono whitespace-nowrap pointer-events-none cs-glass-elevated"
                  style={{ left: mx, top: my, color: "var(--cs-text-secondary)" }}
                >
                  {edge.label}
                </div>
              );
            })}

            {/* 196px Frosted Glass Node Cards */}
            {visibleNodes.map((node) => {
              const isSelected = node.id === selectedNodeId;
              const isCollapsed = Boolean(collapsedNodes[node.id]);
              const NodeIcon =
                node.type === "host"
                  ? Shield
                  : node.type === "process"
                  ? Cpu
                  : node.type === "email"
                  ? Mail
                  : Globe;

              return (
                <div
                  key={node.id}
                  data-graph-node="true"
                  onClick={() => setSelectedNodeId(node.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedNodeId(node.id);
                    }
                  }}
                  style={{
                    width: NODE_WIDTH,
                    left: node.x,
                    top: node.y,
                    borderColor: isSelected ? "var(--cs-accent)" : "var(--cs-border)",
                    boxShadow: isSelected
                      ? "0 0 0 2px var(--cs-accent), var(--cs-shadow-float)"
                      : "var(--cs-shadow-card)",
                  }}
                  className="absolute rounded-2xl p-3 cs-glass-elevated transition-shadow cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor:
                            node.type === "host" ? "var(--cs-accent)" : "var(--cs-accent-bg)",
                          color: node.type === "host" ? "#FFFFFF" : "var(--cs-accent)",
                        }}
                      >
                        <NodeIcon className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div
                          className="text-xs font-bold truncate"
                          style={{ color: "var(--cs-text-primary)" }}
                        >
                          {node.title}
                        </div>
                        <div
                          className="text-[10px] truncate font-mono"
                          style={{ color: "var(--cs-text-muted)" }}
                        >
                          {node.subtitle}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsedNodes((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
                      }}
                      aria-label={isCollapsed ? `Expand ${node.title}` : `Collapse ${node.title}`}
                      className="p-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
                      style={{ color: "var(--cs-text-muted)" }}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {!isCollapsed && (
                    <div
                      className="mt-2.5 pt-2 border-t flex items-center justify-between gap-2"
                      style={{ borderColor: "var(--cs-border-subtle)" }}
                    >
                      <StatusPill
                        tone={STATUS_TO_TONE[node.status]}
                        label={STATUS_TO_PILL_LABEL[node.status]}
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenAlert?.({
                            id: `node-${node.id}`,
                            kind: "node",
                            title: node.title,
                            subtitle: node.subtitle,
                            severity: node.status,
                            source: `Threat Graph (${node.type})`,
                            evidence: { metrics: node.metrics, details: node.raw },
                          });
                        }}
                        className="text-[10px] font-semibold hover:underline cursor-pointer"
                        style={{ color: "var(--cs-accent)" }}
                      >
                        Inspect
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom-Left MiniMap Overlay */}
          <div className="absolute left-4 bottom-4 z-20">
            <MiniMap
              zoom={zoom}
              onZoomChange={setZoom}
              panX={pan.x}
              panY={pan.y}
              canvasWidth={CANVAS_W}
              canvasHeight={CANVAS_H}
              nodes={visibleNodes.map((n) => ({
                id: n.id,
                x: n.x + NODE_WIDTH / 2,
                y: n.y + 40,
                color: STATUS_TO_COLOR[n.status],
              }))}
            />
          </div>
        </div>
      </GlassCard>

      {/* Bottom Dock: Left Stacked Severity Chart + Right Service & Connection Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left: Stacked Bar Chart with Floating White Glass Callout */}
        <div className="lg:col-span-5">
          <GlassCard
            title="Severity Distribution"
            subtitle="Real counts across host sockets, processes, scans & emails"
            className="h-full relative"
          >
            <div className="relative h-[240px]">
              {/* Floating White Callout */}
              <div className="absolute top-1 right-2 z-10 cs-glass-elevated rounded-2xl px-3.5 py-2 flex items-center gap-2">
                <Activity
                  className="w-3.5 h-3.5"
                  style={{ color: totalAlertsCount > 0 ? "var(--cs-warning)" : "var(--cs-healthy)" }}
                />
                <div className="text-xs font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
                  {totalAlertsCount} Alert{totalAlertsCount === 1 ? "" : "s"} —{" "}
                  <span style={{ color: totalAlertsCount === 0 ? "var(--cs-healthy-text)" : "var(--cs-warning-text)" }}>
                    {totalAlertsCount === 0 ? "Excellent" : "Review"}
                  </span>
                </div>
              </div>

              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stackedData} margin={{ top: 24, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--cs-border-subtle)" vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tick={{ fontSize: 10, fill: "var(--cs-text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: "var(--cs-text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<StackedTooltip />} />
                  <Bar dataKey="low" stackId="sev" name="Low / Healthy" fill="#2F5BFF" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="medium" stackId="sev" name="Warn / Medium" fill="#F59E0B" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="high" stackId="sev" name="Alert / High" fill="#EF4444" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </GlassCard>
        </div>

        {/* Right: Service and Connection Overview Table */}
        <div className="lg:col-span-7">
          <GlassCard
            title="Service & Connection Overview"
            subtitle="Click any row to highlight node on the graph and inspect evidence"
            className="h-full"
          >
            <DataTable<OverviewTableRow>
              rows={tableRows}
              columns={tableCols}
              getRowKey={(r) => r.id}
              selectedKey={selectedNodeId}
              height={240}
              rowHeight={46}
              onRowClick={(row) => {
                setSelectedNodeId(row.nodeId);
                onOpenAlert?.({
                  id: `node-${row.nodeId}`,
                  kind: "node",
                  title: row.name,
                  subtitle: row.detail,
                  severity: row.status,
                  source: `Threat Graph (${row.type})`,
                  evidence: row.raw,
                });
              }}
              emptyTitle="No active nodes matched filters"
              emptyDescription="Reset Node Type or Status filters above to inspect host connections."
            />
          </GlassCard>
        </div>
      </div>
    </div>
  );
};
