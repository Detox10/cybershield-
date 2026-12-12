"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Download,
  ShieldAlert,
  CheckCircle2,
  Printer,
  Columns3,
  List,
  Plus,
  MessageSquarePlus,
  FileSpreadsheet,
  ShieldBan,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { ConsentConfirmDialog } from "./ConsentConfirmDialog";
import { RemediationCenterView } from "./RemediationCenterView";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  AlertDrawerItem,
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  MetricCard,
  PillFilter,
  SegmentedControl,
  StatusPill,
  glassToast,
} from "@/components/glass";

export interface IncidentsViewProps {
  onOpenAlert?: (item: AlertDrawerItem) => void;
}

type WorkflowStage = "NEW" | "INVESTIGATING" | "CONTAINED" | "RESOLVED";

interface RealIncidentRow {
  id: string;
  sourceKind: "incident" | "scan" | "email";
  title: string;
  vector: string;
  severity: "CRITICAL" | "WARNING" | "HEALTHY";
  statusLabel: string;
  stage: WorkflowStage;
  timestamp: string;
  raw: Record<string, unknown>;
}

const STAGES: Array<{ id: WorkflowStage; label: string; tone: "critical" | "warn" | "accent" | "healthy" }> = [
  { id: "NEW", label: "New", tone: "critical" },
  { id: "INVESTIGATING", label: "Investigating", tone: "warn" },
  { id: "CONTAINED", label: "Contained", tone: "accent" },
  { id: "RESOLVED", label: "Resolved", tone: "healthy" },
];

