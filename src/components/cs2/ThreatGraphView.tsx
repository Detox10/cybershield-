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
  ChevronUp,
  Plus,
  Minus,
  Activity,
  Ban,
  CheckCircle2,
  Bookmark,
  FolderOpen,
} from "lucide-react";
import { ConsentConfirmDialog } from "./ConsentConfirmDialog";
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
  group: "host" | "processes" | "endpoints" | "emails";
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

const NODE_WIDTH = 204;
const CANVAS_W = 1080;
const CANVAS_H = 560;

const STATUS_TO_TONE: Record<GraphStatus, StatusTone> = {
  HEALTHY: "healthy",
  WARNING: "warn",
  CRITICAL: "critical",
};

const STATUS_TO_PILL_LABEL: Record<GraphStatus, string> = {
  HEALTHY: "OK",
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
    recordPolicyAction,
    policyActions,
  } = useTelemetryStore();

  const [typeFilters, setTypeFilters] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>("host-local");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [customPositions, setCustomPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [zoom, setZoom] = useState<number>(0.92);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [bottomDockOpen, setBottomDockOpen] = useState<boolean>(true);
  const [selectedTableKeys, setSelectedTableKeys] = useState<string[]>([]);
  const [savedViewsMap, setSavedViewsMap] = useState<Record<string, any>>({});
  const savedViewNames = useMemo(() => Object.keys(savedViewsMap), [savedViewsMap]);
  const [graphConsent, setGraphConsent] = useState<{
    title: string;
    targetLabel: string;
    effectDescription: string;
    requiresUac?: boolean;
    danger?: boolean;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);
  const [isExecutingGraphRem, setIsExecutingGraphRem] = useState(false);

  useEffect(() => {
    const loadViews = async () => {
      try {
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        const map = cy?.getGraphViews
          ? await cy.getGraphViews()
          : await fetch("/api/persistence/graph-views").then((r) => (r.ok ? r.json() : {}));
        if (map && typeof map === "object") setSavedViewsMap(map);
      } catch (_) {}
    };
    loadViews();
  }, []);

  const dragStateRef = useRef<{
    kind: "pan" | "node" | null;
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ kind: null, startX: 0, startY: 0, origX: 0, origY: 0 });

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

    const hostPos = customPositions["host-local"] || { x: CANVAS_W / 2 - NODE_WIDTH / 2, y: 120 };
    builtNodes.push({
      id: "host-local",
      type: "host",
      group: "host",
      title: hostname || "Local Workstation",
      subtitle: osBuild || "Windows Host Core",
      status: hostStatus,
      x: hostPos.x,
      y: hostPos.y,
      metrics: {
        CPU: cpuLoad !== null ? `${cpuLoad}%` : "—",
        RAM: memUsagePercent !== null ? `${memUsagePercent}%` : "—",
        Sockets: networkConnections.length,
      },
      raw: { hostname, osBuild, cpuLoad, memUsagePercent, activeSockets: networkConnections.length },
    });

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

    const networkedPids = Array.from(pidConnCount.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([pid]) => procByPid.get(pid) || { pid, name: `PID ${pid}`, memoryMb: 0 });

    const leftProcs = networkedPids.length > 0 ? networkedPids : processes.slice(0, 4);

    if (collapsedGroups["processes"]) {
      const grpPos = customPositions["group-processes"] || { x: 46, y: 165 };
      builtNodes.push({
        id: "group-processes",
        type: "process",
        group: "processes",
        title: `Host Processes (${leftProcs.length})`,
        subtitle: "Collapsed process group",
        status: "HEALTHY",
        x: grpPos.x,
        y: grpPos.y,
        metrics: { Processes: leftProcs.length },
        raw: { groupedProcesses: leftProcs },
      });
      builtEdges.push({
        id: "edge-grp-proc-host",
        sourceId: "group-processes",
        targetId: "host-local",
        label: `${leftProcs.length} procs`,
        status: "HEALTHY",
      });
    } else {
      leftProcs.forEach((proc, idx) => {
        const nodeId = `proc-${proc.pid}`;
        const sockCount = pidConnCount.get(proc.pid) || 0;
        const procStatus: GraphStatus = Number(proc.memoryMb || 0) > 2048 ? "WARNING" : "HEALTHY";
        const pos = customPositions[nodeId] || { x: 46, y: 105 + idx * 92 };
        builtNodes.push({
          id: nodeId,
          type: "process",
          group: "processes",
          title: proc.name || `PID ${proc.pid}`,
          subtitle: `PID ${proc.pid} • ${proc.memoryMb ?? 0} MB`,
          status: procStatus,
          x: pos.x,
          y: pos.y,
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
    }

    // Remote endpoints grouped from netstat connections
    const endpointMap = new Map<string, { protocol: string; remoteAddress: string; remotePort: string; count: number; pids: number[] }>();
    for (const c of networkConnections) {
      const addr = c.remoteAddress || "0.0.0.0";
      const port = String(c.remotePort || "*");
      const proto = String(c.protocol || "TCP").toUpperCase();
      if (addr === "127.0.0.1" || addr === "::1" || addr === "0.0.0.0") continue;
      const key = `${proto}:${addr}:${port}`;
      const existing = endpointMap.get(key) || { protocol: proto, remoteAddress: addr, remotePort: port, count: 0, pids: [] as number[] };
      existing.count += 1;
      if (c.pid && !existing.pids.includes(c.pid)) existing.pids.push(c.pid);
      endpointMap.set(key, existing);
    }

    const topEndpoints = Array.from(endpointMap.values()).sort((a, b) => b.count - a.count).slice(0, 3);
    if (collapsedGroups["endpoints"]) {
      const grpPos = customPositions["group-endpoints"] || { x: CANVAS_W - NODE_WIDTH - 46, y: 110 };
      builtNodes.push({
        id: "group-endpoints",
        type: "endpoint",
        group: "endpoints",
        title: `Remote Endpoints (${topEndpoints.length})`,
        subtitle: "Collapsed socket targets",
        status: "HEALTHY",
        x: grpPos.x,
        y: grpPos.y,
        metrics: { Targets: topEndpoints.length },
        raw: { endpoints: topEndpoints },
      });
      builtEdges.push({
        id: "edge-host-grp-ep",
        sourceId: "host-local",
        targetId: "group-endpoints",
        label: `${networkConnections.length} netstat`,
        status: "HEALTHY",
      });
    } else {
      topEndpoints.forEach((ep, idx) => {
        const nodeId = `ep-${ep.protocol}-${ep.remoteAddress}-${ep.remotePort}`;
        const unusualPort = !["443", "80", "53", "993", "587"].includes(ep.remotePort);
        const epStatus: GraphStatus = unusualPort ? "WARNING" : "HEALTHY";
        const pos = customPositions[nodeId] || { x: CANVAS_W - NODE_WIDTH - 46, y: 80 + idx * 92 };
        builtNodes.push({
          id: nodeId,
          type: "endpoint",
          group: "endpoints",
          title: ep.remoteAddress,
          subtitle: `${ep.protocol} :${ep.remotePort} • ${ep.count} conn`,
          status: epStatus,
          x: pos.x,
          y: pos.y,
          metrics: { Port: `:${ep.remotePort}`, Connections: ep.count, Protocol: ep.protocol },
          raw: { ...ep },
        });
        builtEdges.push({
          id: `edge-host-${nodeId}`,
          sourceId: "host-local",
          targetId: nodeId,
          label: `${ep.protocol} :${ep.remotePort} • ${ep.count} conn`,
          status: epStatus,
        });
      });
    }

    const filteredEmails = emails
      .filter((em: any) => {
        if (scrubTimestamp === null || !em.date) return true;
        const ts = new Date(em.date).getTime();
        return Number.isNaN(ts) || ts <= scrubTimestamp;
      })
      .slice(0, 2);

    if (collapsedGroups["emails"]) {
      const grpPos = customPositions["group-emails"] || { x: CANVAS_W - NODE_WIDTH - 46, y: 390 };
      builtNodes.push({
        id: "group-emails",
        type: "email",
        group: "emails",
        title: `Email Sensors (${filteredEmails.length})`,
        subtitle: "Collapsed sender nodes",
        status: "HEALTHY",
        x: grpPos.x,
        y: grpPos.y,
        metrics: { Analyzed: filteredEmails.length },
        raw: { emails: filteredEmails },
      });
      builtEdges.push({
        id: "edge-host-grp-email",
        sourceId: "host-local",
        targetId: "group-emails",
        label: `${filteredEmails.length} analyzed`,
        status: "HEALTHY",
      });
    } else {
      filteredEmails.forEach((em: any, idx: number) => {
        const nodeId = `email-${em.id}`;
        const risk = String(em.riskLevel || "UNKNOWN").toUpperCase();
        const emStatus: GraphStatus =
          risk === "HIGH_RISK" ? "CRITICAL" : risk === "SUSPICIOUS" ? "WARNING" : "HEALTHY";
        const pos = customPositions[nodeId] || { x: CANVAS_W - NODE_WIDTH - 46, y: 365 + idx * 88 };
        builtNodes.push({
          id: nodeId,
          type: "email",
          group: "emails",
          title: em.sender || "Email Sender",
          subtitle: em.subject || "(No Subject)",
          status: emStatus,
          x: pos.x,
          y: pos.y,
          metrics: { Verdict: risk, Score: em.riskScore ?? 0 },
          raw: em,
        });
        builtEdges.push({
          id: `edge-host-${nodeId}`,
          sourceId: "host-local",
          targetId: nodeId,
          label: `Email • ${risk}`,
          status: emStatus,
        });
      });
    }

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
    collapsedGroups,
    customPositions,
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

  const selectedNode = useMemo(
    () => visibleNodes.find((n) => n.id === selectedNodeId) || visibleNodes[0] || null,
    [visibleNodes, selectedNodeId]
  );

  const handleResetView = () => {
    setZoom(0.92);
    setPan({ x: 0, y: 0 });
    setCustomPositions({});
    setCollapsedGroups({});
  };

  const handleSavePresetView = async () => {
    const label = `Graph-${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    const preset = { customPositions, collapsedGroups, zoom, pan };
    setSavedViewsMap((prev) => ({ ...prev, [label]: preset }));
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.saveGraphView) {
        await cy.saveGraphView({ name: label, preset });
      } else {
        await fetch("/api/persistence/graph-views", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: label, preset }),
        });
      }
      glassToast.success("Graph Layout Saved to SQLite", `Preset "${label}" persisted.`);
    } catch (err: any) {
      glassToast.error("Failed to Save Graph Preset", String(err));
    }
  };

  const handleLoadPresetView = (label: string) => {
    const preset = savedViewsMap[label];
    if (!preset) return;
    if (preset.customPositions) setCustomPositions(preset.customPositions);
    if (preset.collapsedGroups) setCollapsedGroups(preset.collapsedGroups);
    if (typeof preset.zoom === "number") setZoom(preset.zoom);
    if (preset.pan) setPan(preset.pan);
    glassToast.info("Loaded Graph Preset", label);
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
      {
        bucket: "Processes",
        low: nodes.filter((n) => n.type === "process" && n.status === "HEALTHY").length,
        medium: nodes.filter((n) => n.type === "process" && n.status === "WARNING").length,
        high: 0,
      },
      { bucket: "File Scans", low: scanLow, medium: 0, high: scanHigh },
      { bucket: "Emails", low: emailLow, medium: emailMed, high: emailHigh },
      { bucket: "Incidents", low: 0, medium: incMed, high: incHigh },
    ];
  }, [scans, emails, incidents, nodes]);

  const totalAlertsCount = useMemo(
    () => stackedData.reduce((acc, row) => acc + row.medium + row.high, 0),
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
        header: "Zone",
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
        render: (r) => <StatusPill tone={STATUS_TO_TONE[r.status]} label={STATUS_TO_PILL_LABEL[r.status]} />,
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
          em.riskLevel === "HIGH_RISK" ? "critical" : em.riskLevel === "SUSPICIOUS" ? "warn" : "healthy",
        label: em.subject || em.sender,
      })),
    [emails]
  );

  // Reference-style collapsible Group Containers bounding uncollapsed node groups
  const renderGroupBox = (
    groupKey: "processes" | "endpoints" | "emails",
    label: string,
    x: number,
    y: number,
    height: number
  ) => {
    const isCol = Boolean(collapsedGroups[groupKey]);
    if (isCol) return null;
    const grpNodes = visibleNodes.filter((n) => n.group === groupKey);
    if (grpNodes.length === 0) return null;
    return (
      <div
        key={`box-${groupKey}`}
        className="absolute rounded-2xl border pointer-events-auto transition-all"
        style={{
          left: x - 14,
          top: y - 42,
          width: NODE_WIDTH + 28,
          height,
          backgroundColor: "rgba(255,255,255,0.28)",
          borderColor: "var(--cs-border-strong)",
          backdropFilter: "blur(8px)",
        }}
      >
        <div
          className="h-8 px-3 rounded-t-2xl flex items-center justify-between text-[11px] font-bold"
          style={{ backgroundColor: "var(--cs-accent)", color: "#FFFFFF" }}
        >
          <span>{label}</span>
          <button
            type="button"
            onClick={() => setCollapsedGroups((prev) => ({ ...prev, [groupKey]: true }))}
            aria-label={`Collapse ${label}`}
            className="w-4 h-4 rounded bg-white/20 flex items-center justify-center hover:bg-white/30 cursor-pointer"
          >
            <Minus className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Graph Toolbar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PillFilter
            label="Zone"
            options={[
              { id: "host", label: "Local Host", count: nodes.filter((n) => n.type === "host").length },
              { id: "process", label: "Processes", count: nodes.filter((n) => n.type === "process").length },
              { id: "endpoint", label: "Remote Endpoints", count: nodes.filter((n) => n.type === "endpoint").length },
              { id: "email", label: "Email Senders", count: nodes.filter((n) => n.type === "email").length },
            ]}
            selected={typeFilters}
            onChange={setTypeFilters}
          />
          <PillFilter
            label="Status"
            options={[
              { id: "CRITICAL", label: "Alert", count: nodes.filter((n) => n.status === "CRITICAL").length },
              { id: "WARNING", label: "Warn", count: nodes.filter((n) => n.status === "WARNING").length },
              { id: "HEALTHY", label: "OK", count: nodes.filter((n) => n.status === "HEALTHY").length },
            ]}
            selected={statusFilters}
            onChange={setStatusFilters}
          />
          <GlassButton variant="secondary" size="sm" onClick={handleResetView} icon={<RotateCcw className="w-3.5 h-3.5" />}>
            Reset
          </GlassButton>
          {savedViewNames.length > 0 && (
            <div className="inline-flex items-center gap-1.5 cs-glass px-2.5 py-1 rounded-full text-[11px]">
              <FolderOpen className="w-3 h-3" style={{ color: "var(--cs-accent)" }} />
              <select
                aria-label="Load saved graph layout"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) handleLoadPresetView(e.target.value);
                }}
                className="bg-transparent font-medium outline-none cursor-pointer"
                style={{ color: "var(--cs-text-primary)" }}
              >
                <option value="">Load Preset...</option>
                {savedViewNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TimelineScrubber
            compact
            windowId="5m"
            scrubTimestamp={scrubTimestamp}
            onScrubChange={setScrubTimestamp}
            markers={timelineMarkers}
            sampleTimestamps={ringBuffer.map((s) => s.timestamp)}
          />
          <GlassButton variant="secondary" size="sm" onClick={handleSavePresetView} icon={<Bookmark className="w-3.5 h-3.5" />}>
            Save Layout
          </GlassButton>
          <GlassButton variant="primary" size="sm" onClick={handleSaveSnapshot} icon={<Download className="w-3.5 h-3.5" />}>
            Export Graph
          </GlassButton>
        </div>
      </GlassCard>

      {/* Main Interactive Graph Canvas + Selected Node Inspector Side Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-9">
          <GlassCard padding="none" className="relative overflow-hidden">
            <div
              className="relative w-full h-[520px] overflow-hidden cursor-grab active:cursor-grabbing select-none"
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest("[data-graph-node]")) return;
                dragStateRef.current = {
                  kind: "pan",
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pan.x,
                  origY: pan.y,
                };
              }}
              onPointerMove={(e) => {
                const st = dragStateRef.current;
                if (!st.kind) return;
                if (st.kind === "pan") {
                  setPan({
                    x: st.origX + (e.clientX - st.startX),
                    y: st.origY + (e.clientY - st.startY),
                  });
                } else if (st.kind === "node" && st.nodeId) {
                  const dx = (e.clientX - st.startX) / zoom;
                  const dy = (e.clientY - st.startY) / zoom;
                  setCustomPositions((prev) => ({
                    ...prev,
                    [st.nodeId!]: {
                      x: Math.max(10, Math.min(CANVAS_W - NODE_WIDTH - 10, st.origX + dx)),
                      y: Math.max(10, Math.min(CANVAS_H - 80, st.origY + dy)),
                    },
                  }));
                }
              }}
              onPointerUp={() => {
                dragStateRef.current.kind = null;
              }}
              onPointerLeave={() => {
                dragStateRef.current.kind = null;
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
                {/* Reference-Style Collapsible Group Containers */}
                {Object.keys(customPositions).length === 0 && (
                  <>
                    {renderGroupBox("processes", "Host Processes", 46, 105, 420)}
                    {renderGroupBox("endpoints", "Remote Endpoints", CANVAS_W - NODE_WIDTH - 46, 80, 290)}
                    {renderGroupBox("emails", "Email Threat Sensors", CANVAS_W - NODE_WIDTH - 46, 365, 200)}
                  </>
                )}

                {/* Curved Bezier Edges */}
                <svg width={CANVAS_W} height={CANVAS_H} className="absolute inset-0 pointer-events-none">
                  {visibleEdges.map((edge) => {
                    const src = visibleNodes.find((n) => n.id === edge.sourceId);
                    const tgt = visibleNodes.find((n) => n.id === edge.targetId);
                    if (!src || !tgt) return null;

                    const sx = src.x + NODE_WIDTH / 2;
                    const sy = src.y + 38;
                    const tx = tgt.x + NODE_WIDTH / 2;
                    const ty = tgt.y + 38;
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
                        strokeOpacity={isConnectedToSelected ? 0.95 : 0.6}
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
                  const my = (src.y + 38 + tgt.y + 38) / 2;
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

                {/* Draggable Node Cards */}
                {visibleNodes.map((node) => {
                  const isSelected = node.id === selectedNodeId;
                  const isGroupStub = node.id.startsWith("group-");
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
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                        dragStateRef.current = {
                          kind: "node",
                          nodeId: node.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: node.x,
                          origY: node.y,
                        };
                      }}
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
                      className="absolute rounded-2xl p-2.5 cs-glass-elevated transition-shadow cursor-move"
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
                            <div className="text-xs font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                              {node.title}
                            </div>
                            <div className="text-[10px] truncate font-mono" style={{ color: "var(--cs-text-muted)" }}>
                              {node.subtitle}
                            </div>
                          </div>
                        </div>

                        {isGroupStub && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCollapsedGroups((prev) => ({ ...prev, [node.group]: false }));
                            }}
                            aria-label={`Expand ${node.title}`}
                            className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 cursor-pointer"
                            style={{ backgroundColor: "var(--cs-accent)", color: "#FFFFFF" }}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        )}
                      </div>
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
                    y: n.y + 38,
                    color: STATUS_TO_COLOR[n.status],
                  }))}
                />
              </div>
            </div>
          </GlassCard>
        </div>

        {/* Selected Node Side Inspector Panel */}
        <div className="xl:col-span-3">
          <GlassCard
            title="Node Inspector"
            subtitle="Click or drag any node on graph"
            className="h-full flex flex-col justify-between"
          >
            {selectedNode ? (
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-2xl cs-glass-subtle space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="uppercase text-[10px] font-bold tracking-wider" style={{ color: "var(--cs-accent)" }}>
                      {selectedNode.type}
                    </span>
                    <StatusPill tone={STATUS_TO_TONE[selectedNode.status]} label={STATUS_TO_PILL_LABEL[selectedNode.status]} />
                  </div>
                  <div className="font-bold text-sm truncate" style={{ color: "var(--cs-text-primary)" }}>
                    {selectedNode.title}
                  </div>
                  <div className="font-mono text-[11px] break-all" style={{ color: "var(--cs-text-muted)" }}>
                    {selectedNode.subtitle}
                  </div>
                </div>

                <div className="space-y-1.5">
                  {Object.entries(selectedNode.metrics).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between px-3 py-2 rounded-xl cs-glass-subtle">
                      <span style={{ color: "var(--cs-text-secondary)" }}>{k}</span>
                      <span className="font-mono font-bold" style={{ color: "var(--cs-text-primary)" }}>
                        {String(v)}
                      </span>
                    </div>
                  ))}
                </div>

                {policyActions[selectedNode.id] && (
                  <div className="p-2.5 rounded-xl cs-glass-subtle text-[11px]" style={{ color: "var(--cs-accent)" }}>
                    Remediation Status: <strong>{policyActions[selectedNode.id].actionLabel}</strong>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                      const kind =
                        selectedNode.type === "process"
                          ? "PROCESS"
                          : selectedNode.type === "endpoint"
                          ? "IP"
                          : selectedNode.type === "email"
                          ? "SENDER"
                          : "PATH";
                      const value =
                        selectedNode.type === "email"
                          ? String((selectedNode.raw as any)?.sender || selectedNode.title)
                          : selectedNode.title;
                      setGraphConsent({
                        title: `Add ${kind} to Allowlist`,
                        targetLabel: `${kind}: ${value}`,
                        effectDescription: "Persists an active allowlist exclusion in SQLite and appends a SHA-256 policy audit entry.",
                        danger: false,
                        confirmLabel: "Add Allowlist",
                        run: async () => {
                          const res = cy?.addAllowlistEntry
                            ? await cy.addAllowlistEntry({ kind, value, reason: "Allowed from Threat Graph" })
                            : { ok: false, error: "IPC unavailable" };
                          if (res?.ok) {
                            recordPolicyAction(selectedNode.id, "ACKNOWLEDGED", `Allowlisted ${value}`);
                            glassToast.success("Allowlist Updated", value);
                          } else {
                            glassToast.error("Allowlist Error", res?.error || "Failed");
                          }
                        },
                      });
                    }}
                    icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  >
                    Add to Allowlist
                  </GlassButton>
                  {selectedNode.type !== "host" && (
                    <GlassButton
                      variant="danger"
                      size="sm"
                      className="w-full"
                      onClick={async () => {
                        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                        if (selectedNode.type === "endpoint") {
                          const ip = String((selectedNode.raw as any)?.remoteAddress || selectedNode.title).trim();
                          setGraphConsent({
                            title: "Block IP via Windows Firewall",
                            targetLabel: ip,
                            effectDescription: `Creates CyberShield-Block-${ip}-IN and -OUT Windows Firewall rules. Never marks blocked if UAC is cancelled.`,
                            requiresUac: true,
                            danger: true,
                            confirmLabel: "Block IP (UAC)",
                            run: async () => {
                              const res = cy?.blockIpFirewall
                                ? await cy.blockIpFirewall({ ip, reason: "Isolated from Threat Graph" })
                                : { ok: false, error: "IPC unavailable" };
                              if (res?.ok) {
                                recordPolicyAction(selectedNode.id, "QUARANTINE_QUEUED", `Blocked IP ${ip}`);
                                glassToast.success("IP Blocked in Windows Firewall", ip);
                              } else {
                                glassToast.error("Firewall Block Failed", res?.error || "UAC denied or failed");
                              }
                            },
                          });
                        } else if (selectedNode.type === "process") {
                          const pid = Number((selectedNode.raw as any)?.pid);
                          const inspected = cy?.inspectProcessForKill ? await cy.inspectProcessForKill(pid) : null;
                          if (inspected && !inspected.ok) {
                            glassToast.error("Protected / Unavailable Process", inspected.error);
                            return;
                          }
                          const live = inspected?.process;
                          setGraphConsent({
                            title: "Terminate Process Safely",
                            targetLabel: `${live?.name || selectedNode.title} (PID ${pid})`,
                            effectDescription: `Terminates PID ${pid}${live?.exePath ? ` (${live.exePath})` : ""} after verifying no PID reuse occurred.`,
                            danger: true,
                            confirmLabel: "Terminate Process",
                            run: async () => {
                              const res = cy?.killProcessSafe
                                ? await cy.killProcessSafe({
                                    pid,
                                    processName: live?.name || selectedNode.title,
                                    expectedExePath: live?.exePath || "",
                                    expectedStartTime: live?.startTime || "",
                                    reason: "Killed from Threat Graph",
                                  })
                                : { ok: false, error: "IPC unavailable" };
                              if (res?.ok) {
                                recordPolicyAction(selectedNode.id, "QUARANTINE_QUEUED", `Terminated PID ${pid}`);
                                glassToast.success("Process Terminated", `${live?.name || selectedNode.title} (${pid})`);
                              } else {
                                glassToast.error("Kill Process Refused / Failed", res?.error || "Failed");
                              }
                            },
                          });
                        } else if (selectedNode.type === "email") {
                          const sender = String((selectedNode.raw as any)?.sender || selectedNode.title).trim();
                          setGraphConsent({
                            title: "Block Email Sender",
                            targetLabel: sender,
                            effectDescription: "Persists sender in SQLite blocked_senders so future emails trigger HIGH_RISK alerts.",
                            danger: true,
                            confirmLabel: "Block Sender",
                            run: async () => {
                              const res = cy?.blockEmailSender
                                ? await cy.blockEmailSender({ sender, reason: "Blocked from Threat Graph" })
                                : { ok: false, error: "IPC unavailable" };
                              if (res?.ok) {
                                recordPolicyAction(selectedNode.id, "QUARANTINE_QUEUED", `Blocked sender ${sender}`);
                                glassToast.success("Sender Blocked", sender);
                              } else {
                                glassToast.error("Block Sender Failed", res?.error || "Failed");
                              }
                            },
                          });
                        }
                      }}
                      icon={<Ban className="w-3.5 h-3.5" />}
                    >
                      {selectedNode.type === "endpoint"
                        ? "Block IP (Firewall)"
                        : selectedNode.type === "process"
                        ? "Terminate Process"
                        : "Block Sender"}
                    </GlassButton>
                  )}
                  <GlassButton
                    variant="primary"
                    size="sm"
                    className="w-full"
                    onClick={() =>
                      onOpenAlert?.({
                        id: `node-${selectedNode.id}`,
                        kind: "node",
                        title: selectedNode.title,
                        subtitle: selectedNode.subtitle,
                        severity: selectedNode.status,
                        source: `Threat Graph (${selectedNode.type})`,
                        evidence: { metrics: selectedNode.metrics, details: selectedNode.raw },
                      })
                    }
                  >
                    Inspect Full Evidence
                  </GlassButton>
                </div>
              </div>
            ) : (
              <div className="text-xs text-center py-8" style={{ color: "var(--cs-text-muted)" }}>
                Select a node to inspect telemetry.
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {/* Collapsible Bottom Dock Handle (Matching Reference Center Chevron) */}
      <div className="flex justify-center">
        <button
          type="button"
          onClick={() => setBottomDockOpen((o) => !o)}
          className="px-4 py-1 rounded-full cs-glass-elevated text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          style={{ color: "var(--cs-text-secondary)" }}
        >
          {bottomDockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{bottomDockOpen ? "Collapse Telemetry Dock" : "Expand Telemetry Dock"}</span>
        </button>
      </div>

      {/* Bottom Dock: Left Stacked Severity Chart + Right Selectable & Expandable Service Overview */}
      {bottomDockOpen && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-5">
            <GlassCard
              title="Severity Distribution"
              subtitle="Real counts across host sockets, processes, scans & emails"
              className="h-full relative"
            >
              <div className="relative h-[240px]">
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

          <div className="lg:col-span-7">
            <GlassCard
              title="Service Overview"
              subtitle={`${selectedTableKeys.length} row(s) checked · Click any row to highlight & inspect`}
              className="h-full"
            >
              <DataTable<OverviewTableRow>
                rows={tableRows}
                columns={tableCols}
                getRowKey={(r) => r.id}
                selectedKey={selectedNodeId}
                selectable
                selectedRowKeys={selectedTableKeys}
                onSelectionChange={setSelectedTableKeys}
                expandable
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
                emptyDescription="Reset Zone or Status filters above to inspect host connections."
              />
            </GlassCard>
          </div>
        </div>
      )}
      <ConsentConfirmDialog
        open={Boolean(graphConsent)}
        title={graphConsent?.title || ""}
        targetLabel={graphConsent?.targetLabel || ""}
        effectDescription={graphConsent?.effectDescription || ""}
        requiresUac={graphConsent?.requiresUac}
        danger={graphConsent?.danger}
        confirmLabel={graphConsent?.confirmLabel}
        isSubmitting={isExecutingGraphRem}
        onConfirm={async () => {
          if (!graphConsent) return;
          setIsExecutingGraphRem(true);
          try {
            await graphConsent.run();
          } finally {
            setIsExecutingGraphRem(false);
            setGraphConsent(null);
          }
        }}
        onCancel={() => setGraphConsent(null)}
      />
    </div>
  );
};
