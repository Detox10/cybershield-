# CyberShield Performance Optimization Report

Measured on Windows desktop host using [`scripts/measure_performance.js`](../scripts/measure_performance.js) against isolated `--user-data-dir` Electron launches and production Next.js static export (`out/`). Zero estimated numbers.

## 1. Before vs. After Benchmark Summary

| Metric | BEFORE (Visible, `2026-12-12T12:30:59Z`) | AFTER (Visible, `2026-12-12T12:44:11Z`) | AFTER (Minimized/Hidden, `2026-12-12T12:44:28Z`) | Delta Notes |
| --- | --- | --- | --- | --- |
| **Next.js `/` Initial Page Chunk (`app/page-*.js`)** | `430.6 kB` | `111.0 kB` | `111.0 kB` | **`-74.2%`** via `next/dynamic` route-level splitting |
| **Initial `index.html` Referenced JS Chunks Total** | `1398.2 kB` | `1069.6 kB` | `1069.6 kB` | **`-23.5%`** loaded on startup |
| **Full `out/` JS Footprint (all lazy chunks)** | `1646.1 kB` (`28` files) | `1710.9 kB` (`40` files) | `1710.9 kB` (`40` files) | `+3.9%` total due to new Prompt-6 Admin Tools / Alerting views; split across `40` async chunks |
| **Electron Bridge Ready Time (`startupMs`)** | `1677 ms` | `1694 ms` | `823 ms` | Visible unchanged (`~1.68s`); `--start-minimized` ready in `823 ms` |
| **Idle Electron Process Tree RSS (4 procs)** | `383.7 MB` | `532.9 MB` | `347.3 MB` | Visible increased due to eager SQLite v4 + Diagnostics/Startup scan on launch; Minimized drops to `347.3 MB` (`-9.5%` vs BEFORE) |
| **Idle CPU Utilization (3s delta normalized to cores)** | `8.17%` | `9.06%` | `0.63%` | Background polling pause cuts minimized/hidden CPU by **`-92.3%`** (`8.17% -> 0.63%`) |

## 2. Optimizations Implemented

1. **PowerShell Concurrency Semaphore & TTL Caching (`backend/psQueue.js`, `backend/telemetry.js`, `backend/diagnostics.js`)**:
   - Bounded concurrent PowerShell invocations to `maxConcurrent = 2` (`OsCommandQueue`).
   - Added single-flight deduplication and short TTL caches (`12s–30s`) across Defender, Firewall, Secure Boot, hardware disks, startup keys, services, `winget`, and Event Logs so overlapping UI refreshes reuse results instead of spawning parallel PowerShell storms.
2. **Window Visibility Polling Pause (`main.js`, `backend/telemetry.js`, `preload.js`, `src/components/cs2/AppShell.tsx`)**:
   - Main process listens to `minimize`, `hide`, `restore`, `show` (plus `--start-minimized`) and calls `setPollingPaused(...)` on `backend/telemetry.js` and pauses the 60s alert correlation loop while hidden.
   - Emits `'window:visibility-changed'` over IPC and checks `document.visibilityState === 'hidden'` in `AppShell.tsx` so renderer 5s telemetry/alert intervals immediately stop burning CPU when minimized/hidden.
3. **Frontend Code-Splitting, Table Virtualization & Chart Memoization**:
   - Converted 11 non-Overview views in `src/components/cs2/AppShell.tsx` to `next/dynamic(..., { ssr: false })` with glass skeleton fallbacks, shrinking `/` initial page JS from `430.6 kB` to `111.0 kB`.
   - Lowered `DataTable.tsx` DOM row virtualization threshold from `> 100` rows to `> 50` rows.
   - Wrapped `TelemetryAreaChart.tsx` in `React.memo(...)` to avoid redundant SVG re-renders when props are unchanged.
