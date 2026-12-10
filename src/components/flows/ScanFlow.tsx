"use client";

import React, { useState, useRef } from "react";
import { motion } from "framer-motion";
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
  Cpu
} from "lucide-react";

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

export const ScanFlow: React.FC<ScanFlowProps> = ({ onSetCoreState }) => {
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<{
    name: string;
    hash: string;
    error?: string;
    path?: string;
    peInfo?: PeInspectionResult | null;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsScanning(true);
    setScanResult(null);

    try {
      // In electron environment, HTML5 File object has a non-standard `path` property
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
            reason: "Local file path unavailable for native PE inspection"
          }
        });
        setIsScanning(false);
        return;
      }

      const [res, peInfo] = await Promise.all([
        cy.hashFile(filePath),
        typeof cy.inspectPe === "function" ? cy.inspectPe(filePath).catch(() => null) : Promise.resolve(null)
      ]);

      if (res.error) {
        setScanResult({
          name: file.name,
          path: filePath,
          hash: "Error: " + res.error,
          error: res.error,
          peInfo
        });
      } else {
        setScanResult({ name: file.name, path: filePath, hash: res.hash, peInfo });

        const maxEntropy = peInfo?.sections?.reduce(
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

        // Persist scan result via preload addScan IPC matching main.js schema
        await cy.addScan({
          id: `scan-${Date.now()}`,
          name: file.name,
          size: String(file.size ?? 0),
          type: file.type || "Local File",
          sha256: res.hash,
          entropy: maxEntropy,
          isMalicious: Boolean(isSuspiciousPe),
          severity,
          positives: isSuspiciousPe ? (peInfo?.indicators?.length || 1) : 0,
          totalEngines: 1,
          verdict,
          quarantined: false,
          originalPath: filePath,
          timestamp: new Date().toISOString()
        });
      }
    } catch (err: any) {
      console.error(err);
      setScanResult({ name: file.name, hash: "IPC Error: " + String(err), error: String(err) });
    } finally {
      setIsScanning(false);
      // Reset input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  return (
    <div className="space-y-6 select-none">
      {/* Header */}
      <div className="bg-[#111317] border border-white/[0.08] rounded-3xl p-6 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-sky-950/80 border border-sky-800/60 shadow-inner">
            <FileSearch className="w-6 h-6 text-sky-400" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              Real-Time Deep File Scanner
            </h2>
            <p className="text-xs text-slate-400">
              Select any local file to generate a real SHA-256 hash using native cryptographic APIs.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Scanner Drop Zone */}
        <div className="bg-[#111317] border border-white/[0.08] rounded-3xl p-8 shadow-xl flex flex-col items-center justify-center min-h-[300px] text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-[#161921] border border-white/10 flex items-center justify-center">
            {isScanning ? (
              <Search className="w-8 h-8 text-sky-400 animate-pulse" />
            ) : (
              <Upload className="w-8 h-8 text-slate-400" />
            )}
          </div>
          <div>
            <h3 className="text-white font-bold mb-1">
              {isScanning ? "Hashing File..." : "Select a File to Scan"}
            </h3>
            <p className="text-slate-400 text-xs">
              Powered by Node.js native crypto module
            </p>
          </div>
          
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileSelect}
            className="hidden"
          />
          
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isScanning}
            className="px-6 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm transition-all shadow-lg shadow-sky-500/20 disabled:opacity-50 cursor-pointer"
          >
            {isScanning ? "Processing..." : "Browse Local Files"}
          </button>
        </div>

        {/* Scan Result */}
        <div className="bg-[#111317] border border-white/[0.08] rounded-3xl p-6 shadow-xl flex flex-col">
          <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider border-b border-white/[0.06] pb-3 mb-4">
            Analysis Results
          </h3>
          
          {scanResult ? (
            <div className="space-y-4 flex-1 flex flex-col">
              <div className="p-4 rounded-2xl bg-[#151820] border border-white/[0.06] flex items-start gap-3">
                <FileCode className="w-5 h-5 text-slate-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-white font-bold text-sm truncate">{scanResult.name}</h4>
                  <p className="text-xs text-slate-500 font-mono truncate">{scanResult.path || "Unknown path"}</p>
                </div>
              </div>
              
              <div className="space-y-2">
                <p className="text-xs text-slate-400 font-mono uppercase">SHA-256 Hash Signature</p>
                <div className="p-3 rounded-xl bg-black/40 border border-white/[0.04] text-sky-400 font-mono text-[11px] break-all select-text">
                  {scanResult.hash}
                </div>
              </div>

              {/* PE Binary & Authenticode Inspection */}
              {scanResult.peInfo && (
                <div className="p-4 rounded-2xl bg-[#151820] border border-white/[0.06] space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-bold text-white uppercase font-mono">
                      <Cpu className="w-4 h-4 text-sky-400" />
                      <span>PE Binary & Authenticode Inspection</span>
                    </div>
                    {scanResult.peInfo.isPe ? (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          scanResult.peInfo.classification === "CLEAN_SIGNED"
                            ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                            : scanResult.peInfo.classification === "SUSPICIOUS_PE"
                            ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                            : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        }`}
                      >
                        {scanResult.peInfo.classification}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-500/15 text-slate-400">
                        NON-PE
                      </span>
                    )}
                  </div>

                  {!scanResult.peInfo.isPe ? (
                    <p className="text-xs text-slate-400">
                      {scanResult.peInfo.error || scanResult.peInfo.reason || "Not a Windows PE binary"}
                    </p>
                  ) : (
                    <div className="space-y-3 text-xs">
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="p-2 rounded-lg bg-black/30">
                          <span className="text-slate-500 block">Architecture</span>
                          <span className="text-slate-200 font-mono">
                            {scanResult.peInfo.format} · {scanResult.peInfo.machine}
                          </span>
                        </div>
                        <div className="p-2 rounded-lg bg-black/30">
                          <span className="text-slate-500 block">Subsystem</span>
                          <span className="text-slate-200 font-mono">
                            {scanResult.peInfo.subsystem}
                          </span>
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-black/30 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[11px] text-slate-500 block">Authenticode Signature</span>
                          <span className="text-slate-200 font-medium">
                            {scanResult.peInfo.authenticode?.status || "Unknown"}
                          </span>
                          {scanResult.peInfo.authenticode?.subject && (
                            <span className="block text-[10px] text-slate-400 font-mono truncate mt-0.5">
                              {scanResult.peInfo.authenticode.subject}
                            </span>
                          )}
                        </div>
                        {scanResult.peInfo.authenticode?.status === "Valid" ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                      </div>

                      {scanResult.peInfo.securityFlags && (
                        <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                          <span className={`px-2 py-0.5 rounded ${scanResult.peInfo.securityFlags.aslr ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"}`}>
                            ASLR: {scanResult.peInfo.securityFlags.aslr ? "ON" : "OFF"}
                          </span>
                          <span className={`px-2 py-0.5 rounded ${scanResult.peInfo.securityFlags.depNx ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"}`}>
                            DEP/NX: {scanResult.peInfo.securityFlags.depNx ? "ON" : "OFF"}
                          </span>
                          <span className={`px-2 py-0.5 rounded ${scanResult.peInfo.securityFlags.cfg ? "bg-emerald-500/15 text-emerald-400" : "bg-slate-500/15 text-slate-400"}`}>
                            CFG: {scanResult.peInfo.securityFlags.cfg ? "ON" : "OFF"}
                          </span>
                        </div>
                      )}

                      {scanResult.peInfo.indicators && scanResult.peInfo.indicators.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] text-amber-400 font-semibold">Risk Indicators</span>
                          <ul className="space-y-1 text-[11px] text-slate-300">
                            {scanResult.peInfo.indicators.map((ind, idx) => (
                              <li key={idx}>• {ind}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {scanResult.peInfo.sections && scanResult.peInfo.sections.length > 0 && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left font-mono text-[10px] border-collapse">
                            <thead>
                              <tr className="border-b border-white/[0.06] text-slate-500">
                                <th className="py-1 pr-2">Section</th>
                                <th className="py-1 px-2">RawSize</th>
                                <th className="py-1 px-2">Entropy</th>
                                <th className="py-1 pl-2">Perms</th>
                              </tr>
                            </thead>
                            <tbody>
                              {scanResult.peInfo.sections.map((sec, idx) => {
                                const anomalous = sec.isWritableExecutable || sec.entropy >= 7.2;
                                return (
                                  <tr
                                    key={`${sec.name}-${idx}`}
                                    className={`border-b border-white/[0.03] ${anomalous ? "text-rose-400 font-semibold" : "text-slate-300"}`}
                                  >
                                    <td className="py-1 pr-2">{sec.name}</td>
                                    <td className="py-1 px-2">{sec.rawSize}</td>
                                    <td className="py-1 px-2">{sec.entropy.toFixed(2)}</td>
                                    <td className="py-1 pl-2">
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
              
              <div className="mt-auto pt-4 flex items-center justify-between border-t border-white/[0.04]">
                <div className="flex items-center gap-2 text-xs font-bold">
                  {scanResult.error ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-rose-400" />
                      <span className="text-rose-400">Scan Failed</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span className="text-emerald-400">Scan Complete</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-500 text-xs text-center flex-col gap-2">
              <Lock className="w-6 h-6 text-slate-600 mb-1" />
              <p>Waiting for file input...</p>
              <p className="text-[10px] text-slate-600">Files are processed locally. No data leaves your machine.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
export default ScanFlow;
