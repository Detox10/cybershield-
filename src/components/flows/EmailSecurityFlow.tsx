"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Mail,
  Upload,
  FileText,
  RefreshCw,
  Plus,
  Trash2,
  Paperclip,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  X,
  Copy,
  Eye,
  EyeOff,
  Check,
  Puzzle,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import { ConsentConfirmDialog } from "@/components/cs2/ConsentConfirmDialog";
import {
  AlertDrawerItem,
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  SegmentedControl,
  StatusPill,
  StatusTone,
  glassToast,
} from "@/components/glass";

interface Finding {
  findingId: string;
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  rule: string;
  evidence: string;
  explanation: string;
  source?: string;
}

interface AnalyzedEmail {
  id?: string;
  messageId: string;
  subject: string;
  sender: string;
  senderName?: string;
  replyTo?: string;
  recipient?: string;
  date: string;
  observedSpf?: string;
  observedDkim?: string;
  observedDmarc?: string;
  authTrustLevel?: string;
  riskScore: number;
  riskLevel: "CLEAN" | "SUSPICIOUS" | "HIGH_RISK" | "UNKNOWN";
  findings: Finding[];
  urls: any[];
  attachments: any[];
  explanation: string;
  incidentId?: string;
}

interface MailboxAccount {
  id: string;
  provider: "GMAIL" | "OUTLOOK";
  emailAddress: string;
  isEnabled: boolean;
  isConnected: boolean;
  lastSyncTime: string | null;
  lastError: string | null;
  status: "MONITORING" | "UNCONFIGURED" | "PAUSED" | "ERROR";
  syncIntervalMinutes: number;
}

export interface EmailSecurityFlowProps {
  onOpenAlert?: (item: AlertDrawerItem) => void;
}

const RISK_TO_TONE: Record<string, StatusTone> = {
  CLEAN: "healthy",
  SUSPICIOUS: "warn",
  HIGH_RISK: "critical",
  UNKNOWN: "neutral",
};

const authPillTone = (val?: string): StatusTone => {
  const s = String(val || "").toUpperCase();
  if (s.includes("PASS")) return "healthy";
  if (s.includes("FAIL") || s.includes("HARDFAIL") || s.includes("REJECT")) return "critical";
  if (s.includes("SOFT") || s.includes("NEUTRAL")) return "warn";
  return "neutral";
};

