"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, ShieldAlert, CheckCircle2 } from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  AlertDrawerItem,
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  MetricCard,
  PillFilter,
  StatusPill,
  glassToast,
} from "@/components/glass";

export interface IncidentsViewProps {
  onOpenAlert?: (item: AlertDrawerItem) => void;
}

interface RealIncidentRow {
  id: string;
  sourceKind: "incident" | "scan" | "email";
  title: string;
  vector: string;
  severity: "CRITICAL" | "WARNING" | "HEALTHY";
  statusLabel: string;
  timestamp: string;
  raw: Record<string, unknown>;
}

export const IncidentsView: React.FC<IncidentsViewProps> = ({ onOpenAlert }) => {
  const { incidents, scans, emails, policyActions } = useTelemetryStore();
  const [sevFilter, setSevFilter] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);

  const rows = useMemo<RealIncidentRow[]>(() => {
    const out: RealIncidentRow[] = [];

    for (const inc of incidents) {
      const s = String(inc.severity || "LOW").toUpperCase();
      out.push({
        id: `inc-${inc.id}`,
        sourceKind: "incident",
        title: inc.threatName || (inc as any).title || "Recorded Incident",
        vector: `${inc.vector || "Local Engine"} • ${inc.targetHost || "Host"}`,
        severity: s === "CRITICAL" || s === "HIGH" ? "CRITICAL" : "WARNING",
        statusLabel: inc.status || "RECORDED",
        timestamp: inc.timestamp || "Session",
        raw: inc as unknown as Record<string, unknown>,
      });
    }

    for (const sc of scans) {
      if (!sc.isMalicious && !sc.quarantined && sc.severity === "CLEAN") continue;
      out.push({
        id: `scan-${sc.id}`,
        sourceKind: "scan",
        title: sc.name || "Flagged Binary",
        vector: sc.verdict || `SHA-256 ${String(sc.sha256 || "").slice(0, 12)}...`,
        severity: sc.isMalicious ? "CRITICAL" : "WARNING",
        statusLabel: sc.quarantined ? "QUARANTINED" : sc.severity || "FLAGGED",
        timestamp: sc.timestamp ? new Date(sc.timestamp).toLocaleString() : "Recent",
        raw: sc,
      });
    }

    for (const em of emails) {
      const risk = String(em.riskLevel || "CLEAN").toUpperCase();
      if (risk === "CLEAN") continue;
      out.push({
        id: `email-${em.id}`,
        sourceKind: "email",
        title: em.subject || "(Suspicious Email)",
        vector: em.sender || "Email Threat Engine",
        severity: risk === "HIGH_RISK" ? "CRITICAL" : "WARNING",
        statusLabel: risk,
        timestamp: em.date ? new Date(em.date).toLocaleString() : "Recent",
        raw: em,
      });
    }

    return out.filter((r) => {
      if (sevFilter.length > 0 && !sevFilter.includes(r.severity)) return false;
      if (sourceFilter.length > 0 && !sourceFilter.includes(r.sourceKind)) return false;
      return true;
    });
  }, [incidents, scans, emails, sevFilter, sourceFilter]);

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
        key: "policy",
        header: "Policy Response",
        render: (r) => {
          const audit = policyActions[r.id];
          return audit ? (
            <StatusPill tone="accent" label={`Policy Logged: ${audit.status}`} />
          ) : (
            <StatusPill tone="neutral" label={r.statusLabel} />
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

  const criticalCount = rows.filter((r) => r.severity === "CRITICAL").length;
  const warnCount = rows.filter((r) => r.severity === "WARNING").length;
  const loggedCount = rows.filter((r) => Boolean(policyActions[r.id])).length;

  return (
    <div className="space-y-4">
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
          delta="Auditable ACKNOWLEDGED / QUEUED / IGNORED"
          deltaTone="neutral"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
      </div>

      <GlassCard
        title="SQLite Incident & Finding Queue"
        subtitle="Zero simulated incidents — populated strictly from local SQLite database tables"
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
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
              variant="primary"
              size="sm"
              onClick={handleExportJson}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              Export JSON
            </GlassButton>
          </div>
        }
      >
        <DataTable<RealIncidentRow>
          rows={rows}
          columns={columns}
          getRowKey={(r) => r.id}
          searchable
          searchPlaceholder="Search recorded incidents, senders, or files..."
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
      </GlassCard>
    </div>
  );
};