export const IncidentsView: React.FC<IncidentsViewProps> = ({ onOpenAlert }) => {
  const { incidents, scans, emails, policyActions, recordPolicyAction, fetchData } = useTelemetryStore();
  const [viewMode, setViewMode] = useState<"KANBAN" | "LIST">("KANBAN");
  const [sevFilter, setSevFilter] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [stageMap, setStageMap] = useState<Record<string, WorkflowStage>>({});
  const [notesMap, setNotesMap] = useState<Record<string, string[]>>({});
  const [metaError, setMetaError] = useState<string | null>(null);
  const [activeNoteTarget, setActiveNoteTarget] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSeverity, setNewSeverity] = useState<"HIGH" | "MEDIUM" | "CRITICAL">("HIGH");
  const [newDescription, setNewDescription] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<"BOARD" | "REMEDIATION">("BOARD");
  const [playbookConsent, setPlaybookConsent] = useState<{
    title: string;
    targetLabel: string;
    effectDescription: string;
    requiresUac?: boolean;
    danger?: boolean;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);
  const [isRunningPlaybook, setIsRunningPlaybook] = useState(false);

  const loadIncidentMeta = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const meta = cy?.getIncidentMeta
        ? await cy.getIncidentMeta()
        : await fetch("/api/persistence/incident-meta").then((r) => (r.ok ? r.json() : null));
      if (meta) {
        if (meta.stagesMap && typeof meta.stagesMap === "object") setStageMap(meta.stagesMap);
        if (meta.notesMap && typeof meta.notesMap === "object") setNotesMap(meta.notesMap);
        setMetaError(null);
      }
    } catch (err: any) {
      setMetaError(String(err?.message || err));
    }
  }, []);

  useEffect(() => {
    loadIncidentMeta();
  }, [loadIncidentMeta]);

  const updateStage = async (id: string, nextStage: WorkflowStage) => {
    const prevStage = stageMap[id] || null;
    setStageMap((prev) => ({ ...prev, [id]: nextStage }));
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.setIncidentStage) {
        await cy.setIncidentStage({ incidentId: id, fromStage: prevStage, toStage: nextStage });
      } else {
        await fetch("/api/persistence/incident-stage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ incidentId: id, fromStage: prevStage, toStage: nextStage }),
        });
      }
      const policyStatus =
        nextStage === "CONTAINED"
          ? "QUARANTINE_QUEUED"
          : nextStage === "RESOLVED"
          ? "IGNORED"
          : "ACKNOWLEDGED";
      recordPolicyAction(id, policyStatus, `Moved incident stage to ${nextStage}`);
      glassToast.success("Incident Stage Saved to SQLite", nextStage);
    } catch (err: any) {
      glassToast.error("Stage Persistence Failed", String(err));
    }
  };

  const addNoteToIncident = async (id: string) => {
    const clean = draftNote.trim();
    if (!clean) return;
    const stamped = `[${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}] ${clean}`;
    setNotesMap((prev) => ({ ...prev, [id]: [...(prev[id] || []), stamped] }));
    setDraftNote("");
    setActiveNoteTarget(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.addIncidentNote) {
        await cy.addIncidentNote({ incidentId: id, noteText: stamped });
      } else {
        await fetch("/api/persistence/incident-note", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ incidentId: id, noteText: stamped }),
        });
      }
      glassToast.success("Analyst Note Persisted", "Saved timestamped note to SQLite.");
    } catch (err: any) {
      glassToast.error("Note Save Failed", String(err));
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setIsCreating(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const payload = {
        title: newTitle.trim(),
        severity: newSeverity,
        status: "INVESTIGATING",
        vector: "Analyst Triage",
        description: newDescription.trim() || "Recorded manually from Incident Response workspace.",
      };
      if (cy?.addIncident) {
        await cy.addIncident(payload);
      } else {
        await fetch("/api/db/incidents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      setNewTitle("");
      setNewDescription("");
      setShowNewForm(false);
      await fetchData();
      glassToast.success("Incident Logged", "Persisted new case into local SQLite database.");
    } catch (err: any) {
      glassToast.error("Create Incident Error", String(err));
    } finally {
      setIsCreating(false);
    }
  };

  const rows = useMemo<RealIncidentRow[]>(() => {
    const out: RealIncidentRow[] = [];

    for (const inc of incidents) {
      const id = `inc-${inc.id}`;
      const s = String(inc.severity || "LOW").toUpperCase();
      const rawStatus = String(inc.status || "").toUpperCase();
      const defaultStage: WorkflowStage =
        rawStatus === "RESOLVED"
          ? "RESOLVED"
          : rawStatus === "CONTAINED" || rawStatus === "QUARANTINED" || rawStatus === "BLOCKED"
          ? "CONTAINED"
          : rawStatus === "INVESTIGATING" || rawStatus === "ANALYZING"
          ? "INVESTIGATING"
          : "NEW";
      out.push({
        id,
        sourceKind: "incident",
        title: inc.threatName || (inc as any).title || "Recorded Incident",
        vector: `${inc.vector || "Local Engine"} • ${inc.targetHost || "Host"}`,
        severity: s === "CRITICAL" || s === "HIGH" ? "CRITICAL" : "WARNING",
        statusLabel: inc.status || "RECORDED",
        stage: stageMap[id] || defaultStage,
        timestamp: inc.timestamp || "Session",
        raw: inc as unknown as Record<string, unknown>,
      });
    }

    for (const sc of scans) {
      if (!sc.isMalicious && !sc.quarantined && sc.severity === "CLEAN") continue;
      const id = `scan-${sc.id}`;
      out.push({
        id,
        sourceKind: "scan",
        title: sc.name || "Flagged Binary",
        vector: sc.verdict || `SHA-256 ${String(sc.sha256 || "").slice(0, 12)}...`,
        severity: sc.isMalicious ? "CRITICAL" : "WARNING",
        statusLabel: sc.quarantined ? "QUARANTINED" : sc.severity || "FLAGGED",
        stage: stageMap[id] || (sc.quarantined ? "CONTAINED" : "NEW"),
        timestamp: sc.timestamp ? new Date(sc.timestamp).toLocaleString() : "Recent",
        raw: sc,
      });
    }

    for (const em of emails) {
      const risk = String(em.riskLevel || "CLEAN").toUpperCase();
      if (risk === "CLEAN") continue;
      const id = `email-${em.id}`;
      out.push({
        id,
        sourceKind: "email",
        title: em.subject || "(Suspicious Email)",
        vector: em.sender || "Email Threat Engine",
        severity: risk === "HIGH_RISK" ? "CRITICAL" : "WARNING",
        statusLabel: risk,
        stage: stageMap[id] || "NEW",
        timestamp: em.date ? new Date(em.date).toLocaleString() : "Recent",
        raw: em,
      });
    }

    return out.filter((r) => {
      if (sevFilter.length > 0 && !sevFilter.includes(r.severity)) return false;
      if (sourceFilter.length > 0 && !sourceFilter.includes(r.sourceKind)) return false;
      return true;
    });
  }, [incidents, scans, emails, sevFilter, sourceFilter, stageMap]);

  const handleExportJson = useCallback(() => {
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cybershield-incidents-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    glassToast.success("Exported Incidents JSON", `${rows.length} persisted record(s)`);
  }, [rows]);

  const handleExportCsv = useCallback(() => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = ["ID", "Title", "Source", "Vector", "Severity", "Stage", "Timestamp"].join(",");
    const lines = rows.map((r) =>
      [esc(r.id), esc(r.title), esc(r.sourceKind), esc(r.vector), esc(r.severity), esc(r.stage), esc(r.timestamp)].join(",")
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cybershield-incidents-${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    glassToast.success("Exported Incidents CSV", `${rows.length} record(s) saved`);
  }, [rows]);

  useEffect(() => {
    const onExport = () => handleExportJson();
    window.addEventListener("cs2:export-incidents", onExport);
    return () => window.removeEventListener("cs2:export-incidents", onExport);
  }, [handleExportJson]);

  const columns = useMemo<Array<DataTableColumn<RealIncidentRow>>>(
    () => [
      {
        key: "title",
        header: "Incident / Finding",
        sortable: true,
        sortValue: (r) => r.title,
        render: (r) => (
          <div className="min-w-0 max-w-[340px]">
            <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
              {r.title}
            </div>
            <div className="text-[11px] truncate" style={{ color: "var(--cs-text-muted)" }}>
              {r.vector}
            </div>
          </div>
        ),
      },
      {
        key: "source",
        header: "Source",
        sortable: true,
        sortValue: (r) => r.sourceKind,
        render: (r) => (
          <span className="uppercase font-mono text-[10px]" style={{ color: "var(--cs-text-secondary)" }}>
            {r.sourceKind}
          </span>
        ),
      },
      {
        key: "stage",
        header: "Workflow Stage",
        render: (r) => {
          const audit = policyActions[r.id];
          return (
            <div className="flex items-center gap-1.5">
              <StatusPill tone="accent" label={r.stage} />
              {audit && <StatusPill tone="neutral" label={audit.status} />}
            </div>
          );
        },
      },
      {
        key: "severity",
        header: "Severity",
        align: "right",
        sortable: true,
        sortValue: (r) => r.severity,
        render: (r) => (
          <StatusPill
            tone={r.severity === "CRITICAL" ? "critical" : "warn"}
            label={r.severity === "CRITICAL" ? "Alert" : "Warn"}
          />
        ),
      },
    ],
    [policyActions]
  );

  const executePlaybookWithConsent = async () => {
    if (!playbookConsent) return;
    setIsRunningPlaybook(true);
    try {
      await playbookConsent.run();
      await fetchData();
    } finally {
      setIsRunningPlaybook(false);
      setPlaybookConsent(null);
    }
  };

  const triggerRowPlaybook = (item: RealIncidentRow, kind: "ALLOWLIST" | "ISOLATE" | "REPORT") => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (kind === "ALLOWLIST") {
      const sha = typeof item.raw?.sha256 === "string" ? item.raw.sha256 : "";
      const alKind = sha ? "HASH" : item.sourceKind === "email" ? "SENDER" : "PATH";
      const alValue = sha || (item.sourceKind === "email" ? String(item.raw?.sender || item.vector) : item.title);
      setPlaybookConsent({
        title: "Add Finding to Allowlist",
        targetLabel: `${alKind}: ${alValue}`,
        effectDescription: "Persists an active allowlist exclusion in SQLite so matching indicators are suppressed on subsequent scans.",
        danger: false,
        confirmLabel: "Allowlist",
        run: async () => {
          const res = cy?.addAllowlistEntry
            ? await cy.addAllowlistEntry({ kind: alKind, value: alValue, reason: `Playbook allowlist from ${item.title}` })
            : await fetch("/api/remediation/allowlist", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ kind: alKind, value: alValue }),
              }).then((r) => r.json());
          if (res?.ok) {
            recordPolicyAction(item.id, "ACKNOWLEDGED", `Allowlisted ${alValue}`);
            glassToast.success("Allowlist Saved", alValue);
          } else {
            glassToast.error("Allowlist Failed", res?.error || "Unable to save allowlist");
          }
        },
      });
      return;
    }

    if (kind === "REPORT") {
      setPlaybookConsent({
        title: "Open Phishing Report Draft",
        targetLabel: String(item.raw?.sender || item.title),
        effectDescription: "Formats a structured plain-text incident summary and opens a mailto: draft in your default mail client (never auto-submitted).",
        danger: false,
        confirmLabel: "Open Draft",
        run: async () => {
          const res = cy?.reportPhishingEmail
            ? await cy.reportPhishingEmail({
                subject: item.title,
                sender: String(item.raw?.sender || item.vector),
                riskLevel: item.statusLabel,
                riskScore: Number(item.raw?.riskScore || 75),
                findings: Array.isArray(item.raw?.findings) ? item.raw.findings : [],
              })
            : { ok: false, error: "IPC unavailable" };
          if (res?.ok) {
            recordPolicyAction(item.id, "ACKNOWLEDGED", "Prepared phishing report draft");
            glassToast.info("Mail Draft Ready", res.notice);
          } else {
            glassToast.error("Report Failed", res?.error || "Failed");
          }
        },
      });
      return;
    }

    if (item.sourceKind === "email") {
      const sender = String(item.raw?.sender || item.vector || "").trim();
      setPlaybookConsent({
        title: "Block Email Sender",
        targetLabel: sender,
        effectDescription: "Saves this sender to SQLite blocked_senders so future emails from this sender/domain trigger HIGH_RISK alerts across CyberShield and its browser extension.",
        danger: true,
        confirmLabel: "Block Sender",
        run: async () => {
          const res = cy?.blockEmailSender
            ? await cy.blockEmailSender({ sender, reason: `Incident playbook containment (${item.title})` })
            : { ok: false, error: "IPC unavailable" };
          if (res?.ok) {
            await updateStage(item.id, "CONTAINED");
            glassToast.success("Sender Blocked", `${sender} added to blocked_senders`);
          } else {
            glassToast.error("Block Sender Failed", res?.error || "Failed");
          }
        },
      });
      return;
    }

    if (item.sourceKind === "scan" && typeof item.raw?.originalPath === "string" && item.raw.originalPath) {
      const targetPath = String(item.raw.originalPath);
      setPlaybookConsent({
        title: "Quarantine Flagged File",
        targetLabel: targetPath,
        effectDescription: "Moves and XOR-neutralizes this file into CyberShield's protected Quarantine Vault.",
        danger: true,
        confirmLabel: "Quarantine File",
        run: async () => {
          const res = cy?.quarantineFile
            ? await cy.quarantineFile({ filePath: targetPath, reason: `Contained via Incident ${item.title}` })
            : { ok: false, error: "IPC unavailable" };
          if (res?.ok) {
            await updateStage(item.id, "CONTAINED");
            glassToast.success("File Quarantined", targetPath);
          } else {
            glassToast.error("Quarantine Failed", res?.error || "Failed");
          }
        },
      });
      return;
    }

    const ipMatch = `${item.title} ${item.vector} ${JSON.stringify(item.raw)}`.match(
      /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/
    );
    if (ipMatch && ipMatch[0] && !ipMatch[0].startsWith("127.")) {
      const ip = ipMatch[0];
      setPlaybookConsent({
        title: "Block Observed IP in Windows Firewall",
        targetLabel: ip,
        effectDescription: `Creates CyberShield-Block-${ip}-IN and -OUT Windows Firewall rules via UAC.`,
        requiresUac: true,
        danger: true,
        confirmLabel: "Block IP (UAC)",
        run: async () => {
          const res = cy?.blockIpFirewall
            ? await cy.blockIpFirewall({ ip, incidentId: item.id, reason: item.title })
            : { ok: false, error: "IPC unavailable" };
          if (res?.ok) {
            await updateStage(item.id, "CONTAINED");
            glassToast.success("Firewall Rule Created", `Blocked ${ip}`);
          } else {
            glassToast.error("Firewall Block Failed", res?.error || "UAC denied or failed");
          }
        },
      });
      return;
    }

    setPlaybookConsent({
      title: "Mark Incident Contained",
      targetLabel: item.title,
      effectDescription: "Transitions this incident stage to CONTAINED in SQLite and appends an audit hash-chain entry.",
      danger: false,
      confirmLabel: "Mark Contained",
      run: async () => {
        await updateStage(item.id, "CONTAINED");
      },
    });
  };

  const criticalCount = rows.filter((r) => r.severity === "CRITICAL").length;
  const warnCount = rows.filter((r) => r.severity === "WARNING").length;
  const loggedCount = rows.filter((r) => Boolean(policyActions[r.id])).length;

  return (
    <div className="space-y-4">
      {/* Top Workspace Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl<"BOARD" | "REMEDIATION">
          size="md"
          ariaLabel="Incident response sections"
          value={workspaceTab}
          onChange={setWorkspaceTab}
          options={[
            { id: "BOARD", label: "Incidents & Playbooks" },
            { id: "REMEDIATION", label: "Remediation Center" },
          ]}
        />
      </div>

      {workspaceTab === "REMEDIATION" ? (
        <RemediationCenterView />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard
          label="Critical / High Alerts"
          value={criticalCount}
          delta="Real SQLite findings"
          deltaTone={criticalCount > 0 ? "critical" : "healthy"}
          icon={<ShieldAlert className="w-4 h-4" />}
        />
        <MetricCard
          label="Warnings & Suspicious"
          value={warnCount}
          delta="Unsigned binaries / suspicious mail"
          deltaTone={warnCount > 0 ? "warn" : "healthy"}
        />
        <MetricCard
          label="Policy Logged Actions"
          value={loggedCount}
          delta="Auditable ACKNOWLEDGED / CONTAINED / RESOLVED"
          deltaTone="neutral"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
      </div>

      {/* Controls Header */}
      <GlassCard
        title="Incident Response Workspace"
        subtitle="Kanban triage board, analyst notes, playbook logging & real SQLite export"
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<"KANBAN" | "LIST">
              size="sm"
              ariaLabel="Incident view layout"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { id: "KANBAN", label: "Kanban" },
                { id: "LIST", label: "Table" },
              ]}
            />
            <PillFilter
              label="Severity"
              options={[
                { id: "CRITICAL", label: "Critical / Alert" },
                { id: "WARNING", label: "Warning" },
              ]}
              selected={sevFilter}
              onChange={setSevFilter}
            />
            <PillFilter
              label="Source"
              options={[
                { id: "incident", label: "SQLite Incident" },
                { id: "scan", label: "File Scan" },
                { id: "email", label: "Email Engine" },
              ]}
              selected={sourceFilter}
              onChange={setSourceFilter}
            />
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={() => setShowNewForm((s) => !s)}
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              Log Case
            </GlassButton>
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
            >
              CSV
            </GlassButton>
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={() => window.print()}
              icon={<Printer className="w-3.5 h-3.5" />}
            >
              PDF
            </GlassButton>
            <GlassButton
              variant="primary"
              size="sm"
              onClick={handleExportJson}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              JSON
            </GlassButton>
          </div>
        }
      >
        {metaError && (
          <div className="mb-3 p-2.5 rounded-xl text-xs" style={{ backgroundColor: "var(--cs-critical-bg)", color: "var(--cs-critical-text)" }}>
            Persistence sync warning: {metaError}
          </div>
        )}
        {showNewForm && (
          <form
            onSubmit={handleCreateIncident}
            className="mb-4 p-4 rounded-2xl cs-glass-subtle grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-4 space-y-1">
              <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                Case Title
              </label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., Suspicious Outbound Port 4444"
                className="w-full h-9 px-3 rounded-xl border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
            </div>
            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                Severity
              </label>
              <select
                value={newSeverity}
                onChange={(e) => setNewSeverity(e.target.value as any)}
                className="w-full h-9 px-3 rounded-xl border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              >
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
            <div className="md:col-span-4 space-y-1">
              <label className="text-[11px] font-semibold" style={{ color: "var(--cs-text-secondary)" }}>
                Evidence / Context
              </label>
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Observed process, hash, or URL indicator..."
                className="w-full h-9 px-3 rounded-xl border text-xs cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
            </div>
            <div className="md:col-span-2 flex gap-2 justify-end">
              <GlassButton type="submit" variant="primary" size="sm" loading={isCreating}>
                Save Case
              </GlassButton>
            </div>
          </form>
        )}

        {viewMode === "LIST" ? (
          <DataTable<RealIncidentRow>
            rows={rows}
            columns={columns}
            getRowKey={(r) => r.id}
            searchable
            searchPlaceholder="Search recorded incidents, senders, or files..."
            expandable
            onRowClick={(row) => {
              onOpenAlert?.({
                id: row.id,
                kind: row.sourceKind,
                title: row.title,
                subtitle: row.vector,
                severity: row.severity,
                timestamp: row.timestamp,
                source: row.sourceKind.toUpperCase(),
                evidence: row.raw,
              });
            }}
            height={420}
            emptyTitle="No Active Security Incidents"
            emptyDescription="Your local SQLite database has zero critical incidents or flagged scans/emails."
          />
        ) : rows.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 mx-auto opacity-60" style={{ color: "var(--cs-healthy)" }} />
            <div className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              No Active Incidents on Board
            </div>
            <p className="text-xs max-w-md mx-auto" style={{ color: "var(--cs-text-muted)" }}>
              All monitored local endpoint events, PE scans, and email findings are clean. Use &quot;Log Case&quot; above to record a manual analyst investigation.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
            {STAGES.map((col) => {
              const colItems = rows.filter((r) => r.stage === col.id);
              return (
                <div
                  key={col.id}
                  className="rounded-2xl p-3 space-y-2.5 min-h-[280px] border cs-glass-subtle"
                  style={{ borderColor: "var(--cs-border-subtle)" }}
                >
                  <div className="flex items-center justify-between px-1 pb-1 border-b" style={{ borderColor: "var(--cs-border-subtle)" }}>
                    <span className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--cs-text-primary)" }}>
                      {col.label}
                    </span>
                    <StatusPill tone={col.tone} label={String(colItems.length)} />
                  </div>

                  {colItems.length === 0 ? (
                    <div className="py-8 text-center text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      No items in {col.label}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {colItems.map((item) => {
                        const itemNotes = notesMap[item.id] || [];
                        return (
                          <div
                            key={item.id}
                            className="p-3 rounded-xl cs-glass-elevated space-y-2 border"
                            style={{ borderColor: "var(--cs-border-subtle)" }}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenAlert?.({
                                    id: item.id,
                                    kind: item.sourceKind,
                                    title: item.title,
                                    subtitle: item.vector,
                                    severity: item.severity,
                                    timestamp: item.timestamp,
                                    source: item.sourceKind.toUpperCase(),
                                    evidence: { ...item.raw, analystNotes: itemNotes },
                                  })
                                }
                                className="text-left text-xs font-bold hover:underline cursor-pointer line-clamp-2"
                                style={{ color: "var(--cs-text-primary)" }}
                              >
                                {item.title}
                              </button>
                              <StatusPill
                                tone={item.severity === "CRITICAL" ? "critical" : "warn"}
                                label={item.sourceKind}
                              />
                            </div>

                            <div className="text-[11px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                              {item.vector}
                            </div>

                            {itemNotes.length > 0 && (
                              <div className="space-y-1 pt-1 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                                {itemNotes.slice(-2).map((n, idx) => (
                                  <div key={idx} className="text-[10px] font-mono" style={{ color: "var(--cs-text-secondary)" }}>
                                    {n}
                                  </div>
                                ))}
                              </div>
                            )}

                            {activeNoteTarget === item.id ? (
                              <div className="flex gap-1.5 pt-1">
                                <input
                                  type="text"
                                  value={draftNote}
                                  onChange={(e) => setDraftNote(e.target.value)}
                                  placeholder="Analyst note..."
                                  className="flex-1 h-7 px-2 rounded-lg border text-[11px] cs-glass"
                                  style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                                />
                                <button
                                  type="button"
                                  onClick={() => addNoteToIncident(item.id)}
                                  className="px-2 rounded-lg text-[10px] font-semibold cursor-pointer"
                                  style={{ backgroundColor: "var(--cs-accent)", color: "#fff" }}
                                >
                                  Save
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1.5 pt-1">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveNoteTarget(item.id);
                                      setDraftNote("");
                                    }}
                                    className="inline-flex items-center gap-1 text-[10px] font-medium hover:underline cursor-pointer"
                                    style={{ color: "var(--cs-accent)" }}
                                  >
                                    <MessageSquarePlus className="w-3 h-3" />
                                    <span>Add Note</span>
                                  </button>

                                  <select
                                    aria-label={`Change stage for ${item.title}`}
                                    value={item.stage}
                                    onChange={(e) => updateStage(item.id, e.target.value as WorkflowStage)}
                                    className="text-[10px] font-semibold rounded-lg px-1.5 py-0.5 cs-glass border cursor-pointer"
                                    style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
                                  >
                                    {STAGES.map((st) => (
                                      <option key={st.id} value={st.id}>
                                        {st.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="flex flex-wrap gap-1 pt-1 border-t" style={{ borderColor: "var(--cs-border-subtle)" }}>
                                  <button
                                    type="button"
                                    onClick={() => triggerRowPlaybook(item, "ISOLATE")}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                                  >
                                    <ShieldBan className="w-2.5 h-2.5" />
                                    <span>{item.sourceKind === "email" ? "Block Sender" : "Contain"}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => triggerRowPlaybook(item, "ALLOWLIST")}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                                  >
                                    <ShieldCheck className="w-2.5 h-2.5" />
                                    <span>Allowlist</span>
                                  </button>
                                  {item.sourceKind === "email" && (
                                    <button
                                      type="button"
                                      onClick={() => triggerRowPlaybook(item, "REPORT")}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#2F5BFF]/10 text-[#2F5BFF] hover:bg-[#2F5BFF]/20 cursor-pointer"
                                    >
                                      <Wrench className="w-2.5 h-2.5" />
                                      <span>Report</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>
        </>
      )}

      <ConsentConfirmDialog
        open={Boolean(playbookConsent)}
        title={playbookConsent?.title || ""}
        targetLabel={playbookConsent?.targetLabel || ""}
        effectDescription={playbookConsent?.effectDescription || ""}
        requiresUac={playbookConsent?.requiresUac}
        danger={playbookConsent?.danger}
        confirmLabel={playbookConsent?.confirmLabel}
        isSubmitting={isRunningPlaybook}
        onConfirm={executePlaybookWithConsent}
        onCancel={() => setPlaybookConsent(null)}
      />
    </div>
  );
};
