# Phase 1: Pre-Migration Audit

## 1. Repository Tree & Sizes
- `node_modules/`: ~713 MB
- `prisma/`: ~4.3 MB
- `agent/`: ~3.5 MB
- `src/`: ~889 KB
- `docs/`, `scripts/`, `.agents/`: < 1 MB combined.
(Note: `.next/`, `dist/`, and large executable artifacts have been fully purged.)

## 2. Package Dependencies
- **Frontend/UI:** Next.js (14.2.24), React, Tailwind, Framer Motion, Radix UI, Zustand, Recharts, Lucide React, react-hook-form, Zod, Sonner.
- **Backend/Legacy:** Prisma, electron-builder, tsx, ws.

## 3. Env / Config / Credential Files
- `c:\Users\bawan\cybershield\.env` (ACTIVE -> MIGRATE to local config or drop DB strings)
- `c:\Users\bawan\cybershield\agent\authToken.json` (DEPRECATED -> REMOVE post-migration)

## 4. API Key Dependencies
- **Google Gemini API:** Checked in UI flows (`TerminalFlow.tsx`, `SettingsFlow.tsx`, `BackendConfigFlow.tsx`) and Next.js backend (`src/app/api/ai/...`). (ACTIVE -> MIGRATE to optional local logic).
- **VirusTotal API:** Queried by `MalwareDiagnosticScanner`, `SettingsFlow`, `ForensicsModal`, and backend `/api/virustotal`. (ACTIVE -> MIGRATE to optional local logic).

## 5. Mock / Dummy / Simulation Paths
- `Math.random()` usage found driving graphs in `ProgressiveSpikeGraph.tsx`, rule IDs in `ZeroTrustRulesFlow.tsx`, and loading effects in `DigitResolver.tsx`. (TEST-ONLY -> MIGRATE to real OS telemetry data).

## 6. Next.js API Routes (Server-Only Backend)
The following routes exist in `src/app/api/` and contain server-bound logic:
- `agent/enroll/route.ts`
- `ai/chat/route.ts`
- `ai/forensics/route.ts`
- `ai-diagnose/route.ts`
- `commands/route.ts`
- `db/incidents/route.ts`, `db/reports/route.ts`, `db/scans/route.ts`, `db/timeline/route.ts`, `db/users/route.ts`
- `email/analyze/route.ts`
- `system/route.ts`, `system-diagnostics/route.ts`, `telemetry/route.ts`, `telemetry/security-events/route.ts`
- `terminal/route.ts`
- `virustotal/route.ts`
(ACTIVE -> REMOVE/MIGRATE. All must be replaced by Tauri IPC/Rust).

## 7. Arbitrary Command Execution
- No instances of `execSync`, `spawn()`, or raw shell execution remain directly inside the Next.js `src` code (verified via regex). All historical execution paths have been properly scrubbed from the UI level.

## Conclusion & Classification
The codebase is healthy but tightly coupled to the Next.js API backend and external web services. We will preserve the `src/app/api` and `agent/` folders as reference until the Rust Tauri core fully replaces their functionality.
