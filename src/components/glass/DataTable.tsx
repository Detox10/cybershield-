"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Search } from "lucide-react";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  align?: "left" | "right";
  widthClass?: string;
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: Array<DataTableColumn<T>>;
  getRowKey: (row: T, index: number) => string;
  searchable?: boolean;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  height?: number;
  rowHeight?: number;
}

export function DataTable<T>({
  rows,
  columns,
  getRowKey,
  searchable = false,
  searchPlaceholder = "Search rows...",
  searchFilter,
  onRowClick,
  selectedKey,
  loading = false,
  emptyTitle = "No records found",
  emptyDescription = "Waiting for live host or database telemetry.",
  height = 340,
  rowHeight = 44,
}: DataTableProps<T>) {
  const [query, setQuery] = useState("");
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [scrollTop, setScrollTop] = useState(0);

  const filtered = useMemo(() => {
    const clean = query.trim().toLowerCase();
    if (!clean) return rows;
    if (searchFilter) return rows.filter((r) => searchFilter(r, clean));
    return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(clean));
  }, [rows, query, searchFilter]);

  const sorted = useMemo(() => {
    if (!sortCol) return filtered;
    const col = columns.find((c) => c.key === sortCol);
    if (!col || !col.sortValue) return filtered;
    const getter = col.sortValue;
    return [...filtered].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      if (typeof av === "number" && typeof bv === "number") {
        return sortDir === "asc" ? av - bv : bv - av;
      }
      return sortDir === "asc"
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
  }, [filtered, sortCol, sortDir, columns]);

  const toggleSort = (key: string) => {
    if (sortCol === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(key);
      setSortDir("desc");
    }
  };

  // Virtualize cleanly when > 100 rows
  const shouldVirtualize = sorted.length > 100;
  const totalHeight = sorted.length * rowHeight;
  const startIdx = shouldVirtualize ? Math.max(0, Math.floor(scrollTop / rowHeight) - 5) : 0;
  const visibleCount = shouldVirtualize ? Math.ceil(height / rowHeight) + 10 : sorted.length;
  const endIdx = shouldVirtualize ? Math.min(sorted.length, startIdx + visibleCount) : sorted.length;
  const visibleRows = sorted.slice(startIdx, endIdx);
  const topSpacer = shouldVirtualize ? startIdx * rowHeight : 0;
  const bottomSpacer = shouldVirtualize ? Math.max(0, totalHeight - endIdx * rowHeight) : 0;

  return (
    <div className="space-y-3">
      {searchable && (
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--cs-text-muted)" }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setScrollTop(0);
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-full h-9 pl-9 pr-3 rounded-full text-xs cs-glass-subtle"
            style={{ color: "var(--cs-text-primary)" }}
          />
        </div>
      )}

      {loading ? (
        <div className="space-y-2 animate-pulse" style={{ height }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-10 rounded-xl bg-slate-400/15" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <div
          className="rounded-2xl border flex flex-col items-center justify-center text-center p-6"
          style={{
            height: Math.min(height, 220),
            borderColor: "var(--cs-border-subtle)",
            backgroundColor: "var(--cs-glass-subtle)",
          }}
        >
          <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
            {emptyTitle}
          </div>
          <p className="text-[11px] mt-1 max-w-xs" style={{ color: "var(--cs-text-muted)" }}>
            {emptyDescription}
          </p>
        </div>
      ) : (
        <div
          className="overflow-auto rounded-2xl border"
          style={{ maxHeight: height, borderColor: "var(--cs-border-subtle)" }}
          onScroll={shouldVirtualize ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead
              className="sticky top-0 z-10 backdrop-blur-md"
              style={{
                backgroundColor: "var(--cs-glass-elevated)",
                borderBottom: "1px solid var(--cs-border-subtle)",
              }}
            >
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`py-2.5 px-3 text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap ${
                      col.align === "right" ? "text-right" : "text-left"
                    } ${col.widthClass || ""}`}
                    style={{ color: "var(--cs-text-muted)" }}
                  >
                    {col.sortable && col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:opacity-80 cursor-pointer"
                      >
                        <span>{col.header}</span>
                        {sortCol === col.key &&
                          (sortDir === "asc" ? (
                            <ArrowUp className="w-3 h-3" />
                          ) : (
                            <ArrowDown className="w-3 h-3" />
                          ))}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {topSpacer > 0 && (
                <tr aria-hidden="true">
                  <td colSpan={columns.length} style={{ height: topSpacer, padding: 0 }} />
                </tr>
              )}
              {visibleRows.map((row, i) => {
                const realIndex = startIdx + i;
                const key = getRowKey(row, realIndex);
                const isSelected = selectedKey === key;
                return (
                  <tr
                    key={key}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    style={{
                      height: rowHeight,
                      borderBottom: "1px solid var(--cs-border-subtle)",
                      backgroundColor: isSelected ? "var(--cs-accent-bg)" : undefined,
                    }}
                    className={`transition-colors ${
                      onRowClick ? "cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.04]" : ""
                    }`}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`py-2 px-3 ${col.align === "right" ? "text-right" : "text-left"}`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {bottomSpacer > 0 && (
                <tr aria-hidden="true">
                  <td colSpan={columns.length} style={{ height: bottomSpacer, padding: 0 }} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
