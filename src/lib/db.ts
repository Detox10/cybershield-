export interface ScannedFileRecord {
  id: string;
  name: string;
  size: string;
  type: string;
  sha256: string;
  md5?: string;
  sha1?: string;
  entropy: number;
  isMalicious: boolean;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "CLEAN";
  positives: number;
  totalEngines: number;
  verdict: string;
  familyName?: string;
  mitreTtp?: string;
  timestamp: string;
  quarantined: boolean;
  engineResults?: Record<string, { category: string; result: string }>;
}

export interface PhysicalForensicReport {
  reportId: string;
  generatedAt: string;
  operator: string;
  deviceHostname: string;
  osRelease: string;
  cpuModel: string;
  gpuModel: string;
  ramUsage: string;
  primaryIp: string;
  scannedFilesCount: number;
  criticalThreatsCount: number;
  activeFirewallRulesCount: number;
  riskScore: number;
  digitalSignature: string;
  scannedFiles: ScannedFileRecord[];
}

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  role: "SENTINEL_ROOT_ADMIN" | "SECURITY_ANALYST" | "AUDITOR";
  avatar: string;
  createdAt: string;
  lastLogin: string;
}

const STORAGE_KEYS = {
  SCANNED_FILES: "cybershield_scanned_files_db",
  REPORTS: "cybershield_reports_db",
  USERS: "cybershield_users_db",
  SESSION: "cybershield_session",
  FIREWALL_RULES: "cybershield_firewall_rules",
};

const INITIAL_SCANS: ScannedFileRecord[] = [];

export const CyberDatabase = {
  // Scanned Files DB
  getScannedFiles(): ScannedFileRecord[] {
    if (typeof window === "undefined") return INITIAL_SCANS;
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.SCANNED_FILES);
      if (!stored) {
        localStorage.setItem(STORAGE_KEYS.SCANNED_FILES, JSON.stringify(INITIAL_SCANS));
        return INITIAL_SCANS;
      }
      return JSON.parse(stored);
    } catch {
      return INITIAL_SCANS;
    }
  },

  addScannedFile(record: ScannedFileRecord): void {
    if (typeof window === "undefined") return;
    try {
      const current = this.getScannedFiles();
      const updated = [record, ...current.filter((f) => f.sha256 !== record.sha256)];
      localStorage.setItem(STORAGE_KEYS.SCANNED_FILES, JSON.stringify(updated));
    } catch (e) {
      console.error("Failed to add scan record", e);
    }
  },

  quarantineFile(sha256: string): void {
    if (typeof window === "undefined") return;
    try {
      const current = this.getScannedFiles();
      const updated = current.map((f) =>
        f.sha256 === sha256 ? { ...f, quarantined: true } : f
      );
      localStorage.setItem(STORAGE_KEYS.SCANNED_FILES, JSON.stringify(updated));
    } catch (e) {
      console.error("Failed to quarantine file", e);
    }
  },

  // Physical Reports DB
  getReports(): PhysicalForensicReport[] {
    if (typeof window === "undefined") return [];
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.REPORTS);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  },

  saveReport(report: PhysicalForensicReport): void {
    if (typeof window === "undefined") return;
    try {
      const current = this.getReports();
      localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify([report, ...current]));
    } catch (e) {
      console.error("Failed to save report", e);
    }
  },

  // User Accounts DB
  getUsers(): UserAccount[] {
    if (typeof window === "undefined") return [];
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.USERS);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  },

  registerUser(user: UserAccount): void {
    if (typeof window === "undefined") return;
    try {
      const current = this.getUsers();
      localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify([user, ...current.filter((u) => u.email !== user.email)]));
    } catch (e) {
      console.error("Failed to register user", e);
    }
  },
};
