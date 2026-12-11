"use client";

import React, { useMemo, useState } from "react";
import { ShieldAlert, FileSearch, Mail, Clock, CheckCircle2, ChevronRight } from "lucide-react";
import { TimelineEvent, ThreatIncident, useTelemetryStore } from "@/store/telemetryStore";
import { AlertDrawerItem, SegmentedControl, StatusPill, StatusTone } from "@/components/glass";
import { EmailHistoryItem, ScanHistoryItem } from "./types";

interface ActivityRailProps {
  incidents: ThreatIncident[];
  timelineEvents: TimelineEvent[];
  scans: ScanHistoryItem[];
  emails: EmailHistoryItem[];
  severityFilters?: string[];
  scrubTimestamp?: number | null;
  onOpenAlert?: (item: AlertDrawerItem) => void;
  onNavigateTab: (tab: "scanner" | "email" | "diagnostics" | "incidents") => void;
}

type ActivityFilter = "all" | "incidents" | "scans" | "emails";

interface UnifiedActivityItem {
  id: string;
  kind: "incident" | "timeline" | "scan" | "email";
  title: string;
  subtitle: string;
  badge: string;
  tone: StatusTone;
  severityGroup: "CRITICAL" | "WARNING" | "HEALTHY";
  timestampMs: number | null;
  timeLabel: string;
  raw: unknown;
}

