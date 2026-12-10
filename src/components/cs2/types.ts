export type Cs2Tab =
  | "overview"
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
