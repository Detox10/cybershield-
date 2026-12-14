export type Cs2Tab =
  | "overview"
  | "threat-graph"
  | "diagnostics"
  | "scanner"
  | "email"
  | "incidents"
  | "devices"
  | "support"
  | "compute"
  | "security-tools"
  | "system-map"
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
  boundHost?: string | null;
  protocol?: string;
  tlsFingerprint?: string | null;
  hostAddresses: string[];
  privateInterfaces?: Array<{
    name: string;
    address: string;
    netmask?: string | null;
  }>;
  lastError: string | null;
  networkProfile?: {
    status: string;
    profiles?: Array<{
      name: string;
      interfaceAlias?: string;
      category: string;
    }>;
    checkedAt?: string;
    reason?: string | null;
  } | null;
  idleAutoOffMinutes?: number;
  lastActivityAt?: string | null;
  idleRemainingMs?: number | null;
  lastAutoOffAt?: string | null;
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
  boundHost?: string | null;
  hostName?: string;
  preferredIp?: string;
  protocol?: string;
  tlsFingerprint?: string | null;
  hostAddresses: string[];
  listenerRunning: boolean;
  enrollmentToken?: string | null;
  enrollCommand?: string | null;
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

export type SupportV2Transport = "lan" | "relay";

export type SupportV2ConnectionPath = "direct-lan" | "direct-internet" | "relayed" | "connecting";

export interface SupportV2InviteInfo {
  sessionId: string;
  roomId: string;
  code: string;
  numericId: string;
  dictationCode: string;
  token: string;
  inviteLink: string;
  relayUrl: string | null;
  lanCandidates: Array<{ ip: string; port: number }>;
  certFp: string | null;
  transport: SupportV2Transport;
  privacyRelayOnly: boolean;
  hostPublicKeyFp: string;
  expiresAt: string;
}

export interface SupportV2JoinInfo {
  sessionId: string;
  roomId: string;
  mode: "link" | "dictation";
  hasSecretK: boolean;
  requiresSasConfirmation: boolean;
  transport: SupportV2Transport;
  privacyRelayOnly: boolean;
  fallbackOccurred: boolean;
  fallbackReason: string | null;
  helperPublicKeyFp: string;
  expiresAt: string;
}

export interface SupportChannelBindingState {
  status: "idle" | "negotiating" | "verified" | "failed";
  mode?: "link" | "dictation";
  autoVerified?: boolean;
  requiresSasConfirmation?: boolean;
  sasFormatted?: string | null;
  error?: string | null;
}

export interface CaptureSourceItem {
  id: string;
  name: string;
  display_id?: string;
  thumbnailDataUrl: string;
}

export interface SupportDisplayInfo {
  id: string;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  rotation?: number;
  primary: boolean;
}

export interface SupportControlPauseState {
  paused: boolean;
  reason: string | null;
  message: string | null;
}

export type SupportV3InputButton = "l" | "r" | "m" | "x1" | "x2";

export type SupportV3InputOp =
  | { op: "mv"; d?: string; x: number; y: number; e: number; s?: number }
  | { op: "btn"; b: SupportV3InputButton; dn: boolean; d?: string; x?: number; y?: number; e: number; s?: number }
  | { op: "wh"; dx: number; dy: number; d?: string; x?: number; y?: number; e: number; s?: number }
  | { op: "key"; code: string; dn: boolean; e: number; s?: number }
  | { op: "txt"; s: string; e: number; seq?: number };

export interface SupportAuditEntry {
  id: string;
  event: string;
  sessionId: string;
  operatorName: string;
  targetName: string | null;
  state: SupportSessionState;
  viewOnly: boolean;
  remoteControlAllowed: boolean;
  scamWarningAcknowledged?: boolean;
  reason: string | null;
  timestamp: string;
}

export type ComputeWorkloadType =
  | "SHA256_BATCH_VERIFY"
  | "ENTROPY_INDICATOR_SCAN"
  | "FILE_HASH_MANIFEST"
  | "LOG_PATTERN_SCAN";
export type ComputeJobStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "CANCELLED" | "TIMED_OUT" | "FAILED";
export type ComputePoolStatus = "DISABLED" | "PAUSED" | "THROTTLED" | "COMPUTING" | "READY";

