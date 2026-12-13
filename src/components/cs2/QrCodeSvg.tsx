"use client";

import React, { useMemo } from "react";
import { encodeQrSvgPath } from "@/lib/qrCodeSvg";

export interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
}

export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({ value, size = 148, label = "Remote support QR invite" }) => {
  const qr = useMemo(() => {
    if (!value || !value.trim()) return null;
    try {
      return encodeQrSvgPath(value, 4);
    } catch (_) {
      return null;
    }
  }, [value]);

  if (!qr) {
    return (
      <div
        className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 text-[11px] text-center"
        style={{ width: size, minHeight: size, color: "var(--cs-text-secondary)" }}
      >
        Invite too long for QR rendering — copy the link instead.
      </div>
    );
  }

  return (
    <div
      className="p-2.5 rounded-2xl bg-white border border-slate-200 inline-flex flex-col items-center gap-1.5 shadow-sm"
      title={label}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={label}
      >
        <rect x="0" y="0" width={qr.viewBoxSize} height={qr.viewBoxSize} fill="#FFFFFF" />
        <path d={qr.pathD} fill="#0F172A" />
      </svg>
      <span className="text-[10px] font-mono text-slate-600">
        Scan QR ({qr.size}x{qr.size})
      </span>
    </div>
  );
};
