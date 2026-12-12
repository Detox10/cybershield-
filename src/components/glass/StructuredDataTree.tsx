"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export interface StructuredDataTreeProps {
  data: unknown;
  depth?: number;
  maxDepthExpanded?: number;
}

function formatKeyLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const PrimitiveValue: React.FC<{ value: unknown }> = ({ value }) => {
  if (value === null || value === undefined) {
    return (
      <span className="text-[11px] italic" style={{ color: "var(--cs-text-muted)" }}>
        None
      </span>
    );
  }
  if (typeof value === "boolean") {
    return (
      <span
        className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
        style={{
          backgroundColor: value ? "var(--cs-healthy-bg)" : "var(--cs-bg-chip)",
          color: value ? "var(--cs-healthy-text)" : "var(--cs-text-muted)",
        }}
      >
        {value ? "Enabled / Yes" : "Disabled / No"}
      </span>
    );
  }
  if (typeof value === "number") {
    return (
      <span className="font-mono text-xs font-semibold tabular-nums" style={{ color: "var(--cs-accent)" }}>
        {value}
      </span>
    );
  }
  return (
    <span className="text-xs break-all" style={{ color: "var(--cs-text-primary)" }}>
      {String(value)}
    </span>
  );
};

export const StructuredDataTree: React.FC<StructuredDataTreeProps> = ({
  data,
  depth = 0,
  maxDepthExpanded = 2,
}) => {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  if (data === null || data === undefined || typeof data !== "object") {
    return (
      <div className="p-3 rounded-2xl cs-glass-subtle">
        <PrimitiveValue value={data} />
      </div>
    );
  }

  const entries: Array<[string, unknown]> = Array.isArray(data)
    ? data.map((v, i) => [`Item ${i + 1}`, v])
    : Object.entries(data as Record<string, unknown>);

  if (entries.length === 0) {
    return (
      <div className="p-3 rounded-2xl cs-glass-subtle text-xs" style={{ color: "var(--cs-text-muted)" }}>
        No recorded fields.
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl divide-y ${depth === 0 ? "cs-glass-subtle" : "mt-1.5 border"}`}
      style={{
        borderColor: "var(--cs-border-subtle)",
        backgroundColor: depth > 0 ? "var(--cs-glass-elevated)" : undefined,
      }}
    >
      {entries.map(([key, val]) => {
        const isComplex = val !== null && typeof val === "object";
        const defaultOpen = depth < maxDepthExpanded;
        const isOpen = expandedKeys[key] !== undefined ? expandedKeys[key] : defaultOpen;

        if (!isComplex) {
          return (
            <div
              key={key}
              className="px-3 py-2 flex items-start justify-between gap-3"
              style={{ borderColor: "var(--cs-border-subtle)" }}
            >
              <span
                className="text-[11px] font-semibold shrink-0"
                style={{ color: "var(--cs-text-secondary)" }}
              >
                {formatKeyLabel(key)}
              </span>
              <div className="text-right min-w-0">
                <PrimitiveValue value={val} />
              </div>
            </div>
          );
        }

        const childCount = Array.isArray(val) ? val.length : Object.keys(val as object).length;
        return (
          <div key={key} className="px-3 py-2" style={{ borderColor: "var(--cs-border-subtle)" }}>
            <button
              type="button"
              onClick={() => setExpandedKeys((p) => ({ ...p, [key]: !isOpen }))}
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold"
                style={{ color: "var(--cs-text-primary)" }}
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 opacity-70" />
                )}
                <span>{formatKeyLabel(key)}</span>
              </span>
              <span
                className="text-[10px] font-mono px-2 py-0.5 rounded-full"
                style={{ backgroundColor: "var(--cs-bg-chip)", color: "var(--cs-text-muted)" }}
              >
                {childCount} {childCount === 1 ? "entry" : "entries"}
              </span>
            </button>
            {isOpen && (
              <StructuredDataTree data={val} depth={depth + 1} maxDepthExpanded={maxDepthExpanded} />
            )}
          </div>
        );
      })}
    </div>
  );
};
