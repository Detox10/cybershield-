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
  Search
} from "lucide-react";

interface ScanFlowProps {
  onSetCoreState?: (state: any) => void;
}

export const ScanFlow: React.FC<ScanFlowProps> = ({ onSetCoreState }) => {
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<{ name: string, hash: string, error?: string, path?: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsScanning(true);
    setScanResult(null);

    try {
      // In electron environment, HTML5 File object has a non-standard `path` property
      const filePath = (file as any).path;
      
      if (!filePath) {
        setScanResult({ name: file.name, hash: "Error: Could not get file path" });
        setIsScanning(false);
        return;
      }

      const res = await (window as any).cybershield.hashFile(filePath);
      
      if (res.error) {
        setScanResult({ name: file.name, path: filePath, hash: "Error: " + res.error, error: res.error });
      } else {
        setScanResult({ name: file.name, path: filePath, hash: res.hash });
        // Persist scan result via preload addScan IPC matching main.js schema
        await (window as any).cybershield.addScan({
          id: `scan-${Date.now()}`,
          name: file.name,
          size: String(file.size ?? 0),
          type: file.type || "Local File",
          sha256: res.hash,
          entropy: 0,
          isMalicious: false,
          severity: "CLEAN",
          positives: 0,
          totalEngines: 1,
          verdict: "SHA-256 Computed Locally",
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
