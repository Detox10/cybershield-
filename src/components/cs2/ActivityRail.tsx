"use client";

import React, { useMemo, useState } from "react";
import { ShieldAlert, FileSearch, Mail, Clock, CheckCircle2 } from "lucide-react";
import { TimelineEvent, ThreatIncident } from "@/store/telemetryStore";
import { EmailHistoryItem, ScanHistoryItem } from "./types";

interface ActivityRailProps {
  incidents: ThreatIncident[];
  timelineEvents: TimelineEvent[];
  scans: ScanHistoryItem[];
  emails: EmailHistoryItem[];
  onNavigateTab: (tab: "scanner" | "email" | "diagnostics") => void;
}

type ActivityFilter = "all" | "incidents" | "scans" | "emails";

interface UnifiedActivityItem {
  id: string;
  kind: "incident" | "timeline" | "scan" | "email";
  title: string;
  subtitle: string;
  badge: string;
  tone: "critical" | "warning" | "safe" | "neutral";
  timeLabel: string;
}

export const ActivityRail: React.FC<ActivityRailProps> = ({
  incidents,
  timelineEvents,
  scans,
  emails,
  onNavigateTab,
}) => {
  const [filter, setFilter] = useState<ActivityFilter>("all");

  const items = useMemo<UnifiedActivityItem[]>(() => {
    const out: UnifiedActivityItem[] = [];

    for (const inc of incidents) {
      const sev = String(inc.severity || "LOW").toUpperCase();
      out.push({
        id: `inc-${inc.id}`,
        kind: "incident",
        title: inc.threatName || (inc as any).title || "Security Incident",
        subtitle: `${inc.vector || "Local Engine"} • ${inc.targetHost || "Host"}`,
        badge: sev,
        tone: sev === "CRITICAL" || sev === "HIGH" ? "critical" : "warning",
        timeLabel: inc.timestamp || "Recent",
      });
    }

    for (const evt of timelineEvents) {
      const tone =
        evt.type === "critical"
          ? "critical"
          : evt.type === "warning"
          ? "warning"
          : evt.type === "success"
          ? "safe"
          : "neutral";
      out.push({
        id: `evt-${evt.id}`,
        kind: "timeline",
        title: evt.title || "System Event",
        subtitle: evt.description || "Recorded telemetry event",
        badge: String(evt.type || "INFO").toUpperCase(),
        tone,
        timeLabel: evt.time || "Recent",
      });
    }

    for (const s of scans) {
      out.push({
        id: `scan-${s.id}`,
        kind: "scan",
        title: s.name || "Scanned File",
        subtitle: s.verdict || `SHA-256: ${String(s.sha256 || "").slice(0, 12)}...`,
        badge: s.isMalicious ? "THREAT" : "CLEAN",
        tone: s.isMalicious ? "critical" : "safe",
        timeLabel: s.timestamp
          ? new Date(s.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "Recent",
      });
    }

    for (const em of emails) {
      const risk = String(em.riskLevel || "UNKNOWN").toUpperCase();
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
            ? "warning"
            : risk === "CLEAN"
            ? "safe"
            : "neutral",
        timeLabel: em.date
          ? new Date(em.date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "Recent",
      });
    }

    if (filter === "incidents") return out.filter((i) => i.kind === "incident" || i.kind === "timeline");
    if (filter === "scans") return out.filter((i) => i.kind === "scan");
    if (filter === "emails") return out.filter((i) => i.kind === "email");
    return out;
  }, [incidents, timelineEvents, scans, emails, filter]);

  const badgeClasses: Record<UnifiedActivityItem["tone"], string> = {
    critical: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25",
    warning: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25",
    safe: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
    neutral: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20",
  };

  return (
    <aside
      aria-label="Live Activity and Alerts"
      className="cs2-card rounded-2xl p-5 flex flex-col h-full min-h-[420px]"
    >
      <div className="flex items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--cs-border)" }}>
        <div>
          <h2 className="text-sm font-semibold tracking-tight" style={{ color: "var(--cs-text-primary)" }}>
            Live Activity &amp; Alerts
          </h2>
          <p className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
            Persisted SQLite events, scans, and emails
          </p>
        </div>
        <span
          className="text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums"
          style={{ backgroundColor: "var(--cs-bg-surface)", color: "var(--cs-text-secondary)" }}
        >
          {items.length}
        </span>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 py-3">
        {(
          [
            { id: "all", label: "All" },
            { id: "incidents", label: "Incidents" },
            { id: "scans", label: "Scans" },
            { id: "emails", label: "Emails" },
          ] as const
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                active ? "bg-[#5B5CE6] text-white" : "hover:bg-slate-500/10"
              }`}
              style={!active ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Feed List */}
      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
        {items.length === 0 ? (
          <div
            className="h-full min-h-[240px] rounded-xl p-5 flex flex-col items-center justify-center text-center space-y-3"
            style={{ backgroundColor: "var(--cs-bg-surface)" }}
          >
            <CheckCircle2 className="w-7 h-7 text-emerald-500" />
            <div className="space-y-1">
              <p className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                No recorded activity yet
              </p>
              <p className="text-[11px] max-w-[220px]" style={{ color: "var(--cs-text-muted)" }}>
                Run a local file hash scan or inspect an email to record verified events in SQLite.
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigateTab("scanner")}
                className="px-3 py-1.5 rounded-lg text-[11px] font-medium bg-[#5B5CE6] text-white hover:bg-[#4F50D6] transition-colors cursor-pointer"
              >
                Scan File
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab("email")}
                className="px-3 py-1.5 rounded-lg text-[11px] font-medium border transition-colors hover:bg-slate-500/10 cursor-pointer"
                style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
              >
                Check Email
              </button>
            </div>
          </div>
        ) : (
          items.slice(0, 30).map((item) => {
            const Icon =
              item.kind === "scan"
                ? FileSearch
                : item.kind === "email"
                ? Mail
                : item.kind === "incident"
                ? ShieldAlert
                : Clock;

            return (
              <div
                key={item.id}
                className="p-3 rounded-xl border transition-colors"
                style={{
                  backgroundColor: "var(--cs-bg-surface)",
                  borderColor: "var(--cs-border)",
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Icon
                      className="w-4 h-4 shrink-0 mt-0.5"
                      style={{ color: "var(--cs-text-muted)" }}
                    />
                    <div className="min-w-0">
                      <p
                        className="text-xs font-medium truncate"
                        style={{ color: "var(--cs-text-primary)" }}
                        title={item.title}
                      >
                        {item.title}
                      </p>
                      <p
                        className="text-[11px] truncate mt-0.5"
                        style={{ color: "var(--cs-text-secondary)" }}
                        title={item.subtitle}
                      >
                        {item.subtitle}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-medium border ${badgeClasses[item.tone]}`}
                  >
                    {item.badge}
                  </span>
                </div>
                <div
                  className="mt-1.5 text-right text-[10px]"
                  style={{ color: "var(--cs-text-muted)" }}
                >
                  {item.timeLabel}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