export default function EmailSecurityFlow({ onOpenAlert }: EmailSecurityFlowProps) {
  const policyActions = useTelemetryStore((s) => s.policyActions);
  const recordPolicyAction = useTelemetryStore((s) => s.recordPolicyAction);
  const [emailConsent, setEmailConsent] = useState<{
    title: string;
    targetLabel: string;
    effectDescription: string;
    danger?: boolean;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);
  const [isEmailRemRunning, setIsEmailRemRunning] = useState(false);
  const [activeTab, setActiveTab] = useState<"ANALYZER" | "QUEUE" | "MAILBOXES">("ANALYZER");
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [emlContent, setEmlContent] = useState("");
  const [currentAnalysis, setCurrentAnalysis] = useState<AnalyzedEmail | null>(null);
  const [emailQueue, setEmailQueue] = useState<AnalyzedEmail[]>([]);
  const [mailboxes, setMailboxes] = useState<MailboxAccount[]>([]);
  const [isSyncing, setIsSyncing] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Mailbox Config Modal
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<"GMAIL" | "OUTLOOK">("GMAIL");
  const [configEmail, setConfigEmail] = useState("");
  const [configClientId, setConfigClientId] = useState("");
  const [configClientSecret, setConfigClientSecret] = useState("");
  const [configTenantId, setConfigTenantId] = useState("common");
  const [configRefreshToken, setConfigRefreshToken] = useState("");

  // Browser Extension Bridge Pairing
  const [bridgeToken, setBridgeToken] = useState<string>("");
  const [bridgePort, setBridgePort] = useState<number>(18492);
  const [showBridgeToken, setShowBridgeToken] = useState<boolean>(false);
  const [copiedBridgeToken, setCopiedBridgeToken] = useState<boolean>(false);

  const loadPastAnalyses = async () => {
    try {
      const res = await fetch("/api/email/history");
      const data = await res.json();
      if (Array.isArray(data)) {
        setEmailQueue(
          data.map((item: any) => ({
            ...item,
            messageId: item.id || item.messageId,
            urls: Array.isArray(item.urls) ? item.urls : [],
            attachments: Array.isArray(item.attachments) ? item.attachments : [],
            findings:
              item.threatIndicators?.map((ti: any) => ({
                findingId: ti.id,
                severity: ti.reputation === "MALICIOUS" ? "HIGH" : "MEDIUM",
                rule: ti.source || "INDICATOR",
                evidence: ti.value,
                explanation: `Observed security indicator (${ti.type})`,
                source: ti.type,
              })) || [],
          }))
        );
      }
    } catch (_) {}
  };

  const loadMailboxes = async () => {
    try {
      const res = await fetch("/api/email/mailboxes");
      const data = await res.json();
      if (Array.isArray(data)) setMailboxes(data);
    } catch (_) {}
  };

  useEffect(() => {
    loadPastAnalyses();
    loadMailboxes();
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.getExtensionToken) {
      cy.getExtensionToken()
        .then((res: any) => {
          if (res?.token) setBridgeToken(String(res.token));
          if (res?.port) setBridgePort(Number(res.port));
        })
        .catch(() => {});
    }
  }, []);

  const analyzeFileObject = async (file: File) => {
    setIsUploading(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("/api/email/analyze", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (data.success && data.analysis) {
        setCurrentAnalysis(data.analysis);
        glassToast.success(`Analyzed: ${data.analysis.subject || file.name}`);
        loadPastAnalyses();
      } else {
        glassToast.error(data.error || "Failed to analyze email file");
      }
    } catch (err) {
      console.error(err);
      glassToast.error("Error communicating with email threat engine");
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    await analyzeFileObject(e.target.files[0]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleTextAnalyze = async () => {
    if (!emlContent.trim()) {
      glassToast.error("Provide RFC 5322 email headers or body text first.");
      return;
    }
    setIsUploading(true);
    try {
      const res = await fetch("/api/email/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: emlContent }),
      });
      const data = await res.json();
      if (data.success && data.analysis) {
        setCurrentAnalysis(data.analysis);
        glassToast.success("Deep message inspection complete");
        loadPastAnalyses();
      } else {
        glassToast.error(data.error || "Failed to analyze content");
      }
    } catch (err) {
      console.error(err);
      glassToast.error("Error communicating with email threat engine");
    } finally {
      setIsUploading(false);
    }
  };

  const handleSyncMailbox = async (id: string) => {
    setIsSyncing(id);
    try {
      const res = await fetch("/api/email/mailboxes/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (data.status === "SUCCESS") {
        glassToast.success(
          `Mailbox synchronized (${data.syncedCount} messages, ${data.newThreatsCount} threats)`
        );
        loadMailboxes();
        loadPastAnalyses();
      } else {
        glassToast.error(data.error || "Mailbox synchronization failed");
        loadMailboxes();
      }
    } catch (err: any) {
      glassToast.error(`Sync error: ${err.message || "Connection failure"}`);
      loadMailboxes();
    } finally {
      setIsSyncing(null);
    }
  };

  const handleToggleMailbox = async (id: string, isEnabled: boolean) => {
    try {
      await fetch("/api/email/mailboxes/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, isEnabled }),
      });
      glassToast.info(isEnabled ? "Mailbox monitoring enabled" : "Mailbox monitoring paused");
      loadMailboxes();
    } catch (_) {}
  };

  const handleRemoveMailbox = async (id: string) => {
    try {
      await fetch("/api/email/mailboxes/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      glassToast.success("Mailbox configuration removed");
      loadMailboxes();
    } catch (_) {}
  };

  const handleSaveMailboxConfig = async () => {
    if (!configEmail || !configClientId || !configRefreshToken) {
      glassToast.error("Fill in Email Address, Client ID, and Refresh Token.");
      return;
    }
    try {
      const res = await fetch("/api/email/mailboxes/configure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: selectedProvider,
          emailAddress: configEmail,
          clientId: configClientId,
          clientSecret: configClientSecret,
          tenantId: configTenantId,
          refreshToken: configRefreshToken,
        }),
      });
      const data = await res.json();
      if (!data.error) {
        glassToast.success(`${selectedProvider} mailbox configured`);
        setShowConfigModal(false);
        setConfigEmail("");
        setConfigClientId("");
        setConfigClientSecret("");
        setConfigRefreshToken("");
        loadMailboxes();
      } else {
        glassToast.error(data.error);
      }
    } catch (err: any) {
      glassToast.error(`Failed to save: ${err.message}`);
    }
  };

  const queueCols = useMemo<Array<DataTableColumn<AnalyzedEmail>>>(
    () => [
      {
        key: "subject",
        header: "Message Subject",
        sortable: true,
        sortValue: (r) => r.subject || "",
        render: (r) => (
          <div className="min-w-0 max-w-[300px]">
            <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
              {r.subject || "(No Subject)"}
            </div>
            <div className="text-[10px] truncate" style={{ color: "var(--cs-text-muted)" }}>
              {r.sender || "Unknown sender"}
            </div>
          </div>
        ),
      },
      {
        key: "riskScore",
        header: "Score",
        sortable: true,
        sortValue: (r) => r.riskScore || 0,
        render: (r) => (
          <span className="font-mono font-bold tabular-nums" style={{ color: "var(--cs-text-primary)" }}>
            {r.riskScore ?? 0}/100
          </span>
        ),
      },
      {
        key: "policy",
        header: "Policy Status",
        render: (r) => {
          const p = policyActions[`email-${r.id || r.messageId}`];
          return p ? (
            <StatusPill tone="accent" label={`Policy Logged: ${p.status}`} />
          ) : (
            <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
              Unreviewed
            </span>
          );
        },
      },
      {
        key: "riskLevel",
        header: "Verdict",
        align: "right",
        sortable: true,
        sortValue: (r) => r.riskLevel,
        render: (r) => (
          <StatusPill tone={RISK_TO_TONE[r.riskLevel] || "neutral"} label={r.riskLevel} />
        ),
      },
    ],
    [policyActions]
  );

  return (
    <div className="space-y-4">
      {/* Top Mode Switcher Bar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="w-8 h-8 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
          >
            <Mail className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
              RFC 5322 Threat Engine &amp; OAuth Mailbox Sync
            </h2>
            <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
              SPF/DKIM/DMARC validation, homoglyph spoofing, link &amp; attachment SHA-256 inspection
            </p>
          </div>
        </div>

        <SegmentedControl<"ANALYZER" | "QUEUE" | "MAILBOXES">
          size="md"
          ariaLabel="Email security section"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { id: "ANALYZER", label: "Inspect Message" },
            { id: "QUEUE", label: "Quarantine & History", badge: emailQueue.length },
            { id: "MAILBOXES", label: "Mailbox Sync", badge: mailboxes.length },
          ]}
        />
      </GlassCard>

      {/* Browser Extension Bridge Pairing */}
      <GlassCard padding="sm">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <Puzzle className="w-4 h-4 shrink-0" style={{ color: "var(--cs-accent)" }} />
            <div className="min-w-0">
              <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                Chrome / Edge Webmail Extension Bridge (<span className="font-mono">127.0.0.1:{bridgePort}</span>)
              </div>
              <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                Load <span className="font-mono">extension/</span> (or <span className="font-mono">cybershield-extension.zip</span>) in Chrome/Edge and paste this pairing token into the popup.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <code
              className="px-2.5 py-1 rounded-lg border font-mono text-[11px]"
              style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
            >
              {bridgeToken
                ? showBridgeToken
                  ? bridgeToken
                  : `${bridgeToken.slice(0, 6)}••••••••••••${bridgeToken.slice(-4)}`
                : "Unavailable outside Desktop"}
            </code>
            {bridgeToken && (
              <>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowBridgeToken((s) => !s)}
                  icon={showBridgeToken ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                >
                  {showBridgeToken ? "Hide" : "Reveal"}
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(bridgeToken);
                    setCopiedBridgeToken(true);
                    glassToast.success("Pairing Token Copied", "Paste into CyberShield Extension popup -> Pair");
                    setTimeout(() => setCopiedBridgeToken(false), 1800);
                  }}
                  icon={copiedBridgeToken ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                >
                  {copiedBridgeToken ? "Copied" : "Copy Token"}
                </GlassButton>
              </>
            )}
          </div>
        </div>
      </GlassCard>

      {/* TAB 1: INSPECT MESSAGE */}
      {activeTab === "ANALYZER" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left: Dropzone + Raw Header/Body Input */}
          <div className="xl:col-span-5">
            <GlassCard title="Message Input" subtitle="Upload .eml or paste raw RFC 5322 headers & body">
              <div className="space-y-4">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".eml,.txt,.msg"
                  onChange={handleFileUpload}
                  className="hidden"
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) analyzeFileObject(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className="rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-all cs-glass-subtle"
                  style={{
                    borderColor: isDragOver ? "var(--cs-accent)" : "var(--cs-border-strong)",
                    backgroundColor: isDragOver ? "var(--cs-accent-bg)" : undefined,
                  }}
                >
                  <Upload className="w-7 h-7 mx-auto mb-2" style={{ color: "var(--cs-accent)" }} />
                  <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    Drop .eml file here or click to browse
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--cs-text-muted)" }}>
                    Parsed locally via Mailparser &amp; CyberShield Heuristics
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="cs2-raw-eml"
                    className="block text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: "var(--cs-text-muted)" }}
                  >
                    Raw Headers / Email Body
                  </label>
                  <textarea
                    id="cs2-raw-eml"
                    rows={7}
                    value={emlContent}
                    onChange={(e) => setEmlContent(e.target.value)}
                    placeholder={"From: Security Alert <alert@example.com>\nAuthentication-Results: spf=fail dkim=none\nSubject: Urgent Action Required"}
                    className="w-full p-3 rounded-2xl border text-xs font-mono cs-glass-subtle outline-none"
                    style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                  />
                </div>

                <div className="flex justify-end">
                  <GlassButton
                    variant="primary"
                    size="md"
                    loading={isUploading}
                    onClick={handleTextAnalyze}
                    icon={<FileText className="w-3.5 h-3.5" />}
                  >
                    Execute Deep Inspection
                  </GlassButton>
                </div>
              </div>
            </GlassCard>
          </div>

          {/* Right: Verdict Card + SPF/DKIM/DMARC + Links + Attachments */}
          <div className="xl:col-span-7">
            <GlassCard title="Inspection Verdict" subtitle="Cryptographic auth headers, domain lookalikes, URLs & attachments">
              {!currentAnalysis ? (
                <div className="py-16 text-center space-y-2">
                  <ShieldCheck className="w-8 h-8 mx-auto opacity-50" style={{ color: "var(--cs-accent)" }} />
                  <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                    Awaiting Email Message
                  </div>
                  <p className="text-[11px] max-w-sm mx-auto" style={{ color: "var(--cs-text-muted)" }}>
                    Upload an `.eml` export or paste raw headers on the left and click &quot;Execute Deep Inspection&quot;.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Top Verdict Strip */}
                  <div className="p-4 rounded-2xl cs-glass-subtle flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusPill
                          tone={RISK_TO_TONE[currentAnalysis.riskLevel] || "neutral"}
                          label={currentAnalysis.riskLevel}
                          size="md"
                        />
                        <span className="font-mono text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                          Risk Score: {currentAnalysis.riskScore ?? 0}/100
                        </span>
                      </div>
                      <h3 className="text-sm font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                        {currentAnalysis.subject || "(No Subject)"}
                      </h3>
                      <p className="text-xs font-mono truncate" style={{ color: "var(--cs-text-secondary)" }}>
                        From: {currentAnalysis.sender || "Unknown"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <GlassButton
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          const sender = String(currentAnalysis.sender || (currentAnalysis as any).fromAddress || "").trim();
                          const key = `email-${currentAnalysis.id || currentAnalysis.messageId}`;
                          setEmailConsent({
                            title: "Block Email Sender",
                            targetLabel: sender || "(Unknown sender)",
                            effectDescription:
                              "Saves this sender in SQLite blocked_senders so future emails analyzed by CyberShield Desktop or the Browser Extension raise HIGH_RISK alerts.",
                            danger: true,
                            confirmLabel: "Block Sender",
                            run: async () => {
                              const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                              const res = cy?.blockEmailSender
                                ? await cy.blockEmailSender({
                                    sender,
                                    reason: `Blocked from Email Security (${currentAnalysis.subject || "Message"})`,
                                  })
                                : { ok: false, error: "Desktop IPC unavailable" };
                              if (res?.ok) {
                                recordPolicyAction(key, "QUARANTINE_QUEUED", `Blocked sender (${sender})`);
                                glassToast.success("Sender Blocked", `${sender} added to SQLite blocked_senders`);
                              } else {
                                glassToast.error("Block Sender Failed", res?.error || "Unable to block sender");
                              }
                            },
                          });
                        }}
                      >
                        Block Sender
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const key = `email-${currentAnalysis.id || currentAnalysis.messageId}`;
                          setEmailConsent({
                            title: "Open Phishing Report Draft",
                            targetLabel: String(currentAnalysis.sender || currentAnalysis.subject || "Email"),
                            effectDescription:
                              "Generates a plain-text phishing report with headers, URLs, and attachment SHA-256 hashes, and opens a mailto: draft in your default mail client (not automatically submitted).",
                            danger: false,
                            confirmLabel: "Open Draft",
                            run: async () => {
                              const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                              const res = cy?.reportPhishingEmail
                                ? await cy.reportPhishingEmail({
                                    subject: currentAnalysis.subject,
                                    sender: currentAnalysis.sender,
                                    recipient: currentAnalysis.recipient,
                                    riskLevel: currentAnalysis.riskLevel,
                                    riskScore: currentAnalysis.riskScore,
                                    findings: currentAnalysis.findings || [],
                                    urls: currentAnalysis.urls || [],
                                    attachments: currentAnalysis.attachments || [],
                                  })
                                : { ok: false, error: "Desktop IPC unavailable" };
                              if (res?.ok) {
                                recordPolicyAction(key, "ACKNOWLEDGED", `Prepared phishing report draft`);
                                glassToast.info("Phishing Report Draft Ready", res.notice);
                              } else {
                                glassToast.error("Report Failed", res?.error || "Unable to open mail draft");
                              }
                            },
                          });
                        }}
                      >
                        Report Phishing
                      </GlassButton>
                      {onOpenAlert && (
                        <GlassButton
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            onOpenAlert({
                              id: `email-${currentAnalysis.id || currentAnalysis.messageId}`,
                              kind: "email",
                              title: currentAnalysis.subject || "(No Subject)",
                              subtitle: currentAnalysis.sender,
                              severity:
                                currentAnalysis.riskLevel === "HIGH_RISK"
                                  ? "CRITICAL"
                                  : currentAnalysis.riskLevel === "SUSPICIOUS"
                                  ? "WARNING"
                                  : "HEALTHY",
                              timestamp: currentAnalysis.date,
                              source: "Email Threat Engine",
                              evidence: currentAnalysis as unknown as Record<string, unknown>,
                            })
                          }
                        >
                          Policy Actions
                        </GlassButton>
                      )}
                    </div>
                  </div>

                  {/* SPF / DKIM / DMARC Pills */}
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill
                      tone={authPillTone(currentAnalysis.observedSpf)}
                      label={`SPF: ${currentAnalysis.observedSpf || "NONE"}`}
                    />
                    <StatusPill
                      tone={authPillTone(currentAnalysis.observedDkim)}
                      label={`DKIM: ${currentAnalysis.observedDkim || "NONE"}`}
                    />
                    <StatusPill
                      tone={authPillTone(currentAnalysis.observedDmarc)}
                      label={`DMARC: ${currentAnalysis.observedDmarc || "NONE"}`}
                    />
                  </div>

                  {/* Findings / Lookalike Flags */}
                  {currentAnalysis.findings && currentAnalysis.findings.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
                        Heuristic &amp; Lookalike Flags ({currentAnalysis.findings.length})
                      </div>
                      <div className="space-y-1.5">
                        {currentAnalysis.findings.map((f, idx) => (
                          <div key={f.findingId || idx} className="p-3 rounded-xl cs-glass-subtle flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--cs-warning)" }} />
                                <span>{f.rule}</span>
                              </div>
                              <p className="text-[11px] mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                                {f.explanation || f.evidence}
                              </p>
                            </div>
                            <StatusPill
                              tone={f.severity === "CRITICAL" || f.severity === "HIGH" ? "critical" : "warn"}
                              label={f.severity}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Extracted Links */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
                      Extracted Links ({currentAnalysis.urls?.length || 0})
                    </div>
                    {currentAnalysis.urls && currentAnalysis.urls.length > 0 ? (
                      <div className="max-h-36 overflow-y-auto space-y-1 rounded-xl p-2 cs-glass-subtle">
                        {currentAnalysis.urls.map((u: any, idx: number) => (
                          <div key={idx} className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="truncate inline-flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                              <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                              <span className="truncate">{typeof u === "string" ? u : u.url || u.href || `${u.domain || ""}${u.path || ""}` || "URL indicator"}</span>
                            </span>
                            {u?.suspicious && <StatusPill tone="warn" label="Suspicious" />}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                        No embedded URLs extracted.
                      </p>
                    )}
                  </div>

                  {/* Attachments */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--cs-text-muted)" }}>
                      Attachments ({currentAnalysis.attachments?.length || 0})
                    </div>
                    {currentAnalysis.attachments && currentAnalysis.attachments.length > 0 ? (
                      <div className="space-y-1.5">
                        {currentAnalysis.attachments.map((att: any, idx: number) => (
                          <div key={idx} className="p-2.5 rounded-xl cs-glass-subtle flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <Paperclip className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--cs-accent)" }} />
                              <div className="min-w-0">
                                <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                                  {att.filename || `Attachment ${idx + 1}`}
                                </div>
                                {att.sha256 && (
                                  <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                                    SHA-256: {att.sha256}
                                  </div>
                                )}
                              </div>
                            </div>
                            {att.mismatch && <StatusPill tone="critical" label="Magic Mismatch" />}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                        No attachments detected.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB 2: QUARANTINE & HISTORY */}
      {activeTab === "QUEUE" && (
        <GlassCard
          title="Analyzed Email Quarantine & History"
          subtitle="Click any message row to open the Alert Drawer and log policy actions"
          headerActions={
            <GlassButton variant="secondary" size="sm" onClick={loadPastAnalyses} icon={<RefreshCw className="w-3 h-3" />}>
              Refresh
            </GlassButton>
          }
        >
          <DataTable<AnalyzedEmail>
            rows={emailQueue}
            columns={queueCols}
            getRowKey={(r, i) => r.id || r.messageId || `em-${i}`}
            searchable
            searchPlaceholder="Filter inspected emails by subject or sender..."
            searchFilter={(r, q) =>
              `${r.subject || ""} ${r.sender || ""} ${r.riskLevel || ""}`.toLowerCase().includes(q)
            }
            onRowClick={(row) => {
              onOpenAlert?.({
                id: `email-${row.id || row.messageId}`,
                kind: "email",
                title: row.subject || "(No Subject)",
                subtitle: row.sender || "Analyzed email",
                severity:
                  row.riskLevel === "HIGH_RISK"
                    ? "CRITICAL"
                    : row.riskLevel === "SUSPICIOUS"
                    ? "WARNING"
                    : "HEALTHY",
                timestamp: row.date,
                source: "Email Threat Engine",
                evidence: row as unknown as Record<string, unknown>,
              });
            }}
            height={380}
            emptyTitle="No analyzed messages stored"
            emptyDescription="Inspect a .eml file or sync a connected mailbox to populate message history."
          />
        </GlassCard>
      )}

      {/* TAB 3: MAILBOX OAUTH SYNC */}
      {activeTab === "MAILBOXES" && (
        <GlassCard
          title="Connected OAuth Mailboxes"
          subtitle="Gmail API & Microsoft Graph monitoring with CSPRNG / OS safeStorage token encryption"
          headerActions={
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => setShowConfigModal(true)}
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              Connect Mailbox
            </GlassButton>
          }
        >
          {mailboxes.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Mail className="w-7 h-7 mx-auto opacity-50" style={{ color: "var(--cs-accent)" }} />
              <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                No Mailboxes Connected
              </div>
              <p className="text-[11px] max-w-sm mx-auto" style={{ color: "var(--cs-text-muted)" }}>
                Add a Gmail or Outlook OAuth refresh-token mailbox for automated threat scanning.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {mailboxes.map((mb) => (
                <div key={mb.id} className="p-4 rounded-2xl cs-glass-subtle space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                        {mb.emailAddress}
                      </div>
                      <div className="text-[11px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                        {mb.provider} • Interval {mb.syncIntervalMinutes}m
                      </div>
                    </div>
                    <StatusPill
                      tone={mb.status === "MONITORING" ? "healthy" : mb.status === "ERROR" ? "critical" : "neutral"}
                      label={mb.status}
                    />
                  </div>

                  {mb.lastError && (
                    <p className="text-[11px]" style={{ color: "var(--cs-critical-text)" }}>
                      {mb.lastError}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                    <span className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                      Last sync: {mb.lastSyncTime ? new Date(mb.lastSyncTime).toLocaleString() : "Never"}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <GlassButton
                        variant="secondary"
                        size="sm"
                        loading={isSyncing === mb.id}
                        onClick={() => handleSyncMailbox(mb.id)}
                      >
                        Sync
                      </GlassButton>
                      <GlassButton
                        variant="ghost"
                        size="sm"
                        onClick={() => handleToggleMailbox(mb.id, !mb.isEnabled)}
                      >
                        {mb.isEnabled ? "Pause" : "Resume"}
                      </GlassButton>
                      <GlassButton
                        variant="danger"
                        size="sm"
                        icon={<Trash2 className="w-3 h-3" />}
                        onClick={() => handleRemoveMailbox(mb.id)}
                        aria-label={`Remove ${mb.emailAddress}`}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* OAuth Mailbox Configuration Modal */}
      {showConfigModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Connect OAuth Mailbox"
        >
          <GlassCard variant="elevated" className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: "var(--cs-text-primary)" }}>
                Connect OAuth Mailbox
              </h3>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                aria-label="Close mailbox modal"
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <SegmentedControl<"GMAIL" | "OUTLOOK">
              ariaLabel="Email provider"
              value={selectedProvider}
              onChange={setSelectedProvider}
              options={[
                { id: "GMAIL", label: "Gmail OAuth" },
                { id: "OUTLOOK", label: "Microsoft Graph" },
              ]}
            />

            <div className="space-y-2.5 text-xs">
              <input
                type="email"
                placeholder="Email Address"
                value={configEmail}
                onChange={(e) => setConfigEmail(e.target.value)}
                className="w-full h-9 px-3 rounded-xl border cs-glass-subtle"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <input
                type="text"
                placeholder="OAuth Client ID"
                value={configClientId}
                onChange={(e) => setConfigClientId(e.target.value)}
                className="w-full h-9 px-3 rounded-xl border cs-glass-subtle"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <input
                type="password"
                placeholder="Client Secret (optional for public client)"
                value={configClientSecret}
                onChange={(e) => setConfigClientSecret(e.target.value)}
                className="w-full h-9 px-3 rounded-xl border cs-glass-subtle"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              {selectedProvider === "OUTLOOK" && (
                <input
                  type="text"
                  placeholder="Tenant ID (default: common)"
                  value={configTenantId}
                  onChange={(e) => setConfigTenantId(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border cs-glass-subtle"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
              )}
              <input
                type="password"
                placeholder="OAuth Refresh Token"
                value={configRefreshToken}
                onChange={(e) => setConfigRefreshToken(e.target.value)}
                className="w-full h-9 px-3 rounded-xl border cs-glass-subtle"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setShowConfigModal(false)}>
                Cancel
              </GlassButton>
              <GlassButton variant="primary" size="sm" onClick={handleSaveMailboxConfig}>
                Save Mailbox
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      <ConsentConfirmDialog
        open={Boolean(emailConsent)}
        title={emailConsent?.title || ""}
        targetLabel={emailConsent?.targetLabel || ""}
        effectDescription={emailConsent?.effectDescription || ""}
        danger={emailConsent?.danger}
        confirmLabel={emailConsent?.confirmLabel}
        isSubmitting={isEmailRemRunning}
        onConfirm={async () => {
          if (!emailConsent) return;
          setIsEmailRemRunning(true);
          try {
            await emailConsent.run();
          } finally {
            setIsEmailRemRunning(false);
            setEmailConsent(null);
          }
        }}
        onCancel={() => setEmailConsent(null)}
      />
    </div>
  );
}
