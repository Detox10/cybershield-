"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ShieldBan,
  CheckCircle2,
  MailX,
  RotateCcw,
  Trash2,
  ShieldCheck,
  RefreshCw,
  History,
  Plus,
} from "lucide-react";
import { GlassButton, GlassCard, StatusPill, glassToast } from "@/components/glass";
import { ConsentConfirmDialog } from "./ConsentConfirmDialog";

interface AllowlistEntry {
  id: string;
  kind: string;
  value: string;
  reason?: string;
  createdAt: string;
}

interface BlockedSenderEntry {
  id: string;
  sender: string;
  reason?: string;
  createdAt: string;
}

interface RemediationActionRecord {
  id: string;
  actionType: string;
  target: string;
  metadata?: any;
  status: "ACTIVE" | "UNDONE" | "FAILED";
  errorMessage?: string | null;
  createdAt: string;
  undoneAt?: string | null;
}

export const RemediationCenterView: React.FC = () => {
  const [allowlist, setAllowlist] = useState<AllowlistEntry[]>([]);
  const [blockedSenders, setBlockedSenders] = useState<BlockedSenderEntry[]>([]);
  const [actions, setActions] = useState<RemediationActionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Quick manual forms
  const [ipInput, setIpInput] = useState("");
  const [allowKind, setAllowKind] = useState<"HASH" | "PATH" | "PROCESS" | "IP" | "SENDER">("HASH");
  const [allowValue, setAllowValue] = useState("");
  const [senderInput, setSenderInput] = useState("");

  const [pendingConsent, setPendingConsent] = useState<{
    title: string;
    targetLabel: string;
    effectDescription: string;
    requiresUac?: boolean;
    danger?: boolean;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);

  const loadState = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.getRemediationState
        ? await cy.getRemediationState()
        : await fetch("/api/remediation/state").then((r) => (r.ok ? r.json() : null));
      if (res) {
        setAllowlist(Array.isArray(res.allowlist) ? res.allowlist : []);
        setBlockedSenders(Array.isArray(res.blockedSenders) ? res.blockedSenders : []);
        setActions(Array.isArray(res.actions) ? res.actions : []);
      }
    } catch (_) {
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const executeWithConsent = async () => {
    if (!pendingConsent) return;
    setIsExecuting(true);
    try {
      await pendingConsent.run();
      await loadState();
    } finally {
      setIsExecuting(false);
      setPendingConsent(null);
    }
  };

  const activeFirewallBlocks = actions.filter((a) => a.actionType === "BLOCK_IP" && a.status === "ACTIVE");

  const handleRequestBlockIp = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = ipInput.trim();
    if (!clean) return;
    setPendingConsent({
      title: "Block IP in Windows Firewall",
      targetLabel: clean,
      effectDescription: `Creates CyberShield-Block-${clean}-IN and -OUT Windows Firewall block rules and records an entry in the tamper-evident policy audit hash chain.`,
      requiresUac: true,
      danger: true,
      confirmLabel: "Block IP (UAC)",
      run: async () => {
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        const res = cy?.blockIpFirewall
          ? await cy.blockIpFirewall({ ip: clean, reason: "Manual block via Remediation Center" })
          : await fetch("/api/remediation/block-ip", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ip: clean }),
            }).then((r) => r.json());
        if (res?.ok) {
          setIpInput("");
          glassToast.success("Firewall Rule Created", `Inbound & outbound traffic blocked for ${clean}`);
        } else {
          glassToast.error("Firewall Block Failed", res?.error || "UAC denied or invalid IP");
        }
      },
    });
  };

  const handleRequestAllowlist = (e: React.FormEvent) => {
    e.preventDefault();
    const val = allowValue.trim();
    if (!val) return;
    setPendingConsent({
      title: `Add ${allowKind} to Allowlist`,
      targetLabel: `${allowKind}: ${val}`,
      effectDescription: "Persists an active allowlist exclusion in SQLite so matching files or indicators are suppressed cleanly by CyberShield scanners.",
      danger: false,
      confirmLabel: "Save Allowlist Entry",
      run: async () => {
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        const res = cy?.addAllowlistEntry
          ? await cy.addAllowlistEntry({ kind: allowKind, value: val, reason: "Added in Remediation Center" })
          : await fetch("/api/remediation/allowlist", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ kind: allowKind, value: val }),
            }).then((r) => r.json());
        if (res?.ok) {
          setAllowValue("");
          glassToast.success("Allowlist Updated", `${allowKind}: ${val}`);
        } else {
          glassToast.error("Allowlist Error", res?.error || "Failed");
        }
      },
    });
  };

  const handleRequestBlockSender = (e: React.FormEvent) => {
    e.preventDefault();
    const val = senderInput.trim();
    if (!val) return;
    setPendingConsent({
      title: "Block Email Sender",
      targetLabel: val,
      effectDescription: "Adds this email address or @domain to SQLite blocked_senders so both Desktop Email Security and Browser Extension raise HIGH_RISK alerts on future messages.",
      danger: true,
      confirmLabel: "Block Sender",
      run: async () => {
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        const res = cy?.blockEmailSender
          ? await cy.blockEmailSender({ sender: val, reason: "Blocked in Remediation Center" })
          : await fetch("/api/remediation/block-sender", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sender: val }),
            }).then((r) => r.json());
        if (res?.ok) {
          setSenderInput("");
          glassToast.success("Sender Blocked", `${val} saved to SQLite blocked_senders`);
        } else {
          glassToast.error("Block Sender Error", res?.error || "Failed");
        }
      },
    });
  };

  const handleUndoAction = (action: RemediationActionRecord) => {
    const isFw = action.actionType === "BLOCK_IP";
    setPendingConsent({
      title: `Undo ${action.actionType}`,
      targetLabel: action.target,
      effectDescription: isFw
        ? `Deletes the Windows Firewall rules for ${action.target} and marks the action UNDONE in audit history.`
        : `Reverts ${action.actionType} on ${action.target} and logs an undo record in the tamper-evident audit chain.`,
      requiresUac: isFw,
      danger: false,
      confirmLabel: "Confirm Undo",
      run: async () => {
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        const res = cy?.undoRemediationAction
          ? await cy.undoRemediationAction({ actionId: action.id })
          : await fetch("/api/remediation/undo", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ actionId: action.id }),
            }).then((r) => r.json());
        if (res?.ok) {
          glassToast.success("Remediation Undone", `${action.target} reverted cleanly`);
        } else {
          glassToast.error("Undo Failed", res?.error || "Unable to undo action");
        }
      },
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Manual Block IP */}
        <GlassCard
          title="Windows Firewall IP Block"
          subtitle="Creates real IN/OUT netsh block rules (UAC)"
        >
          <form onSubmit={handleRequestBlockIp} className="space-y-2.5 text-xs">
            <input
              type="text"
              value={ipInput}
              onChange={(e) => setIpInput(e.target.value)}
              placeholder="e.g., 203.0.113.45"
              className="w-full h-9 px-3 rounded-xl border font-mono cs-glass"
              style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
            />
            <GlassButton type="submit" variant="danger" size="sm" icon={<ShieldBan className="w-3.5 h-3.5" />}>
              Block IP via Firewall
            </GlassButton>
          </form>
        </GlassCard>

        {/* Manual Allowlist */}
        <GlassCard
          title="Scanner & Policy Allowlist"
          subtitle="Suppress known-safe hashes, paths, or IPs"
        >
          <form onSubmit={handleRequestAllowlist} className="space-y-2.5 text-xs">
            <div className="flex gap-2">
              <select
                value={allowKind}
                onChange={(e) => setAllowKind(e.target.value as any)}
                className="h-9 px-2 rounded-xl border cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              >
                <option value="HASH">SHA-256</option>
                <option value="PATH">PATH</option>
                <option value="PROCESS">PROCESS</option>
                <option value="IP">IP</option>
                <option value="SENDER">SENDER</option>
              </select>
              <input
                type="text"
                value={allowValue}
                onChange={(e) => setAllowValue(e.target.value)}
                placeholder="Value to exclude..."
                className="flex-1 h-9 px-3 rounded-xl border font-mono cs-glass"
                style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
              />
            </div>
            <GlassButton type="submit" variant="primary" size="sm" icon={<Plus className="w-3.5 h-3.5" />}>
              Add Allowlist Entry
            </GlassButton>
          </form>
        </GlassCard>

        {/* Manual Blocked Sender */}
        <GlassCard
          title="Email Sender Blocklist"
          subtitle="Flagged in Desktop & Browser Extension"
        >
          <form onSubmit={handleRequestBlockSender} className="space-y-2.5 text-xs">
            <input
              type="text"
              value={senderInput}
              onChange={(e) => setSenderInput(e.target.value)}
              placeholder="attacker@evil.example or @evil.example"
              className="w-full h-9 px-3 rounded-xl border font-mono cs-glass"
              style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-primary)" }}
            />
            <GlassButton type="submit" variant="danger" size="sm" icon={<MailX className="w-3.5 h-3.5" />}>
              Block Sender / Domain
            </GlassButton>
          </form>
        </GlassCard>
      </div>

      {/* Active Rules Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <GlassCard
          title={`Active Firewall Blocks (${activeFirewallBlocks.length})`}
          subtitle="Live CyberShield-Block-* rules"
        >
          {activeFirewallBlocks.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: "var(--cs-text-muted)" }}>
              No active IP blocks. Blocked IPs only appear here when elevated netsh execution succeeds.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {activeFirewallBlocks.map((fw) => (
                <div key={fw.id} className="p-2.5 rounded-xl cs-glass-subtle flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>{fw.target}</div>
                    <div className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                      {new Date(fw.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <GlassButton variant="secondary" size="sm" onClick={() => handleUndoAction(fw)} icon={<RotateCcw className="w-3 h-3" />}>
                    Unblock
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard title={`Active Allowlist (${allowlist.length})`} subtitle="Honored by ExtendedScanner">
          {allowlist.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: "var(--cs-text-muted)" }}>
              No allowlist exclusions configured.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {allowlist.map((al) => (
                <div key={al.id} className="p-2.5 rounded-xl cs-glass-subtle flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <StatusPill tone="accent" label={al.kind} size="sm" />
                    <div className="font-mono text-[11px] truncate mt-1" style={{ color: "var(--cs-text-primary)" }}>
                      {al.value}
                    </div>
                  </div>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setPendingConsent({
                        title: "Remove Allowlist Entry",
                        targetLabel: `${al.kind}: ${al.value}`,
                        effectDescription: "Deactivates this allowlist exclusion in SQLite so future scans evaluate the target normally.",
                        danger: false,
                        confirmLabel: "Remove",
                        run: async () => {
                          const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                          if (cy?.removeAllowlistEntry) await cy.removeAllowlistEntry({ id: al.id });
                          glassToast.success("Allowlist Entry Removed", al.value);
                        },
                      })
                    }
                    icon={<Trash2 className="w-3 h-3" />}
                  >
                    Remove
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard title={`Blocked Senders (${blockedSenders.length})`} subtitle="Enforced in Email & Extension">
          {blockedSenders.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: "var(--cs-text-muted)" }}>
              No blocked senders or domains yet.
            </p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {blockedSenders.map((bs) => (
                <div key={bs.id} className="p-2.5 rounded-xl cs-glass-subtle flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
                      {bs.sender}
                    </div>
                    <div className="text-[10px] truncate" style={{ color: "var(--cs-text-muted)" }}>
                      {bs.reason}
                    </div>
                  </div>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setPendingConsent({
                        title: "Unblock Email Sender",
                        targetLabel: bs.sender,
                        effectDescription: "Removes this sender from SQLite blocked_senders.",
                        danger: false,
                        confirmLabel: "Unblock",
                        run: async () => {
                          const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
                          if (cy?.unblockEmailSender) await cy.unblockEmailSender({ id: bs.id, sender: bs.sender });
                          glassToast.success("Sender Unblocked", bs.sender);
                        },
                      })
                    }
                    icon={<RotateCcw className="w-3 h-3" />}
                  >
                    Unblock
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Complete Remediation History */}
      <GlassCard
        title={`Remediation Action History (${actions.length})`}
        subtitle="Real OS & SQLite mutations backed by SHA-256 tamper-evident audit logging"
        headerActions={
          <GlassButton variant="secondary" size="sm" onClick={loadState} loading={isLoading} icon={<RefreshCw className="w-3.5 h-3.5" />}>
            Refresh
          </GlassButton>
        }
      >
        {actions.length === 0 ? (
          <div className="py-8 text-center text-xs space-y-1.5" style={{ color: "var(--cs-text-muted)" }}>
            <History className="w-6 h-6 mx-auto opacity-45" />
            <div>No remediation actions executed yet. Every firewall rule, process termination, allowlist, and sender block is logged here.</div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-muted)" }}>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 px-3 font-medium">Target</th>
                  <th className="py-2 px-3 font-medium">Outcome</th>
                  <th className="py-2 px-3 font-medium">Timestamp / Details</th>
                  <th className="py-2 pl-3 font-medium text-right">Undo</th>
                </tr>
              </thead>
              <tbody>
                {actions.map((act) => {
                  const canUndo =
                    act.status === "ACTIVE" &&
                    (act.actionType === "BLOCK_IP" || act.actionType === "ALLOWLIST" || act.actionType === "BLOCK_SENDER");
                  return (
                    <tr key={act.id} className="border-b last:border-b-0" style={{ borderColor: "var(--cs-border-subtle)" }}>
                      <td className="py-2 pr-3 font-mono font-semibold text-[11px]" style={{ color: "var(--cs-text-primary)" }}>
                        {act.actionType}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] max-w-[220px] truncate" style={{ color: "var(--cs-text-primary)" }}>
                        {act.target}
                      </td>
                      <td className="py-2 px-3">
                        <StatusPill
                          tone={act.status === "ACTIVE" ? "healthy" : act.status === "FAILED" ? "critical" : "neutral"}
                          label={act.status}
                          size="sm"
                        />
                      </td>
                      <td className="py-2 px-3 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                        <div>{new Date(act.createdAt).toLocaleString()}</div>
                        {act.errorMessage && (
                          <div className="text-rose-500 text-[10px]">{act.errorMessage}</div>
                        )}
                      </td>
                      <td className="py-2 pl-3 text-right">
                        {canUndo ? (
                          <GlassButton variant="secondary" size="sm" onClick={() => handleUndoAction(act)} icon={<RotateCcw className="w-3 h-3" />}>
                            Undo
                          </GlassButton>
                        ) : act.status === "ACTIVE" ? (
                          <span className="inline-flex items-center gap-1 text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                            <ShieldCheck className="w-3 h-3" /> Recorded
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                            <CheckCircle2 className="w-3 h-3" /> {act.status}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      <ConsentConfirmDialog
        open={Boolean(pendingConsent)}
        title={pendingConsent?.title || ""}
        targetLabel={pendingConsent?.targetLabel || ""}
        effectDescription={pendingConsent?.effectDescription || ""}
        requiresUac={pendingConsent?.requiresUac}
        danger={pendingConsent?.danger}
        confirmLabel={pendingConsent?.confirmLabel}
        isSubmitting={isExecuting}
        onConfirm={executeWithConsent}
        onCancel={() => setPendingConsent(null)}
      />
    </div>
  );
};
