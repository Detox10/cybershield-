"use client";

import React, { useEffect, useState } from "react";
import {
  Wifi,
  KeyRound,
  Sparkles,
  FileBarChart2,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Printer,
  Lock,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  GlassButton,
  GlassCard,
  SegmentedControl,
  StatusPill,
  glassToast,
} from "@/components/glass";

export interface SecurityToolsViewProps {
  initialPromptAlert?: { title: string; summary: string } | null;
}

export const SecurityToolsView: React.FC<SecurityToolsViewProps> = ({ initialPromptAlert }) => {
  const { hostname, osBuild, scans, emails, incidents, processes, networkConnections } = useTelemetryStore();
  const [activeTool, setActiveTool] = useState<"NETWORK" | "BREACH" | "EXPLAINER" | "REPORT">(
    initialPromptAlert ? "EXPLAINER" : "NETWORK"
  );

  // 1. Network Audit
  const [networkAudit, setNetworkAudit] = useState<any>(null);
  const [isAuditingNet, setIsAuditingNet] = useState(false);

  // 2. HIBP k-anonymity Password Breach Check
  const [pwdInput, setPwdInput] = useState("");
  const [hibpResult, setHibpResult] = useState<any>(null);
  const [isCheckingPwd, setIsCheckingPwd] = useState(false);

  // 3. AI Alert Explainer
  const [alertTitle, setAlertTitle] = useState(initialPromptAlert?.title || "");
  const [alertSummary, setAlertSummary] = useState(initialPromptAlert?.summary || "");
  const [aiProvider, setAiProvider] = useState<"gemini" | "openai">("gemini");
  const [aiExplanation, setAiExplanation] = useState<any>(null);
  const [isExplaining, setIsExplaining] = useState(false);

  // 4. Vault capability & Weekly PDF report state
  const [vaultCap, setVaultCap] = useState<{ available: boolean; reason?: string } | null>(null);
  const [weeklyReportResult, setWeeklyReportResult] = useState<any>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.getVaultCapability) {
      cy.getVaultCapability().then((v: any) => v && setVaultCap(v)).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (initialPromptAlert) {
      setAlertTitle(initialPromptAlert.title);
      setAlertSummary(initialPromptAlert.summary);
      setActiveTool("EXPLAINER");
    }
  }, [initialPromptAlert]);

  const runNetworkAudit = async () => {
    setIsAuditingNet(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.auditNetworkSecurity
        ? await cy.auditNetworkSecurity()
        : await fetch("/api/security/network-audit").then((r) => r.json());
      setNetworkAudit(res);
      glassToast.success("Network Security Check Complete", `${res?.flaggedPorts?.length || 0} flagged port(s)`);
    } catch (err: any) {
      glassToast.error("Network Check Error", String(err));
    } finally {
      setIsAuditingNet(false);
    }
  };

  useEffect(() => {
    runNetworkAudit();
  }, []);

  const handleCheckPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwdInput) return;
    setIsCheckingPwd(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.checkPasswordHibp
        ? await cy.checkPasswordHibp({ password: pwdInput })
        : await fetch("/api/security/hibp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: pwdInput }),
          }).then((r) => r.json());
      setHibpResult(res);
      setPwdInput(""); // never retain plaintext password in component state
      if (res?.ok && res?.pwned) {
        glassToast.warning("Password Found in Public Breaches", `Observed ${res.count.toLocaleString()} times.`);
      } else if (res?.ok) {
        glassToast.success("Password Not Found in HIBP", "Zero matches in HIBP database.");
      }
    } catch (err: any) {
      glassToast.error("Breach Check Failed", String(err));
    } finally {
      setIsCheckingPwd(false);
    }
  };

  const handleExplainAlert = async () => {
    setIsExplaining(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const payload = {
        provider: aiProvider,
        alert: {
          title: alertTitle || "Suspicious Endpoint Event",
          description: alertSummary || "Observed security policy deviation on local workstation.",
          category: "Endpoint Security",
          severity: "MEDIUM",
        },
      };
      const res = cy?.explainAlertWithAi
        ? await cy.explainAlertWithAi(payload)
        : await fetch("/api/security/explain-alert", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }).then((r) => r.json());
      setAiExplanation(res);
    } catch (err: any) {
      glassToast.error("Explainer Error", String(err));
    } finally {
      setIsExplaining(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<"NETWORK" | "BREACH" | "EXPLAINER" | "REPORT">
          size="md"
          ariaLabel="Security toolkit tool selector"
          value={activeTool}
          onChange={setActiveTool}
          options={[
            { id: "NETWORK", label: "Wi-Fi, DNS & Ports" },
            { id: "BREACH", label: "Password Breach Check" },
            { id: "EXPLAINER", label: "AI Alert Explainer" },
            { id: "REPORT", label: "Weekly Executive Report" },
          ]}
        />
      </div>

      {/* 1. Network, Wi-Fi & DNS Check */}
      {activeTool === "NETWORK" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5 space-y-4">
            <GlassCard
              title="Wi-Fi &amp; DNS Resolver Audit"
              subtitle="Live netsh WLAN encryption &amp; IPv4 DNS server verification"
              headerActions={
                <GlassButton variant="secondary" size="sm" loading={isAuditingNet} onClick={runNetworkAudit} icon={<RefreshCw className="w-3.5 h-3.5" />}>
                  Re-check
                </GlassButton>
              }
            >
              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-2xl cs-glass-subtle flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wifi className="w-4 h-4" style={{ color: "var(--cs-accent)" }} />
                    <div>
                      <div className="font-bold" style={{ color: "var(--cs-text-primary)" }}>
                        {networkAudit?.wifi?.connected ? networkAudit.wifi.ssid || "Connected WLAN" : "Ethernet / Not on Wi-Fi"}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                        {networkAudit?.wifi?.authentication || "—"} · Cipher {networkAudit?.wifi?.cipher || "—"}
                      </div>
                    </div>
                  </div>
                  <StatusPill
                    tone={networkAudit?.warnings?.length ? "warn" : "healthy"}
                    label={networkAudit?.overallPosture || "CHECKING"}
                  />
                </div>

                <div>
                  <div className="text-[10px] uppercase font-semibold mb-1.5" style={{ color: "var(--cs-text-muted)" }}>
                    Active DNS Servers
                  </div>
                  {networkAudit?.dnsServers?.length ? (
                    <div className="space-y-1.5">
                      {networkAudit.dnsServers.map((d: any, idx: number) => (
                        <div key={idx} className="p-2.5 rounded-xl cs-glass-subtle flex items-center justify-between gap-2">
                          <span className="font-semibold truncate">{d.interface}</span>
                          <span className="font-mono text-[11px]">{(d.servers || []).join(", ")}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      No custom IPv4 DNS resolvers returned.
                    </p>
                  )}
                </div>
              </div>
            </GlassCard>
          </div>

          <div className="xl:col-span-7">
            <GlassCard
              title="Listening Port Exposure Audit"
              subtitle={`Scanned ${networkAudit?.listeningSocketCount ?? 0} listening sockets against risky exposure baselines`}
            >
              {!networkAudit?.flaggedPorts?.length ? (
                <div className="py-10 text-center space-y-2">
                  <ShieldCheck className="w-8 h-8 mx-auto" style={{ color: "var(--cs-healthy)" }} />
                  <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                    Zero High-Risk Ports Flagged
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    No Telnet (:23), FTP (:21), VNC (:5900), or MongoDB (:27017) listeners detected.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {networkAudit.flaggedPorts.map((p: any, idx: number) => (
                    <div key={`${p.port}-${idx}`} className="p-3 rounded-2xl cs-glass-subtle flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold flex items-center gap-2">
                          <span className="font-mono">:{p.port}</span>
                          <span>{p.service}</span>
                          <span className="text-[10px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
                            ({p.bindAddress} · PID {p.pid})
                          </span>
                        </div>
                        <p className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                          {p.risk}
                        </p>
                      </div>
                      <StatusPill
                        tone={p.severity === "CRITICAL" || p.severity === "HIGH" ? "critical" : "warn"}
                        label={p.severity}
                      />
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {/* 2. Password Breach Check (HIBP k-anonymity) */}
      {activeTool === "BREACH" && (
        <GlassCard
          title="Zero-Knowledge Password Breach Check (k-Anonymity)"
          subtitle="SHA-1 is computed locally on your CPU. Only the first 5 hex characters ever leave this computer."
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <form onSubmit={handleCheckPassword} className="md:col-span-6 space-y-3 text-xs">
              <div className="p-3 rounded-2xl cs-glass-subtle flex items-start gap-2.5">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" style={{ color: "var(--cs-accent)" }} />
                <p style={{ color: "var(--cs-text-secondary)" }}>
                  Your password is cleared immediately after hashing and is never written to logs, telemetry, or network packets.
                </p>
              </div>
              <input
                type="password"
                value={pwdInput}
                onChange={(e) => setPwdInput(e.target.value)}
                placeholder="Enter password to verify against known public leaks..."
                className="w-full h-10 px-3.5 rounded-xl border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
              <GlassButton
                type="submit"
                variant="primary"
                size="md"
                loading={isCheckingPwd}
                icon={<KeyRound className="w-3.5 h-3.5" />}
              >
                Verify via k-Anonymity Range API
              </GlassButton>
            </form>

            <div className="md:col-span-6 space-y-3">
              {vaultCap && !vaultCap.available && (
                <div className="p-3 rounded-2xl cs-glass-subtle text-[11px] space-y-1">
                  <div className="font-bold flex items-center gap-1.5" style={{ color: "var(--cs-warning-text)" }}>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Offline Argon2id Password Vault Unavailable</span>
                  </div>
                  <p style={{ color: "var(--cs-text-secondary)" }}>{vaultCap.reason}</p>
                </div>
              )}
              {!hibpResult ? (
                <div className="p-6 rounded-2xl cs-glass-subtle text-center text-xs" style={{ color: "var(--cs-text-muted)" }}>
                  Submit a password on the left to test local k-anonymity matching against Have I Been Pwned range data.
                </div>
              ) : !hibpResult.ok ? (
                <div className="p-4 rounded-2xl cs-glass-subtle space-y-1 text-xs">
                  <div className="font-bold flex items-center gap-1.5" style={{ color: "var(--cs-warning-text)" }}>
                    <AlertTriangle className="w-4 h-4" />
                    <span>Offline or API Unavailable</span>
                  </div>
                  <p style={{ color: "var(--cs-text-secondary)" }}>{hibpResult.error}</p>
                </div>
              ) : (
                <div className="p-4 rounded-2xl cs-glass-subtle space-y-2 text-xs">
                  <StatusPill
                    tone={hibpResult.pwned ? "critical" : "healthy"}
                    label={hibpResult.pwned ? `COMPROMISED (${hibpResult.count.toLocaleString()} hits)` : "SAFE (0 HITS)"}
                  />
                  <div className="font-mono text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                    5-char SHA-1 prefix transmitted: <strong style={{ color: "var(--cs-accent)" }}>{hibpResult.prefixSent}</strong>
                  </div>
                  <p style={{ color: "var(--cs-text-secondary)" }}>
                    {hibpResult.pwned
                      ? "Do not reuse this credential. Replace it with a unique passphrase immediately."
                      : "This password hash suffix did not match any known breach corpus."}
                  </p>
                </div>
              )}
            </div>
          </div>
        </GlassCard>
      )}

      {/* 3. AI Alert Explainer */}
      {activeTool === "EXPLAINER" && (
        <GlassCard
          title="AI &amp; Heuristic Security Alert Explainer"
          subtitle="Translates technical alerts into plain-English risk context and next steps (works offline too)"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-5 space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                  Alert Title or Indicator
                </label>
                <input
                  type="text"
                  value={alertTitle}
                  onChange={(e) => setAlertTitle(e.target.value)}
                  placeholder="e.g., Unsigned PE Binary with W+X Section"
                  className="w-full h-9 px-3 rounded-xl border cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                  Observed Evidence / Context
                </label>
                <textarea
                  rows={4}
                  value={alertSummary}
                  onChange={(e) => setAlertSummary(e.target.value)}
                  placeholder="Paste alert details or trigger Explain AI from any row in AlertDrawer..."
                  className="w-full p-3 rounded-xl border cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="AI Explainer Provider"
                  value={aiProvider}
                  onChange={(e) => setAiProvider(e.target.value as any)}
                  className="h-9 px-3 rounded-xl border text-xs cs-glass"
                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                >
                  <option value="gemini">Gemini Keychain + Local Fallback</option>
                  <option value="openai">OpenAI Keychain + Local Fallback</option>
                </select>
                <GlassButton
                  variant="primary"
                  size="md"
                  loading={isExplaining}
                  onClick={handleExplainAlert}
                  icon={<Sparkles className="w-3.5 h-3.5" />}
                >
                  Explain Alert
                </GlassButton>
              </div>
            </div>

            <div className="lg:col-span-7">
              {!aiExplanation ? (
                <div className="p-8 rounded-2xl cs-glass-subtle text-center text-xs" style={{ color: "var(--cs-text-muted)" }}>
                  Click &quot;Explain Alert&quot; to get a plain-English impact assessment and recommended next steps. Uses your OS Keychain key if set, otherwise runs locally with zero external traffic.
                </div>
              ) : (
                <div className="p-4 rounded-2xl cs-glass-subtle space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm" style={{ color: "var(--cs-text-primary)" }}>
                      {aiExplanation.title}
                    </span>
                    <StatusPill tone="accent" label={aiExplanation.mode} />
                  </div>
                  <div>
                    <div className="text-[10px] uppercase font-semibold" style={{ color: "var(--cs-text-muted)" }}>
                      Summary
                    </div>
                    <p style={{ color: "var(--cs-text-primary)" }}>{aiExplanation.summary}</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl cs-glass">
                      <span className="text-[10px] uppercase font-semibold block" style={{ color: "var(--cs-text-muted)" }}>
                        Likely Cause
                      </span>
                      <p className="mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                        {aiExplanation.likelyCause}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl cs-glass">
                      <span className="text-[10px] uppercase font-semibold block" style={{ color: "var(--cs-text-muted)" }}>
                        Potential Impact
                      </span>
                      <p className="mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                        {aiExplanation.impact}
                      </p>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase font-semibold mb-1" style={{ color: "var(--cs-text-muted)" }}>
                      Recommended Next Steps
                    </div>
                    <ul className="list-disc pl-4 space-y-1" style={{ color: "var(--cs-text-primary)" }}>
                      {(aiExplanation.nextSteps || []).map((st: string, idx: number) => (
                        <li key={idx}>{st}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          </div>
        </GlassCard>
      )}

      {/* 4. Weekly Executive Security Report */}
      {activeTool === "REPORT" && (
        <GlassCard
          title="Weekly Executive Security Report (7-Day PDF)"
          subtitle="Printable endpoint compliance summary &amp; real A4 PDF synthesized directly from SQLite &amp; OS checks"
          headerActions={
            <div className="flex items-center gap-2">
              <GlassButton
                variant="primary"
                size="sm"
                loading={isGeneratingPdf}
                onClick={async () => {
                  const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                  if (!cy?.generateWeeklyReport) {
                    window.print();
                    return;
                  }
                  setIsGeneratingPdf(true);
                  try {
                    const res = await cy.generateWeeklyReport();
                    setWeeklyReportResult(res);
                    if (res?.pdfGenerated) {
                      glassToast.success("Weekly PDF Report Saved", res.pdfPath || "Saved to userData/reports");
                    } else if (res?.ok) {
                      glassToast.warning("HTML Report Saved", res?.pdfError || "PDF engine unavailable");
                    }
                  } finally {
                    setIsGeneratingPdf(false);
                  }
                }}
                icon={<FileBarChart2 className="w-3.5 h-3.5" />}
              >
                Generate 7-Day PDF
              </GlassButton>
              <GlassButton variant="secondary" size="sm" onClick={() => window.print()} icon={<Printer className="w-3.5 h-3.5" />}>
                Print / Save PDF
              </GlassButton>
            </div>
          }
        >
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl cs-glass-subtle flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold flex items-center gap-2" style={{ color: "var(--cs-text-primary)" }}>
                  <FileBarChart2 className="w-4 h-4" style={{ color: "var(--cs-accent)" }} />
                  <span>{hostname || "Local Workstation"} — Endpoint Security Brief</span>
                </div>
                <p style={{ color: "var(--cs-text-muted)" }}>
                  {osBuild || "Windows Host"} · Generated {new Date().toLocaleDateString()}
                </p>
              </div>
              <StatusPill
                tone={incidents.some((i) => i.severity === "CRITICAL") ? "warn" : "healthy"}
                label={incidents.some((i) => i.severity === "CRITICAL") ? "Action Recommended" : "Baseline Healthy"}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl cs-glass-subtle">
                <div className="text-[10px] uppercase" style={{ color: "var(--cs-text-muted)" }}>Files Scanned</div>
                <div className="text-lg font-bold tabular-nums">{scans.length}</div>
              </div>
              <div className="p-3 rounded-xl cs-glass-subtle">
                <div className="text-[10px] uppercase" style={{ color: "var(--cs-text-muted)" }}>Emails Audited</div>
                <div className="text-lg font-bold tabular-nums">{emails.length}</div>
              </div>
              <div className="p-3 rounded-xl cs-glass-subtle">
                <div className="text-[10px] uppercase" style={{ color: "var(--cs-text-muted)" }}>Open Incidents</div>
                <div className="text-lg font-bold tabular-nums">{incidents.length}</div>
              </div>
              <div className="p-3 rounded-xl cs-glass-subtle">
                <div className="text-[10px] uppercase" style={{ color: "var(--cs-text-muted)" }}>Active Processes / Sockets</div>
                <div className="text-lg font-bold tabular-nums">
                  {processes.length} / {networkConnections.length}
                </div>
              </div>
            </div>

            {weeklyReportResult && (
              <div className="p-3.5 rounded-2xl cs-glass-subtle flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold" style={{ color: "var(--cs-healthy-text)" }}>
                    {weeklyReportResult.pdfGenerated ? "7-Day PDF Report Generated" : "7-Day HTML Report Generated"}
                  </div>
                  <div className="font-mono text-[10px] truncate" style={{ color: "var(--cs-text-secondary)" }}>
                    {weeklyReportResult.pdfPath || weeklyReportResult.htmlPath}
                  </div>
                </div>
                {weeklyReportResult.pdfPath && (
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const cy = (window as any).cybershield;
                      if (cy?.revealWeeklyReport) cy.revealWeeklyReport({ filePath: weeklyReportResult.pdfPath });
                    }}
                  >
                    Open Folder
                  </GlassButton>
                )}
              </div>
            )}
          </div>
        </GlassCard>
      )}
    </div>
  );
};
