"use client";

import React, { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, ShieldAlert, FileSearch, Mail } from "lucide-react";
import { AlertDrawerItem } from "./AlertDrawer";
import { StatusPill } from "./StatusPill";

export interface NotificationItem {
  id: string;
  title: string;
  subtitle: string;
  severity: "CRITICAL" | "WARNING" | "HEALTHY";
  kind: "incident" | "scan" | "email" | "timeline";
  timestamp: string;
  drawerPayload: AlertDrawerItem;
}

export interface NotificationCenterProps {
  notifications: NotificationItem[];
  acknowledgedIds: Record<string, boolean>;
  onAcknowledgeAll: () => void;
  onOpenNotification: (item: NotificationItem) => void;
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  notifications,
  acknowledgedIds,
  onAcknowledgeAll,
  onOpenNotification,
}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const unreadCount = notifications.filter((n) => !acknowledgedIds[n.id]).length;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={open}
        className="relative w-9 h-9 rounded-full cs-glass-subtle flex items-center justify-center hover:brightness-95 transition-all cursor-pointer"
        style={{ color: "var(--cs-text-primary)" }}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span
            className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center tabular-nums"
            style={{ backgroundColor: "var(--cs-critical)" }}
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[22px] p-3 z-50 cs-glass-elevated space-y-2.5"
          role="dialog"
          aria-label="Notification Center"
        >
          <div
            className="flex items-center justify-between pb-2 border-b"
            style={{ borderColor: "var(--cs-border-subtle)" }}
          >
            <div>
              <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                Notification Center
              </div>
              <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                {unreadCount} unread security or telemetry notice{unreadCount === 1 ? "" : "s"}
              </div>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onAcknowledgeAll}
                className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline cursor-pointer"
                style={{ color: "var(--cs-accent)" }}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {notifications.length === 0 ? (
              <div className="py-6 text-center text-xs" style={{ color: "var(--cs-text-muted)" }}>
                All quiet — no pending notifications.
              </div>
            ) : (
              notifications.slice(0, 15).map((n) => {
                const Icon =
                  n.kind === "email" ? Mail : n.kind === "scan" ? FileSearch : ShieldAlert;
                const read = Boolean(acknowledgedIds[n.id]);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      onOpenNotification(n);
                      setOpen(false);
                    }}
                    className={`w-full text-left p-2.5 rounded-xl cs-glass-subtle hover:brightness-95 transition-all flex items-start justify-between gap-2 cursor-pointer ${
                      read ? "opacity-65" : ""
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <Icon className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: "var(--cs-accent)" }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                          {n.title}
                        </div>
                        <div className="text-[10px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                          {n.subtitle}
                        </div>
                      </div>
                    </div>
                    <StatusPill
                      tone={n.severity === "CRITICAL" ? "critical" : n.severity === "WARNING" ? "warn" : "healthy"}
                      label={n.severity === "CRITICAL" ? "Alert" : n.severity === "WARNING" ? "Warn" : "OK"}
                    />
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
