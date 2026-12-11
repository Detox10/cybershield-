"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Lock,
  FileSearch,
  CheckCircle2,
  AlertTriangle,
  FileCode,
  Upload,
  Search,
  ShieldCheck,
  ShieldAlert,
  Cpu,
} from "lucide-react";
import { useTelemetryStore } from "@/store/telemetryStore";
import {
  DataTable,
  DataTableColumn,
  GlassButton,
  GlassCard,
  StatusPill,
  glassToast,
} from "@/components/glass";

interface PeSectionInfo {
  name: string;
  virtualSize: number;
  virtualAddress: string;
  rawSize: number;
  entropy: number;
  readable: boolean;
  writable: boolean;
  executable: boolean;
  isWritableExecutable: boolean;
}

interface PeInspectionResult {
  isPe: boolean;
  classification?: "CLEAN_SIGNED" | "UNSIGNED_PE" | "SUSPICIOUS_PE" | "NOT_PE";
  reason?: string;
  error?: string;
  format?: string;
  machine?: string;
  subsystem?: string;
  isDll?: boolean;
  compiledAt?: string | null;
  entryPoint?: string;
  hasCertificateTable?: boolean;
  securityFlags?: {
    aslr: boolean;
    highEntropyVa: boolean;
    depNx: boolean;
    cfg: boolean;
    noSeh: boolean;
  };
  authenticode?: {
    status: string;
    statusMessage?: string | null;
    subject?: string | null;
    issuer?: string | null;
    thumbprint?: string | null;
  };
  sections?: PeSectionInfo[];
  indicators?: string[];
}

interface ScanFlowProps {
  onSetCoreState?: (state: any) => void;
}