export interface ComputePolicy {
  enabled: boolean;
  paused: boolean;
  maxCpuPercent: number;
  maxConcurrentJobs: number;
  acPowerOnly: boolean;
  idleOnly?: boolean;
  idleThresholdSeconds?: number;
  maxRamMb?: number;
  bandwidthCapMbps?: number;
  scheduleEnabled?: boolean;
  allowedDays?: number[];
  startHour?: number;
  endHour?: number;
  poolScope?: "PRIVATE" | "TEAM" | "PUBLIC";
  maxJobTimeoutMs: number;
}

export interface ComputeCapabilities {
  cpuModel: string;
  logicalCores: number;
  allowedWorkerThreads: number;
  onBattery?: boolean;
  systemIdleSeconds?: number;
  withinSchedule?: boolean;
  hostCpuPercent?: number;
  hostMemPercent?: number;
  gpu: {
    available: boolean;
    label: string;
    reason: string;
  };
}

export interface ComputeJobRecord {
  id: string;
  workloadType: ComputeWorkloadType;
  owner: string;
  itemCount: number;
  timeoutMs: number;
  status: ComputeJobStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  cpuSeconds?: number | null;
  batchDigest: string | null;
  digestVerified: boolean;
  canRetry?: boolean;
  result: any;
  error: string | null;
}

export interface ComputePoolStatePayload {
  poolStatus: ComputePoolStatus;
  pauseReason?: string | null;
  policy: ComputePolicy;
  governorThrottled: boolean;
  governorMode: string;
  bandwidthStats?: {
    capMbps: number;
    totalBytesTransferred: number;
    lastThrottleDelayMs: number;
  };
  capabilities: ComputeCapabilities;
  workers: Array<{ jobId: string; threadId: number | null; status: string }>;
  jobs: ComputeJobRecord[];
  creditsTotal?: number;
  totalCpuSeconds?: number;
  creditsLedger?: Array<{
    id: string;
    jobId: string;
    owner: string;
    workloadType: string;
    creditsEarned: number;
    cpuSeconds?: number;
    threadWeight?: number;
    poolScope: string;
    timestamp: string;
  }>;
  rejectedReasons?: Array<{
    id: string;
    workloadType: string;
    reasonCode: string;
    message: string;
    details?: any;
    timestamp: string;
  }>;
  stats: {
    total: number;
    activeWorkers: number;
    queued: number;
    completed: number;
    cancelled: number;
    timedOut: number;
    failed: number;
  };
}

export type VideoQualityPreset = "sharp" | "balanced" | "smooth";

export type StreamHealthGrade = "excellent" | "fair" | "poor";

export interface LiveStreamMetrics {
  fps: number | null;
  bitrateKbps: number | null;
  rttMs: number | null;
  packetLossPct: number | null;
  frameWidth: number | null;
  frameHeight: number | null;
  resolution: string | null;
  qualityLimitationReason: "none" | "bandwidth" | "cpu" | "other";
  grade: StreamHealthGrade;
  gradeLabel: string;
}

export interface StreamAdaptationState {
  preset: VideoQualityPreset;
  currentBitrateKbps: number;
  currentMaxFps: number;
  badStreak: number;
  goodStreak: number;
  lastChangeAtMs: number;
  adapted: boolean;
}

export type SupportReconnectStatus =
  | "idle"
  | "grace_wait"
  | "reconnecting"
  | "recovered"
  | "exhausted";

export interface SupportReconnectState {
  status: SupportReconnectStatus;
  attempt: number;
  maxAttempts: number;
  graceDeadlineMs: number | null;
  startedAtMs: number | null;
  lastAttemptAtMs: number | null;
  nextDelayMs: number | null;
  lastReason: string | null;
}

export interface PendingClipboardOffer {
  id: string;
  senderRole: "helper" | "recipient";
  text: string;
  preview: string;
  charCount: number;
  truncated: boolean;
  receivedAt: string;
}

export interface LaserPointerState {
  x: number;
  y: number;
  pulse: boolean;
  displayId?: string | null;
  seq: number;
  updatedAt: number;
}