export const ActivityRail: React.FC<ActivityRailProps> = ({
  incidents,
  timelineEvents,
  scans,
  emails,
  severityFilters = [],
  scrubTimestamp = null,
  onOpenAlert,
  onNavigateTab,
}) => {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const policyActions = useTelemetryStore((s) => s.policyActions);

  const items = useMemo<UnifiedActivityItem[]>(() => {
    const out: UnifiedActivityItem[] = [];

    for (const inc of incidents) {
      const sev = String(inc.severity || "LOW").toUpperCase();
      const isCrit = sev === "CRITICAL" || sev === "HIGH";
      const parsedTs = (inc as any).createdAt ? new Date((inc as any).createdAt).getTime() : null;
      out.push({
        id: `inc-${inc.id}`,
        kind: "incident",
        title: inc.threatName || (inc as any).title || "Security Incident",
        subtitle: `${inc.vector || "Local Engine"} • ${inc.targetHost || "Host"}`,
        badge: sev,
        tone: isCrit ? "critical" : "warn",
        severityGroup: isCrit ? "CRITICAL" : "WARNING",
        timestampMs: parsedTs && !Number.isNaN(parsedTs) ? parsedTs : null,
        timeLabel: inc.timestamp || "Recent",
        raw: inc,
      });
    }

    for (const evt of timelineEvents) {
      const tone: StatusTone =
        evt.type === "critical"
          ? "critical"
          : evt.type === "warning"
          ? "warn"
          : evt.type === "success"
          ? "healthy"
          : "neutral";
      const severityGroup =
        evt.type === "critical" ? "CRITICAL" : evt.type === "warning" ? "WARNING" : "HEALTHY";
      const parsedTs = (evt as any).createdAt ? new Date((evt as any).createdAt).getTime() : null;
      out.push({
        id: `evt-${evt.id}`,
        kind: "timeline",
        title: evt.title || "System Event",
        subtitle: evt.description || "Recorded telemetry event",
        badge: String(evt.type || "INFO").toUpperCase(),
        tone,
        severityGroup,
        timestampMs: parsedTs && !Number.isNaN(parsedTs) ? parsedTs : null,
        timeLabel: evt.time || "Recent",
        raw: evt,
      });
    }

    for (const s of scans) {
      const parsedTs = s.timestamp ? new Date(s.timestamp).getTime() : null;
      out.push({
        id: `scan-${s.id}`,
        kind: "scan",
        title: s.name || "Scanned File",
        subtitle: s.verdict || `SHA-256: ${String(s.sha256 || "").slice(0, 12)}...`,
        badge: s.isMalicious ? "ALERT" : "HEALTHY",
        tone: s.isMalicious ? "critical" : "healthy",
        severityGroup: s.isMalicious ? "CRITICAL" : "HEALTHY",
        timestampMs: parsedTs && !Number.isNaN(parsedTs) ? parsedTs : null,
        timeLabel: parsedTs
          ? new Date(parsedTs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "Recent",
        raw: s,
      });
    }

    for (const em of emails) {
      const risk = String(em.riskLevel || "UNKNOWN").toUpperCase();
      const parsedTs = em.date ? new Date(em.date).getTime() : null;
      out.push({
        id: `email-${em.id}`,
        kind: "email",
        title: em.subject || "(No Subject)",
        subtitle: em.sender || "Analyzed message",
        badge: risk,
        tone:
          risk === "HIGH_RISK"
            ? "critical"
            : risk === "SUSPICIOUS"
            ? "warn"
            : risk === "CLEAN"
            ? "healthy"
            : "neutral",
        severityGroup:
          risk === "HIGH_RISK" ? "CRITICAL" : risk === "SUSPICIOUS" ? "WARNING" : "HEALTHY",
        timestampMs: parsedTs && !Number.isNaN(parsedTs) ? parsedTs : null,
        timeLabel: parsedTs
          ? new Date(parsedTs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "Recent",
        raw: em,
      });
    }

    return out.filter((item) => {
      if (filter === "incidents" && item.kind !== "incident" && item.kind !== "timeline") return false;
      if (filter === "scans" && item.kind !== "scan") return false;
      if (filter === "emails" && item.kind !== "email") return false;
      if (severityFilters.length > 0 && !severityFilters.includes(item.severityGroup)) return false;
      if (scrubTimestamp !== null && item.timestampMs !== null && item.timestampMs > scrubTimestamp) {
        return false;
      }
      return true;
    });
  }, [incidents, timelineEvents, scans, emails, filter, severityFilters, scrubTimestamp]);

  const handleItemClick = (item: UnifiedActivityItem) => {
    if (!onOpenAlert) return;
    onOpenAlert({
      id: item.id,
      kind: item.kind,
      title: item.title,
      subtitle: item.subtitle,
      severity:
        item.severityGroup === "CRITICAL"
          ? "CRITICAL"
          : item.severityGroup === "WARNING"
          ? "WARNING"
          : "HEALTHY",
      timestamp: item.timeLabel,
      source: item.kind.toUpperCase(),
      evidence: item.raw as Record<string, unknown>,
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <SegmentedControl<ActivityFilter>
          size="sm"
          ariaLabel="Activity category filter"
          value={filter}
          onChange={setFilter}
          options={[
            { id: "all", label: "All" },
            { id: "incidents", label: "Incidents" },
            { id: "scans", label: "Scans" },
            { id: "emails", label: "Emails" },
          ]}
        />
        <span className="text-[11px] font-mono tabular-nums" style={{ color: "var(--cs-text-muted)" }}>
          {items.length} events
        </span>
      </div>

      <div className="h-[232px] overflow-y-auto pr-1 space-y-2">
        {items.length === 0 ? (
          <div
            className="h-full rounded-2xl flex flex-col items-center justify-center text-center px-4 cs-glass-subtle"
          >
            <CheckCircle2 className="w-6 h-6 mb-2" style={{ color: "var(--cs-healthy)" }} />
            <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              No Matching SQLite Events
            </div>
            <p className="text-[11px] mt-1 max-w-[230px]" style={{ color: "var(--cs-text-muted)" }}>
              Scan a file or inspect an email to record real auditable events here.
            </p>
            <div className="flex items-center gap-2 mt-3">
              <button
                type="button"
                onClick={() => onNavigateTab("scanner")}
                className="px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer cs-glass-elevated"
                style={{ color: "var(--cs-accent)" }}
              >
                Scan File
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab("email")}
                className="px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer cs-glass-elevated"
                style={{ color: "var(--cs-text-secondary)" }}
              >
                Check Email
              </button>
            </div>
          </div>
        ) : (
          items.slice(0, 30).map((item) => {
            const KindIcon =
              item.kind === "scan"
                ? FileSearch
                : item.kind === "email"
                ? Mail
                : item.kind === "incident"
                ? ShieldAlert
                : Clock;
            const policy = policyActions[item.id];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleItemClick(item)}
                className="w-full text-left p-3 rounded-2xl cs-glass-subtle hover:brightness-[0.98] transition-all flex items-start justify-between gap-2.5 cursor-pointer"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <KindIcon
                    className="w-4 h-4 mt-0.5 shrink-0"
                    style={{ color: "var(--cs-text-secondary)" }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                      {item.title}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                      {item.subtitle}
                    </div>
                    {policy && (
                      <div className="mt-1">
                        <StatusPill tone="accent" label={`Policy Logged: ${policy.status}`} />
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1 shrink-0">
                  <StatusPill tone={item.tone} label={item.badge} />
                  <span className="text-[10px] inline-flex items-center gap-0.5" style={{ color: "var(--cs-text-muted)" }}>
                    <span>{item.timeLabel}</span>
                    <ChevronRight className="w-3 h-3" />
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
