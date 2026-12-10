import React, { useState, useEffect } from "react";
import { 
  Shield, Upload, FileText, ChevronRight, AlertTriangle, CheckCircle, 
  Search, Mail, ExternalLink, Paperclip, RefreshCw, Plus, Trash2, 
  Lock, Eye, Info, AlertOctagon, Key, Clock, Radio, ArrowRight
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";

interface Finding {
  findingId: string;
  messageId: string;
  timestamp: string;
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  rule: string;
  evidence: string;
  explanation: string;
  source: string;
  recommendedAction: string;
  confidenceMethod: string;
}

interface AnalyzedEmail {
  id?: string;
  messageId: string;
  subject: string;
  sender: string;
  senderName?: string;
  replyTo?: string;
  recipient: string;
  date: string;
  observedSpf: string;
  observedDkim: string;
  observedDmarc: string;
  authTrustLevel?: string;
  riskScore: number;
  riskLevel: "CLEAN" | "SUSPICIOUS" | "HIGH_RISK" | "UNKNOWN";
  findings: Finding[];
  urls: any[];
  attachments: any[];
  headers?: any[];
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

export default function EmailSecurityFlow() {
  const [activeTab, setActiveTab] = useState<"ANALYZER" | "QUEUE" | "MAILBOXES">("ANALYZER");
  const [isUploading, setIsUploading] = useState(false);
  const [emlContent, setEmlContent] = useState("");
  const [currentAnalysis, setCurrentAnalysis] = useState<AnalyzedEmail | null>(null);
  const [emailQueue, setEmailQueue] = useState<AnalyzedEmail[]>([]);
  const [mailboxes, setMailboxes] = useState<MailboxAccount[]>([]);
  const [isSyncing, setIsSyncing] = useState<string | null>(null);

  // Mailbox Configuration Modal State
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<"GMAIL" | "OUTLOOK">("GMAIL");
  const [configEmail, setConfigEmail] = useState("");
  const [configClientId, setConfigClientId] = useState("");
  const [configClientSecret, setConfigClientSecret] = useState("");
  const [configTenantId, setConfigTenantId] = useState("common");
  const [configRefreshToken, setConfigRefreshToken] = useState("");

  useEffect(() => {
    loadPastAnalyses();
    loadMailboxes();
  }, []);

  const loadPastAnalyses = async () => {
    try {
      const res = await fetch("/api/email/history");
      const data = await res.json();
      if (Array.isArray(data)) {
        setEmailQueue(data.map(item => ({
          ...item,
          messageId: item.id || item.messageId,
          findings: item.threatIndicators?.map((ti: any) => ({
            findingId: ti.id,
            severity: ti.reputation === 'MALICIOUS' ? 'HIGH' : 'MEDIUM',
            rule: ti.source || 'INDICATOR',
            evidence: ti.value,
            explanation: `Observed security indicator (${ti.type})`,
            source: ti.type,
            recommendedAction: 'Investigate indicator origin',
            confidenceMethod: 'REPUTATION_DATABASE'
          })) || []
        })));
      }
    } catch (_) {}
  };

  const loadMailboxes = async () => {
    try {
      const res = await fetch("/api/email/mailboxes");
      const data = await res.json();
      if (Array.isArray(data)) {
        setMailboxes(data);
      }
    } catch (_) {}
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setIsUploading(true);
    const file = e.target.files[0];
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
        toast.success(`Analyzed: ${data.analysis.subject || file.name}`);
        loadPastAnalyses();
      } else {
        toast.error(data.error || "Failed to analyze email file");
      }
    } catch (err) {
      console.error(err);
      toast.error("Error communicating with email threat engine");
    } finally {
      setIsUploading(false);
    }
  };

  const handleTextAnalyze = async () => {
    if (!emlContent.trim()) {
      toast.error("Please provide email headers or .eml RFC 5322 content");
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
        toast.success("Email payload analyzed successfully");
        loadPastAnalyses();
      } else {
        toast.error(data.error || "Failed to analyze content");
      }
    } catch (err) {
      console.error(err);
      toast.error("Error communicating with email threat engine");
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
        toast.success(`Mailbox synchronized. ${data.syncedCount} messages fetched (${data.newThreatsCount} threats).`);
        loadMailboxes();
        loadPastAnalyses();
      } else {
        toast.error(data.error || "Mailbox synchronization failed");
        loadMailboxes();
      }
    } catch (err: any) {
      toast.error(`Sync error: ${err.message || 'Connection failure'}`);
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
      toast.success(isEnabled ? "Mailbox monitoring enabled" : "Mailbox monitoring paused");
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
      toast.success("Mailbox configuration removed");
      loadMailboxes();
    } catch (_) {}
  };

  const handleSaveMailboxConfig = async () => {
    if (!configEmail || !configClientId || !configRefreshToken) {
      toast.error("Please fill in Email Address, Client ID, and Refresh Token.");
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
          refreshToken: configRefreshToken
        }),
      });
      const data = await res.json();
      if (!data.error) {
        toast.success(`${selectedProvider} mailbox configured successfully`);
        setShowConfigModal(false);
        setConfigEmail("");
        setConfigClientId("");
        setConfigClientSecret("");
        setConfigRefreshToken("");
        loadMailboxes();
      } else {
        toast.error(data.error);
      }
    } catch (err: any) {
      toast.error(`Failed to save: ${err.message}`);
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-7xl mx-auto w-full pb-12">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/5 pb-6">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
                Email Threat Center
              </h1>
              <p className="text-sm text-slate-400">
                Automated multi-vector inspection for spoofing, phishing URLs, malicious attachments, and BEC.
              </p>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1 bg-[#121824] p-1 rounded-xl border border-white/10 self-start md:self-auto">
          <button
            onClick={() => setActiveTab("ANALYZER")}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeTab === "ANALYZER"
                ? "bg-sky-500 text-white shadow-lg shadow-sky-500/20"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Threat Analyzer
          </button>
          <button
            onClick={() => setActiveTab("QUEUE")}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 ${
              activeTab === "QUEUE"
                ? "bg-sky-500 text-white shadow-lg shadow-sky-500/20"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Suspicious Queue
            {emailQueue.length > 0 && (
              <span className="bg-rose-500/20 text-rose-300 px-1.5 py-0.5 rounded-full text-[10px]">
                {emailQueue.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab("MAILBOXES")}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 ${
              activeTab === "MAILBOXES"
                ? "bg-sky-500 text-white shadow-lg shadow-sky-500/20"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Mailbox Sync
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
          </button>
        </div>
      </div>

      {/* TAB 1: ANALYZER */}
      {activeTab === "ANALYZER" && (
        <div className="space-y-6">
          {!currentAnalysis ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* EML File Drag & Drop */}
              <div className="p-8 rounded-2xl bg-[#121824]/60 border border-white/10 flex flex-col items-center justify-center text-center min-h-[340px] hover:border-sky-500/40 transition-all">
                <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mb-4 text-sky-400">
                  <Upload className="w-8 h-8" />
                </div>
                <h3 className="text-lg font-semibold text-white mb-2">Import .EML File</h3>
                <p className="text-xs text-slate-400 max-w-sm mb-6">
                  Analyze offline email files immediately without connecting a mailbox. Performs full cryptographic SPF/DKIM validation, URL extraction, and attachment inspection.
                </p>
                <label className="cursor-pointer bg-sky-500 hover:bg-sky-400 text-white px-6 py-2.5 rounded-xl font-semibold text-xs tracking-wide transition-all shadow-lg shadow-sky-500/20">
                  <span>{isUploading ? "Analyzing Payload..." : "Select .EML / .MSG File"}</span>
                  <input
                    type="file"
                    className="hidden"
                    accept=".eml,.msg,.txt"
                    onChange={handleFileUpload}
                    disabled={isUploading}
                  />
                </label>
              </div>

              {/* Paste Raw Headers */}
              <div className="p-6 rounded-2xl bg-[#121824]/60 border border-white/10 flex flex-col min-h-[340px]">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <FileText className="w-4 h-4 text-sky-400" />
                    Paste Raw RFC 5322 Headers / Body
                  </h3>
                  <span className="text-[10px] text-slate-500">Offline Heuristics</span>
                </div>
                <textarea
                  className="flex-1 w-full bg-[#0B0F19] border border-white/10 rounded-xl p-3 text-xs font-mono text-slate-300 resize-none focus:outline-none focus:border-sky-500/50"
                  placeholder={`Delivered-To: victim@company.com\nAuthentication-Results: mx.google.com; spf=fail; dkim=fail\nFrom: "Security Team" <security@pаypal.com>\nSubject: Urgent: Account Suspended\n\nPlease click here: http://192.168.1.50/login`}
                  value={emlContent}
                  onChange={(e) => setEmlContent(e.target.value)}
                />
                <div className="mt-4 flex justify-end">
                  <button
                    onClick={handleTextAnalyze}
                    disabled={isUploading}
                    className="bg-white hover:bg-slate-200 text-slate-900 px-6 py-2 rounded-xl font-semibold text-xs transition-all disabled:opacity-50"
                  >
                    {isUploading ? "Inspecting..." : "Execute Deep Inspection"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* DETAILED ANALYSIS VIEW */
            <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              {/* Analysis Header Card */}
              <div className="p-6 rounded-2xl bg-[#121824] border border-white/10">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-white/5 pb-6">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
                      <span>Message Inspection</span>
                      <span>•</span>
                      <span className="font-mono text-[11px] text-slate-500">{currentAnalysis.messageId}</span>
                    </div>
                    <h2 className="text-xl font-bold text-white">{currentAnalysis.subject || "(No Subject)"}</h2>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className={`px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                      currentAnalysis.riskLevel === 'HIGH_RISK'
                        ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                        : currentAnalysis.riskLevel === 'SUSPICIOUS'
                        ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                        : currentAnalysis.riskLevel === 'CLEAN'
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        : 'bg-slate-500/10 text-slate-400 border-slate-500/20'
                    }`}>
                      {currentAnalysis.riskLevel === 'HIGH_RISK' && <AlertOctagon className="w-4 h-4" />}
                      {currentAnalysis.riskLevel === 'SUSPICIOUS' && <AlertTriangle className="w-4 h-4" />}
                      {currentAnalysis.riskLevel === 'CLEAN' && <CheckCircle className="w-4 h-4" />}
                      {currentAnalysis.riskLevel} (Score: {currentAnalysis.riskScore}/100)
                    </div>

                    <button
                      onClick={() => setCurrentAnalysis(null)}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300"
                    >
                      Analyze Another
                    </button>
                  </div>
                </div>

                {/* Sender & Envelope Details */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mt-6 text-xs">
                  <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                    <span className="text-slate-500 block mb-1">From Header</span>
                    <span className="font-mono text-slate-200 block truncate" title={currentAnalysis.sender}>
                      {currentAnalysis.senderName ? `"${currentAnalysis.senderName}" ` : ""}
                      &lt;{currentAnalysis.sender}&gt;
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                    <span className="text-slate-500 block mb-1">Reply-To</span>
                    <span className="font-mono text-slate-200 block truncate">
                      {currentAnalysis.replyTo ? currentAnalysis.replyTo : "Same as sender"}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                    <span className="text-slate-500 block mb-1">Recipient</span>
                    <span className="font-mono text-slate-200 block truncate">
                      {currentAnalysis.recipient || "Undisclosed"}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                    <span className="text-slate-500 block mb-1">Timestamp</span>
                    <span className="text-slate-200 block">
                      {new Date(currentAnalysis.date).toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Rationale explanation */}
                <div className="mt-4 p-3 rounded-xl bg-sky-500/5 border border-sky-500/10 text-xs text-sky-300 flex items-start gap-2">
                  <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                  <span>{currentAnalysis.explanation}</span>
                </div>
              </div>

              {/* Authentication & Security Controls Card */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="p-6 rounded-2xl bg-[#121824] border border-white/10 flex flex-col justify-between">
                  <h3 className="text-sm font-semibold text-white mb-4 flex items-center justify-between">
                    <span>Authentication Verification</span>
                    <span className="text-[10px] text-slate-500 font-mono">{currentAnalysis.authTrustLevel || 'RECIPIENT_MTA'}</span>
                  </h3>
                  <div className="space-y-4">
                    {[
                      { label: "SPF (Sender Policy)", val: currentAnalysis.observedSpf },
                      { label: "DKIM (Cryptographic)", val: currentAnalysis.observedDkim },
                      { label: "DMARC (Domain Alignment)", val: currentAnalysis.observedDmarc }
                    ].map(auth => {
                      const isPass = auth.val === 'PASS';
                      const isFail = auth.val === 'FAIL' || auth.val === 'PERMERROR';
                      return (
                        <div key={auth.label} className="flex items-center justify-between p-2.5 rounded-xl bg-white/[0.02] border border-white/5">
                          <span className="text-xs text-slate-300 font-medium">{auth.label}</span>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-lg flex items-center gap-1.5 ${
                            isPass ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                            isFail ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                            'bg-slate-500/10 text-slate-400 border border-slate-500/20'
                          }`}>
                            {isPass ? <CheckCircle className="w-3 h-3" /> : isFail ? <AlertOctagon className="w-3 h-3" /> : null}
                            {auth.val}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-4">
                    Distinguishes verified recipient MTA authentication results from untrusted self-asserted sender text.
                  </p>
                </div>

                {/* Structured Findings Table */}
                <div className="md:col-span-2 p-6 rounded-2xl bg-[#121824] border border-white/10">
                  <h3 className="text-sm font-semibold text-white mb-4 flex items-center justify-between">
                    <span>Structured Findings & Evidence ({currentAnalysis.findings?.length || 0})</span>
                    <span className="text-[10px] text-slate-500">Deterministic Engine</span>
                  </h3>

                  <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
                    {currentAnalysis.findings?.length > 0 ? (
                      currentAnalysis.findings.map(f => (
                        <div key={f.findingId} className="p-3 rounded-xl bg-white/[0.02] border border-white/5 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-semibold text-white flex items-center gap-2">
                              <span className={`w-2 h-2 rounded-full ${
                                f.severity === 'CRITICAL' ? 'bg-rose-500' :
                                f.severity === 'HIGH' ? 'bg-orange-500' :
                                f.severity === 'MEDIUM' ? 'bg-amber-500' : 'bg-sky-500'
                              }`}></span>
                              {f.rule}
                            </span>
                            <span className="text-[10px] font-bold text-slate-400 px-2 py-0.5 rounded bg-white/5">
                              {f.severity}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300">{f.explanation}</p>
                          <div className="bg-[#0B0F19] p-2 rounded-lg font-mono text-[11px] text-rose-300 break-all border border-rose-500/10">
                            Evidence: {f.evidence}
                          </div>
                          <div className="text-[10px] text-slate-400 flex items-center justify-between pt-1">
                            <span>Method: {f.confidenceMethod}</span>
                            <span className="text-sky-400">Action: {f.recommendedAction}</span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="text-center py-10 text-slate-500 text-xs">
                        <CheckCircle className="w-8 h-8 text-emerald-500/40 mx-auto mb-2" />
                        No suspicious or malicious indicators detected.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* URL & Attachment Breakdown Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* URLs */}
                <div className="p-6 rounded-2xl bg-[#121824] border border-white/10">
                  <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
                    <ExternalLink className="w-4 h-4 text-sky-400" />
                    Inspected Hyperlinks ({currentAnalysis.urls?.length || 0})
                  </h3>
                  <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1">
                    {currentAnalysis.urls?.length > 0 ? (
                      currentAnalysis.urls.map((u, i) => (
                        <div key={i} className="p-3 rounded-xl bg-white/[0.02] border border-white/5 space-y-1">
                          <div className="flex items-center justify-between text-xs font-semibold text-white">
                            <span className="truncate max-w-[280px]">{u.domain || 'Unknown Domain'}</span>
                            <span className={`text-[10px] px-2 py-0.5 rounded font-bold ${
                              u.riskLevel === 'CRITICAL' || u.riskLevel === 'HIGH' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                              u.riskLevel === 'SUSPICIOUS' ? 'bg-amber-500/10 text-amber-400' : 'bg-slate-500/10 text-slate-400'
                            }`}>
                              {u.riskLevel}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 break-all">{u.url}</div>
                          {u.isMismatched && (
                            <div className="text-[10px] text-rose-400 font-semibold flex items-center gap-1 mt-1">
                              <AlertTriangle className="w-3 h-3" />
                              Anchor Text Mismatch: Display text does not match real URL
                            </div>
                          )}
                          {u.isIpHost && (
                            <div className="text-[10px] text-orange-400 font-semibold flex items-center gap-1 mt-1">
                              <AlertTriangle className="w-3 h-3" />
                              Raw IP Destination Host
                            </div>
                          )}
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-500 py-6 text-center">No hyperlinks found in message.</p>
                    )}
                  </div>
                </div>

                {/* Attachments */}
                <div className="p-6 rounded-2xl bg-[#121824] border border-white/10">
                  <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
                    <Paperclip className="w-4 h-4 text-rose-400" />
                    Inspected Attachments ({currentAnalysis.attachments?.length || 0})
                  </h3>
                  <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1">
                    {currentAnalysis.attachments?.length > 0 ? (
                      currentAnalysis.attachments.map((att, i) => (
                        <div key={i} className="p-3 rounded-xl bg-white/[0.02] border border-white/5 space-y-1">
                          <div className="flex items-center justify-between text-xs font-semibold text-white">
                            <span className="truncate max-w-[280px]">{att.filename}</span>
                            <span className={`text-[10px] px-2 py-0.5 rounded font-bold ${
                              att.riskLevel === 'CRITICAL' || att.riskLevel === 'HIGH' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                              'bg-slate-500/10 text-slate-400'
                            }`}>
                              {att.riskLevel}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 break-all">
                            SHA-256: {att.sha256}
                          </div>
                          <div className="flex items-center gap-3 text-[10px] text-slate-500 pt-1">
                            <span>Magic: {att.magicType}</span>
                            <span>Size: {Math.round((att.sizeBytes || 0) / 1024)} KB</span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-500 py-6 text-center">No file attachments detected.</p>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </div>
      )}

      {/* TAB 2: SUSPICIOUS QUEUE */}
      {activeTab === "QUEUE" && (
        <div className="p-6 rounded-2xl bg-[#121824] border border-white/10 space-y-4">
          <div className="flex items-center justify-between border-b border-white/5 pb-4">
            <div>
              <h3 className="text-base font-bold text-white">Suspicious & Analyzed Email Queue</h3>
              <p className="text-xs text-slate-400">Chronological history of emails inspected by CyberShield.</p>
            </div>
            <button
              onClick={loadPastAnalyses}
              className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-300 flex items-center gap-2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wider text-slate-500 border-b border-white/5">
                <tr>
                  <th className="py-3 px-3">Subject</th>
                  <th className="py-3 px-3">Sender</th>
                  <th className="py-3 px-3">Risk Level</th>
                  <th className="py-3 px-3">Score</th>
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {emailQueue.length > 0 ? (
                  emailQueue.map((item) => (
                    <tr key={item.messageId} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-3 font-semibold text-white max-w-[240px] truncate">
                        {item.subject || "(No Subject)"}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-300 max-w-[200px] truncate">
                        {item.sender}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          item.riskLevel === 'HIGH_RISK' ? 'bg-rose-500/10 text-rose-400' :
                          item.riskLevel === 'SUSPICIOUS' ? 'bg-amber-500/10 text-amber-400' :
                          item.riskLevel === 'CLEAN' ? 'bg-emerald-500/10 text-emerald-400' :
                          'bg-slate-500/10 text-slate-400'
                        }`}>
                          {item.riskLevel}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-400">{item.riskScore}/100</td>
                      <td className="py-3 px-3 text-slate-400">{new Date(item.date).toLocaleDateString()}</td>
                      <td className="py-3 px-3 text-right">
                        <button
                          onClick={() => {
                            setCurrentAnalysis(item);
                            setActiveTab("ANALYZER");
                          }}
                          className="px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 text-xs font-semibold"
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500 text-xs">
                      No email records found in local persistence. Import an .EML file to start.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: MAILBOX MONITORING */}
      {activeTab === "MAILBOXES" && (
        <div className="space-y-6">
          <div className="p-6 rounded-2xl bg-[#121824] border border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-400" />
                Authorized Mailbox Connections
              </h3>
              <p className="text-xs text-slate-400 mt-1 max-w-xl">
                Automatic synchronization for Google Gmail and Microsoft 365/Outlook accounts. Operates using standard OAuth 2.0 with minimal read-only scopes. Passwords are never requested or stored.
              </p>
            </div>
            <button
              onClick={() => setShowConfigModal(true)}
              className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white font-semibold text-xs tracking-wide flex items-center gap-2 shadow-lg shadow-sky-500/20"
            >
              <Plus className="w-4 h-4" />
              Connect Mailbox Account
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {mailboxes.length > 0 ? (
              mailboxes.map((mbx) => (
                <div key={mbx.id} className="p-6 rounded-2xl bg-[#121824] border border-white/10 flex flex-col justify-between space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-white/5 text-slate-300">
                        {mbx.provider}
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        mbx.status === 'MONITORING' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                        mbx.status === 'PAUSED' ? 'bg-amber-500/10 text-amber-400' :
                        mbx.status === 'ERROR' ? 'bg-rose-500/10 text-rose-400' :
                        'bg-slate-500/10 text-slate-400'
                      }`}>
                        {mbx.status}
                      </span>
                    </div>

                    <h4 className="text-sm font-semibold text-white">{mbx.emailAddress}</h4>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {mbx.lastSyncTime ? `Last synced: ${new Date(mbx.lastSyncTime).toLocaleString()}` : "Not yet synchronized"}
                    </p>

                    {mbx.lastError && (
                      <div className="mt-3 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300">
                        Error: {mbx.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-4 border-t border-white/5">
                    <button
                      onClick={() => handleSyncMailbox(mbx.id)}
                      disabled={isSyncing === mbx.id || !mbx.isEnabled}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncing === mbx.id ? 'animate-spin' : ''}`} />
                      {isSyncing === mbx.id ? "Syncing..." : "Sync Now"}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleToggleMailbox(mbx.id, !mbx.isEnabled)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                          mbx.isEnabled ? 'bg-amber-500/10 text-amber-400 hover:bg-amber-500/20' : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                        }`}
                      >
                        {mbx.isEnabled ? "Pause" : "Resume"}
                      </button>
                      <button
                        onClick={() => handleRemoveMailbox(mbx.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="col-span-2 p-10 rounded-2xl bg-[#121824]/40 border border-dashed border-white/10 text-center text-xs text-slate-400">
                <Lock className="w-8 h-8 text-slate-500 mx-auto mb-3" />
                <p className="font-semibold text-slate-300">No Mailbox Accounts Connected</p>
                <p className="mt-1 max-w-md mx-auto text-slate-500">
                  Connect a Google or Microsoft 365 mailbox using OAuth 2.0 to enable automatic background monitoring and threat alerts.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* OAUTH CONFIGURATION MODAL */}
      <AnimatePresence>
        {showConfigModal && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-lg bg-[#121824] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/5 pb-3">
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Key className="w-4 h-4 text-sky-400" />
                  Connect Mailbox via OAuth 2.0
                </h3>
                <button
                  onClick={() => setShowConfigModal(false)}
                  className="text-slate-400 hover:text-white text-sm"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-slate-400 block mb-1">Provider</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedProvider("GMAIL")}
                      className={`p-2.5 rounded-xl border text-center font-semibold ${
                        selectedProvider === "GMAIL"
                          ? "bg-sky-500/10 border-sky-500 text-sky-400"
                          : "border-white/10 text-slate-400"
                      }`}
                    >
                      Google Gmail
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedProvider("OUTLOOK")}
                      className={`p-2.5 rounded-xl border text-center font-semibold ${
                        selectedProvider === "OUTLOOK"
                          ? "bg-sky-500/10 border-sky-500 text-sky-400"
                          : "border-white/10 text-slate-400"
                      }`}
                    >
                      Microsoft Outlook / 365
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-slate-400 block mb-1">Account Email Address</label>
                  <input
                    type="email"
                    className="w-full bg-[#0B0F19] border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 focus:outline-none"
                    placeholder="user@example.com"
                    value={configEmail}
                    onChange={(e) => setConfigEmail(e.target.value)}
                  />
                </div>

                <div>
                  <label className="text-slate-400 block mb-1">OAuth Client ID</label>
                  <input
                    type="text"
                    className="w-full bg-[#0B0F19] border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 focus:outline-none"
                    placeholder="xxxx-xxxx.apps.googleusercontent.com"
                    value={configClientId}
                    onChange={(e) => setConfigClientId(e.target.value)}
                  />
                </div>

                <div>
                  <label className="text-slate-400 block mb-1">OAuth Client Secret</label>
                  <input
                    type="password"
                    className="w-full bg-[#0B0F19] border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 focus:outline-none"
                    placeholder="GOCSPX-xxxxxx"
                    value={configClientSecret}
                    onChange={(e) => setConfigClientSecret(e.target.value)}
                  />
                </div>

                {selectedProvider === "OUTLOOK" && (
                  <div>
                    <label className="text-slate-400 block mb-1">Tenant ID (Optional, defaults to common)</label>
                    <input
                      type="text"
                      className="w-full bg-[#0B0F19] border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 focus:outline-none"
                      placeholder="common"
                      value={configTenantId}
                      onChange={(e) => setConfigTenantId(e.target.value)}
                    />
                  </div>
                )}

                <div>
                  <label className="text-slate-400 block mb-1">OAuth Refresh Token</label>
                  <input
                    type="password"
                    className="w-full bg-[#0B0F19] border border-white/10 rounded-xl px-3 py-2 text-white font-mono focus:border-sky-500 focus:outline-none"
                    placeholder="1//xxxxxx"
                    value={configRefreshToken}
                    onChange={(e) => setConfigRefreshToken(e.target.value)}
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Encrypted on Windows via OS Protected Storage. Read-only scope: {
                      selectedProvider === 'GMAIL' ? 'gmail.readonly' : 'Mail.Read'
                    }.
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/5">
                <button
                  onClick={() => setShowConfigModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveMailboxConfig}
                  className="px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-white font-semibold text-xs transition-all shadow-lg shadow-sky-500/20"
                >
                  Save & Authorize
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
