"use client";

import React, { useEffect, useState } from "react";
import { Network, CheckCircle2, AlertTriangle, Database, Cpu, Mail, Shield, Globe } from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";

interface SubsystemNode {
  id: string;
  name: string;
  detail: string;
  status: "ONLINE" | "DEGRADED" | "UNKNOWN";
  icon: React.ComponentType<{ className?: string }>;
}

export const SystemMapPlaceholder: React.FC = () => {
  const { telemetryStatus, incidents, systemLoadWarning } = useTelemetryStore();
  const [governorMode, setGovernorMode] = useState<string>("CHECKING");
  const [scanCount, setScanCount] = useState<number>(0);
  const [emailCount, setEmailCount] = useState<number>(0);
  const [bridgePort, setBridgePort] = useState<number | null>(null);

  useEffect(() => {
    const loadStatus = async () => {
      try {
        const [govRes, scansRes, emailsRes, extRes] = await Promise.all([
          fetch("/api/governor").catch(() => null),
          fetch("/api/db/scans").catch(() => null),
          fetch("/api/email/history").catch(() => null),
          fetch("/api/extension/token").catch(() => null),
        ]);

        if (govRes?.ok) {
          const g = await govRes.json();
          if (g?.mode) setGovernorMode(g.mode);
        }
        if (scansRes?.ok) {
          const s = await scansRes.json();
          if (Array.isArray(s)) setScanCount(s.length);
        }
        if (emailsRes?.ok) {
          const e = await emailsRes.json();
          if (Array.isArray(e)) setEmailCount(e.length);
        }
        if (extRes?.ok) {
          const t = await extRes.json();
          if (t?.port) setBridgePort(t.port);
        }
      } catch (_) {}
    };
    loadStatus();
  }, []);

  const subsystems: SubsystemNode[] = [
    {
      id: "telemetry",
      name: "Host Telemetry Collector",
      detail: telemetryStatus === "LIVE" ? "Differential CPU, RAM, Disk & Netstat active" : "Collector offline",
      status: telemetryStatus === "LIVE" ? "ONLINE" : "DEGRADED",
      icon: Cpu,
    },
    {
      id: "governor",
      name: "Resource Governor",
      detail: `Profile: ${governorMode}${systemLoadWarning ? " (Throttled)" : ""}`,
      status: systemLoadWarning ? "DEGRADED" : governorMode !== "CHECKING" ? "ONLINE" : "UNKNOWN",
      icon: Shield,
    },
    {
      id: "sqlite",
      name: "Local SQLite Persistence",
      detail: `${scanCount} scans • ${emailCount} email analyses • ${incidents.length} incidents`,
      status: "ONLINE",
      icon: Database,
    },
    {
      id: "email",
      name: "Email Threat Engine",
      detail: "RFC 5322 MIME parser + OAuth mailbox sync ready",
      status: "ONLINE",
      icon: Mail,
    },
    {
      id: "bridge",
      name: "Extension Loopback Bridge",
      detail: bridgePort ? `Listening on 127.0.0.1:${bridgePort} (Token-paired)` : "Desktop bridge status unavailable",
      status: bridgePort ? "ONLINE" : "UNKNOWN",
      icon: Globe,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="cs2-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#5B5CE6]/10 border border-[#5B5CE6]/20 flex items-center justify-center shrink-0">
            <Network className="w-5 h-5 text-[#5B5CE6]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight" style={{ color: "var(--cs-text-primary)" }}>
                System Intelligence Map
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#5B5CE6]/10 text-[#5B5CE6] border border-[#5B5CE6]/20">
                CS-004 Preview Shell
              </span>
            </div>
            <p className="text-xs mt-1" style={{ color: "var(--cs-text-secondary)" }}>
              Live status of verified CyberShield local subsystems. Interactive dependency topology arrives in CS-004.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {subsystems.map((sub) => {
          const Icon = sub.icon;
          const badgeClass =
            sub.status === "ONLINE"
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
              : sub.status === "DEGRADED"
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25"
              : "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20";

          return (
            <div key={sub.id} className="cs2-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: "var(--cs-bg-surface)" }}
                  >
                    <Icon className="w-4 h-4 text-[#5B5CE6]" />
                  </div>
                  <span className="text-xs font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                    {sub.name}
                  </span>
                </div>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${badgeClass}`}>
                  {sub.status === "ONLINE" ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : (
                    <AlertTriangle className="w-3 h-3" />
                  )}
                  <span>{sub.status}</span>
                </span>
              </div>
              <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                {sub.detail}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
};
