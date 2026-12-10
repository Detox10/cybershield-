export type Cs2Tab =
  | "overview"
  | "devices"
  | "support"
  | "system-map"
  | "scanner"
  | "email"
  | "diagnostics"
  | "settings";

export interface DiagnosticFinding {
  id: string;
  category: string;
  severity: "INFO" | "WARNING" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  description: string;
  recommendation?: string;
  source?: string;
  timestamp?: string;
}

export interface DiagnosticsResult {
  score: number;
  defender: {
    status: string;
    enabled: boolean | null;
    realTime: boolean | null;
    antiSpyware?: boolean | null;
    error?: string;
  };
  firewall: {
    status: string;
    profiles: Array<{ profile: string; enabled: boolean | null; error?: string }>;
  };
  secureBoot: {
    status: string;
    enabled: boolean | null;
    error?: string;
  };
  findings: DiagnosticFinding[];
  timestamp: string;
}

export interface GovernorStatus {
  mode: "NORMAL" | "BALANCED" | "LOW_RESOURCE";
  cpuThreshold: number;
  processCpuBudget: number;
  memThreshold: number;
  isThrottled: boolean;
  isProcessThrottled: boolean;
  systemLoadWarning: boolean;
  throttleReason?: string;
  systemCpuPercent: number;
  systemMemPercent: number;
  processCpuPercent: number;
  processMemMb: number;
  activeScans: number;
  queuedScans: number;
  maxConcurrentScans: number;
}

export interface EmailHistoryItem {
  id: string;
  subject?: string;
  sender?: string;
  date?: string;
  riskScore: number;
  riskLevel: "CLEAN" | "SUSPICIOUS" | "HIGH_RISK" | "UNKNOWN";
  incidentId?: string | null;
  threatIndicators?: Array<{ id: string; type: string; value: string; reputation: string; source: string }>;
}

export interface ScanHistoryItem {
  id: string;
  name: string;
  size: string;
  sha256: string;
  isMalicious: boolean;
  severity: string;
  verdict: string;
  quarantined: boolean;
  timestamp: string;
}

export type HealthNodeStatus =
  | "HEALTHY"
  | "WARNING"
  | "DEGRADED"
  | "FAILED"
  | "DISCONNECTED"
  | "NOT_CONFIGURED";

export interface HealthMapNode {
  id: string;
  name: string;
  category: string;
  status: HealthNodeStatus;
  latencyMs: number | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  dependencies: string[];
  metrics: Record<string, string | number | boolean | null | undefined>;
}

export interface HealthMapEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  status: "HEALTHY" | "DEGRADED" | "FAILED";
}

export interface SystemHealthMapPayload {
  timestamp: string;
  summary: {
    total: number;
    healthy: number;
    warning: number;
    degraded: number;
    failed: number;
    disconnected: number;
    notConfigured: number;
  };
  nodes: HealthMapNode[];
  edges: HealthMapEdge[];
}

export interface FleetDeviceTelemetry {
  cpuLoadPercent: number | null;
  memUsagePercent: number | null;
  diskUsagePercent: number | null;
  uptimeSeconds: number | null;
  rxMbps: number | null;
  txMbps: number | null;
  updatedAt: string;
}

export interface FleetDevice {
  id: string;
  hostname: string;
  label: string;
  osBuild: string;
  arch: string;
  agentVersion: string;
  status: "ONLINE" | "OFFLINE" | "REVOKED";
  enrolledAt: string | null;
  lastSeenAt: string | null;
  telemetry: FleetDeviceTelemetry | null;
}

export interface FleetListenerStatus {
  running: boolean;
  port: number;
  hostAddresses: string[];
  lastError: string | null;
  deviceCounts: {
    total: number;
    online: number;
    offline: number;
    revoked: number;
  };
}

export interface EnrollmentCodePayload {
  code: string;
  label: string;
  expiresAt: string;
  expiresInMs: number;
  listenPort: number;
  hostAddresses: string[];
  listenerRunning: boolean;
}

export interface RemoteDiagnosticReport {
  collectedAt: string;
  agentVersion?: string;
  hostname: string;
  platform: string;
  release: string;
  osVersion?: string;
  arch: string;
  uptimeSeconds: number;
  loadavg?: number[];
  cpu: {
    model: string;
    cores: number;
    speedMhz: number;
  };
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedPercent: number;
  };
  disk?: {
    root: string;
    totalBytes: number;
    freeBytes: number;
    usedPercent: number;
  } | null;
  networkInterfaces?: Array<{
    name: string;
    family: string;
    address: string;
    netmask?: string | null;
  }>;
}

export interface RemoteDiagnosticHistoryItem {
  id: string;
  action: string;
  status: "PENDING" | "DELIVERED" | "COMPLETED" | "FAILED";
  requestedBy: string;
  requestedAt: string | null;
  deliveredAt: string | null;
  completedAt: string | null;
  error: string | null;
}

export interface DeviceDiagnosticsPayload {
  deviceId: string;
  latestJobStatus: "PENDING" | "DELIVERED" | "COMPLETED" | "FAILED" | null;
  latestReport: {
    commandId: string;
    completedAt: string | null;
    report: RemoteDiagnosticReport;
  } | null;
  history: RemoteDiagnosticHistoryItem[];
}

export type SupportSessionState = "AWAITING_APPROVAL" | "ACTIVE_VIEW_ONLY" | "ENDED";

export interface CaptureSourceItem {
  id: string;
  name: string;
  thumbnailDataUrl: string;
}

export interface SupportAuditEntry {
  id: string;
  event: string;
  sessionId: string;
  operatorName: string;
  targetName: string | null;
  state: SupportSessionState;
  viewOnly: boolean;
  remoteControlAllowed: boolean;
  reason: string | null;
  timestamp: string;
}