export const ScanFlow: React.FC<ScanFlowProps> = () => {
  const { scans, fetchData } = useTelemetryStore();
  const [isScanning, setIsScanning] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [scanResult, setScanResult] = useState<{
    name: string;
    hash: string;
    error?: string;
    path?: string;
    peInfo?: PeInspectionResult | null;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const inspectLocalFile = async (file: File) => {
    setIsScanning(true);
    setScanResult(null);

    try {
      const filePath = (file as any).path;
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;

      if (!filePath || !cy?.hashFile) {
        setScanResult({
          name: file.name,
          hash: "Unavailable outside Electron desktop runtime",
          error: "Local file path unavailable for native PE inspection",
          peInfo: {
            isPe: false,
            classification: "NOT_PE",
            reason: "Local file path unavailable for native PE inspection",
          },
        });
        setIsScanning(false);
        return;
      }

      const [res, peInfo] = await Promise.all([
        cy.hashFile(filePath),
        typeof cy.inspectPe === "function" ? cy.inspectPe(filePath).catch(() => null) : Promise.resolve(null),
      ]);

      if (res.error) {
        setScanResult({
          name: file.name,
          path: filePath,
          hash: "Error: " + res.error,
          error: res.error,
          peInfo,
        });
        glassToast.error("File Inspection Blocked or Failed", res.error);
      } else {
        setScanResult({ name: file.name, path: filePath, hash: res.hash, peInfo });

        const maxEntropy =
          peInfo?.sections?.reduce(
            (max: number, sec: PeSectionInfo) => Math.max(max, sec.entropy || 0),
            0
          ) ?? 0;
        const isSuspiciousPe = peInfo?.isPe && peInfo?.classification === "SUSPICIOUS_PE";
        const severity = isSuspiciousPe
          ? "HIGH"
          : peInfo?.classification === "UNSIGNED_PE"
          ? "LOW"
          : "CLEAN";
        const verdict = peInfo?.isPe
          ? `PE (${peInfo.classification}) · Sig: ${peInfo.authenticode?.status || "Unknown"}`
          : "SHA-256 Computed Locally";

        await cy.addScan({
          id: `scan-${Date.now()}`,
          name: file.name,
          size: String(file.size ?? 0),
          type: file.type || "Local File",
          sha256: res.hash,
          entropy: maxEntropy,
          isMalicious: Boolean(isSuspiciousPe),
          severity,
          positives: isSuspiciousPe ? peInfo?.indicators?.length || 1 : 0,
          totalEngines: 1,
          verdict,
          quarantined: false,
          originalPath: filePath,
          timestamp: new Date().toISOString(),
        });
        fetchData();
        glassToast.success(`Scanned ${file.name}`, verdict);
      }
    } catch (err: any) {
      console.error(err);
      setScanResult({ name: file.name, hash: "IPC Error: " + String(err), error: String(err) });
      glassToast.error("Scanner IPC Error", String(err));
    } finally {
      setIsScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) await inspectLocalFile(file);
  };

  const historyCols = useMemo<Array<DataTableColumn<any>>>(
    () => [
      {
        key: "name",
        header: "Scanned File",
        sortable: true,
        sortValue: (r) => r.name || "",
        render: (r) => (
          <div className="min-w-0 max-w-[260px]">
            <div className="font-semibold truncate" style={{ color: "var(--cs-text-primary)" }}>
              {r.name}
            </div>
            <div className="text-[10px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
              {String(r.sha256 || "").slice(0, 24)}...
            </div>
          </div>
        ),
      },
      {
        key: "verdict",
        header: "Verdict",
        render: (r) => (
          <span className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
            {r.verdict || "Analyzed"}
          </span>
        ),
      },
      {
        key: "status",
        header: "Severity",
        align: "right",
        render: (r) => (
          <StatusPill
            tone={r.isMalicious ? "critical" : r.severity === "LOW" ? "warn" : "healthy"}
            label={r.isMalicious ? "Alert" : r.severity === "LOW" ? "Unsigned" : "Clean"}
          />
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Drop Zone */}
        <div className="lg:col-span-5">
          <GlassCard
            title="Local Cryptographic & PE Scanner"
            subtitle="SHA-256 hashing + native Windows PE32/PE32+ & Authenticode verification"
          >
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) inspectLocalFile(f);
              }}
              className="rounded-2xl border-2 border-dashed p-8 flex flex-col items-center justify-center text-center space-y-4 min-h-[290px] transition-all cs-glass-subtle"
              style={{
                borderColor: isDragOver ? "var(--cs-accent)" : "var(--cs-border-strong)",
                backgroundColor: isDragOver ? "var(--cs-accent-bg)" : undefined,
              }}
            >
              <div
                className="w-14 h-14 rounded-2xl flex items-center justify-center"
                style={{ backgroundColor: "var(--cs-accent-bg)", color: "var(--cs-accent)" }}
              >
                {isScanning ? <Search className="w-7 h-7 animate-pulse" /> : <Upload className="w-7 h-7" />}
              </div>
              <div>
                <h3 className="text-sm font-bold" style={{ color: "var(--cs-text-primary)" }}>
                  {isScanning ? "Inspecting File & PE Headers..." : "Select or Drop Local Binary"}
                </h3>
                <p className="text-xs mt-1 max-w-xs" style={{ color: "var(--cs-text-muted)" }}>
                  Processed 100% locally via Node.js crypto and native Windows Authenticode.
                </p>
              </div>

              <input type="file" ref={fileInputRef} onChange={handleFileSelect} className="hidden" />

              <GlassButton
                variant="primary"
                size="md"
                loading={isScanning}
                onClick={() => fileInputRef.current?.click()}
                icon={<FileSearch className="w-3.5 h-3.5" />}
              >
                Browse Local Files
              </GlassButton>
            </div>
          </GlassCard>
        </div>

        {/* Inspection Results */}
        <div className="lg:col-span-7">
          <GlassCard title="Analysis & PE Inspection" subtitle="Cryptographic digest, digital signature, ASLR/DEP flags & section entropy">
            {!scanResult ? (
              <div className="min-h-[290px] flex flex-col items-center justify-center text-center gap-2">
                <Lock className="w-7 h-7 opacity-40" style={{ color: "var(--cs-accent)" }} />
                <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Waiting for File Input
                </div>
                <p className="text-[11px] max-w-xs" style={{ color: "var(--cs-text-muted)" }}>
                  Internal CyberShield configs, databases, and `.env` paths are strictly protected against scanning.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-3.5 rounded-2xl cs-glass-subtle flex items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <FileCode className="w-5 h-5 mt-0.5 shrink-0" style={{ color: "var(--cs-accent)" }} />
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate" style={{ color: "var(--cs-text-primary)" }}>
                        {scanResult.name}
                      </div>
                      <div className="text-[11px] font-mono truncate" style={{ color: "var(--cs-text-muted)" }}>
                        {scanResult.path || "No local path"}
                      </div>
                    </div>
                  </div>
                  <StatusPill
                    tone={scanResult.error ? "critical" : "healthy"}
                    label={scanResult.error ? "Blocked / Failed" : "Verified"}
                  />
                </div>

                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider mb-1" style={{ color: "var(--cs-text-muted)" }}>
                    SHA-256 Digest
                  </div>
                  <div
                    className="p-3 rounded-xl font-mono text-[11px] break-all select-text cs-glass-subtle"
                    style={{ color: "var(--cs-accent)" }}
                  >
                    {scanResult.hash}
                  </div>
                </div>

                {scanResult.peInfo && (
                  <div className="p-4 rounded-2xl cs-glass-subtle space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                        <Cpu className="w-4 h-4" style={{ color: "var(--cs-accent)" }} />
                        <span>PE Binary &amp; Authenticode Inspection</span>
                      </div>
                      <StatusPill
                        tone={
                          !scanResult.peInfo.isPe
                            ? "neutral"
                            : scanResult.peInfo.classification === "CLEAN_SIGNED"
                            ? "healthy"
                            : scanResult.peInfo.classification === "SUSPICIOUS_PE"
                            ? "critical"
                            : "warn"
                        }
                        label={scanResult.peInfo.isPe ? scanResult.peInfo.classification || "PE" : "NON-PE"}
                      />
                    </div>

                    {!scanResult.peInfo.isPe ? (
                      <p className="text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                        {scanResult.peInfo.error || scanResult.peInfo.reason || "Not a Windows PE binary"}
                      </p>
                    ) : (
                      <div className="space-y-3 text-xs">
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="p-2.5 rounded-xl cs-glass">
                            <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                              Architecture
                            </span>
                            <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                              {scanResult.peInfo.format} · {scanResult.peInfo.machine}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-xl cs-glass">
                            <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                              Subsystem
                            </span>
                            <span className="font-mono font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                              {scanResult.peInfo.subsystem}
                            </span>
                          </div>
                        </div>

                        <div className="p-3 rounded-xl cs-glass flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[10px] uppercase block" style={{ color: "var(--cs-text-muted)" }}>
                              Authenticode Signature
                            </span>
                            <span className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                              {scanResult.peInfo.authenticode?.status || "Unknown"}
                            </span>
                            {scanResult.peInfo.authenticode?.subject && (
                              <span className="block text-[10px] font-mono truncate mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                                {scanResult.peInfo.authenticode.subject}
                              </span>
                            )}
                          </div>
                          {scanResult.peInfo.authenticode?.status === "Valid" ? (
                            <ShieldCheck className="w-5 h-5 shrink-0" style={{ color: "var(--cs-healthy)" }} />
                          ) : (
                            <ShieldAlert className="w-5 h-5 shrink-0" style={{ color: "var(--cs-warning)" }} />
                          )}
                        </div>

                        {scanResult.peInfo.securityFlags && (
                          <div className="flex flex-wrap gap-1.5">
                            <StatusPill
                              tone={scanResult.peInfo.securityFlags.aslr ? "healthy" : "critical"}
                              label={`ASLR: ${scanResult.peInfo.securityFlags.aslr ? "ON" : "OFF"}`}
                            />
                            <StatusPill
                              tone={scanResult.peInfo.securityFlags.depNx ? "healthy" : "critical"}
                              label={`DEP/NX: ${scanResult.peInfo.securityFlags.depNx ? "ON" : "OFF"}`}
                            />
                            <StatusPill
                              tone={scanResult.peInfo.securityFlags.cfg ? "healthy" : "neutral"}
                              label={`CFG: ${scanResult.peInfo.securityFlags.cfg ? "ON" : "OFF"}`}
                            />
                          </div>
                        )}

                        {scanResult.peInfo.indicators && scanResult.peInfo.indicators.length > 0 && (
                          <ul className="space-y-1 text-[11px]" style={{ color: "var(--cs-warning-text)" }}>
                            {scanResult.peInfo.indicators.map((ind, idx) => (
                              <li key={idx} className="flex items-start gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{ind}</span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {scanResult.peInfo.sections && scanResult.peInfo.sections.length > 0 && (
                          <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "var(--cs-border-subtle)" }}>
                            <table className="w-full text-left font-mono text-[11px] border-collapse">
                              <thead>
                                <tr className="border-b" style={{ borderColor: "var(--cs-border-subtle)", color: "var(--cs-text-muted)" }}>
                                  <th className="py-1.5 px-2.5">Section</th>
                                  <th className="py-1.5 px-2.5">RawSize</th>
                                  <th className="py-1.5 px-2.5">Entropy</th>
                                  <th className="py-1.5 px-2.5">Perms</th>
                                </tr>
                              </thead>
                              <tbody>
                                {scanResult.peInfo.sections.map((sec, idx) => {
                                  const anomalous = sec.isWritableExecutable || sec.entropy >= 7.2;
                                  return (
                                    <tr
                                      key={`${sec.name}-${idx}`}
                                      className="border-b last:border-b-0"
                                      style={{
                                        borderColor: "var(--cs-border-subtle)",
                                        color: anomalous ? "var(--cs-critical-text)" : "var(--cs-text-primary)",
                                      }}
                                    >
                                      <td className="py-1.5 px-2.5 font-semibold">{sec.name}</td>
                                      <td className="py-1.5 px-2.5">{sec.rawSize}</td>
                                      <td className="py-1.5 px-2.5">{sec.entropy.toFixed(2)}</td>
                                      <td className="py-1.5 px-2.5">
                                        {sec.readable ? "R" : "-"}
                                        {sec.writable ? "W" : "-"}
                                        {sec.executable ? "X" : "-"}
                                        {sec.isWritableExecutable ? " (W+X!)" : ""}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 text-xs font-semibold">
                  {scanResult.error ? (
                    <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-critical-text)" }}>
                      <AlertTriangle className="w-4 h-4" />
                      <span>Inspection blocked or failed</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5" style={{ color: "var(--cs-healthy-text)" }}>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Local scan persisted to SQLite history</span>
                    </span>
                  )}
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {/* Persisted SQLite Scan History */}
      <GlassCard title="Recent File Scans" subtitle="Persisted SHA-256 & PE inspections in local SQLite">
        <DataTable<any>
          rows={scans}
          columns={historyCols}
          getRowKey={(r, i) => r.id || `scan-${i}`}
          searchable
          searchPlaceholder="Filter scanned files or SHA-256..."
          height={240}
          emptyTitle="No local files scanned yet"
          emptyDescription="Select an executable, installer, or document above to compute its SHA-256 and PE posture."
        />
      </GlassCard>
    </div>
  );
};
