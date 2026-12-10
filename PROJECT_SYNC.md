# CyberShield 2.0 — Project Synchronization & Single Source of Truth

> **Authoritative Baseline Reference**: Created after read-only audit `CS-000` and baseline preservation `CS-001`. All older architecture/status reports (`CYBERSHIELD_FINAL_REPORT.md`, `FINAL_CYBERSHIELD_STATUS.md`, `docs/BUILD_AND_INSTALL.md`, `docs/FINAL_RELEASE_REPORT.md`, `.planning/STATE.md`) are historical snapshots and are superseded by this document.

---

## 1. Branch & Baseline State

- **Active Development Branch**: `feat/cybershield-2.0`
- **Baseline Preservation Commit**: `711730d` (`chore(baseline): preserve verified Electron v0.1.0 working tree before CS 2.0 stabilization`)
- **Protected Reference Branch**: `main` untouched at `1d31649` (`docs: Add full audit report following cleanup`)
- **Runtime Architecture**: Electron `^44.4.5` desktop shell serving Next.js `14.2.24` static export (`out/` via `app://-/`) with `IpcProvider.tsx` bridging `/api/*` fetches over `preload.js` (`window.cybershield`) to local Node.js `backend/` modules and SQLite (`%APPDATA%\cybershield\cybershield.db` via Prisma `^5.14.0`).
- **Packaging State**: `dist/CyberShield Setup 0.1.0.exe` (~170.1 MB, `NotSigned`) and `dist/cybershield-extension.zip` exist locally (ignored by Git).

---

## 2. Verified Implemented Capabilities

- **Hardware & OS Telemetry (`backend/telemetry.js`)**:
  - Differential CPU load (`os.cpus()`), physical RAM (`os.totalmem()`/`os.freemem()`), disk usage (`fs.statfsSync('C:\\')`), network RX/TX rate (`netstat -e`), one-time startup GPU query (`Get-CimInstance Win32_VideoController`), active processes (`tasklist /FO CSV /NH`), and established TCP sockets (`netstat -ano | findstr ESTABLISHED`) with TTL caching and `singleFlight()` deduplication.
- **Resource Governor (`backend/resourceGovernor.js`)**:
  - `NORMAL`, `BALANCED`, and `LOW_RESOURCE` modes, hysteresis-based CPU/RAM throttling (`cpuThreshold: 70%`, `processCpuBudget: 15%`, `memThreshold: 95%`), Electron `app.getAppMetrics()` process-tree tracking, and scan concurrency limiting (`acquireScanPermit()`).
- **Windows Security Diagnostics (`backend/diagnostics.js`)**:
  - Queries Windows Defender (`Get-MpComputerStatus`), Firewall (`Get-NetFirewallProfile`), and UEFI Secure Boot (`Confirm-SecureBootUEFI`) with weighted posture score and structured `SEC-001`–`SEC-003` findings.
- **Cryptographic File Hashing (`main.js` `scanner:hashFile`)**:
  - Streams local files via `crypto.createHash('sha256')` gated by `resourceGovernor.acquireScanPermit()`.
- **Email Threat Detection & OAuth Mailbox Sync (`backend/emailThreatEngine.js`, `backend/emailStorage.js`, `backend/mailboxManager.js`)**:
  - RFC 5322 `.eml` parsing (`mailparser`), SPF/DKIM/DMARC header inspection, Punycode (`xn--`), Cyrillic/Greek homoglyph and Levenshtein brand lookalike detection, attachment SHA-256 + magic-byte mismatch detection, SQLite persistence with automatic `Incident`/`CyberEvent` creation, and Gmail API / Microsoft Graph OAuth refresh-token sync using Electron `safeStorage` (or AES-256-CBC fallback).
- **Browser Extension Standalone Heuristics (`extension/heuristics.js`, `extension/content.js`)**:
  - Manifest V3 DOM extraction for Gmail & Outlook with offline phishing, spoofing, misleading-link, and double-extension attachment heuristics (`tests/extension_heuristics.test.js`: 6/6 passing).

---

## 3. Verified Broken Contracts & Critical Bugs

1. **Prisma Schema Mismatch in `main.js` (`db:addTimelineEvent` & `db:addIncident`)**:
   - `main.js` calls `prisma.cyberEvent.create` with `level`, `provider`, `processId`, `structuredData`, and numeric `eventId`, which do not match `CyberEvent` in `prisma/schema.prisma` (`eventId: String`, `type`, `severity`, `source`, `evidence`).
   - `main.js` calls `prisma.incident.create` with `description` and `agentId`, which do not exist on `Incident` in `prisma/schema.prisma`.
   - Impact: `telemetryStore.ts` `triggerUnusualActivity()` and timeline/incident IPC writes fail.
2. **Extension Bridge Email Analysis Payload Crash (`backend/extensionBridge.js` ↔ `backend/emailThreatEngine.js` ↔ `extension/content.js`)**:
   - `extension/content.js` sends JSON `{ subject, fromName, fromAddress, body, links, attachments, provider }` to `POST /api/extension/analyze-email`.
   - `extensionBridge.js` passes that object straight to `EmailThreatEngine.analyzeEmail(payload)`, which invokes `parsed.headers.forEach(...)` and throws `TypeError` because `headers` is `undefined`. Additionally, `EmailStorage.saveAnalysis()` returns `{ riskLevel, threatIndicators }` while `content.js` expects `{ verdict, evidence, disclaimer }`.
3. **`ScanFlow.tsx` Preload Method & Payload Mismatch**:
   - `src/components/flows/ScanFlow.tsx` calls `window.cybershield.dbAddScan({ fileName, filePath, hash, isMalicious })`, whereas `preload.js` exposes `addScan` and `main.js` expects `name` and `sha256`.
4. **Dead / Unmapped Frontend API Fetches**:
   - `AIAssistantFlow.tsx` fetches `/api/ai-diagnose` (deleted from `src/app/api/`, unmapped in `IpcProvider.tsx`).
   - `TerminalFlow.tsx` fetches `/api/terminal` (unmapped in `IpcProvider.tsx`; `src/app/api/terminal/route.ts` is inactive under `output: "export"`).
   - `DeviceDiagnosticsFlow.tsx` (`handleKillProcess`) fetches `/api/commands` (deleted from `src/app/api/`, unmapped in `IpcProvider.tsx`).
5. **Dead `@tauri-apps/api/core` Calls in Electron UI**:
   - `TerminalFlow.tsx`, `AuditLogsFlow.tsx`, `ProgressiveSpikeGraph.tsx`, and `DownloadShareModal.tsx` still import `invoke` from `@tauri-apps/api/core`. `TerminalFlow.tsx` also expects Rust field names (`cpu_utilization`, `ram_used`, `ram_total`) from `window.cybershield.diagnoseSystem()`, whereas `backend/diagnostics.js` returns `{ score, defender, firewall, secureBoot, findings }`.

---

## 4. Verified Security Blockers

1. **DOM XSS in Webmail Extension (`extension/content.js`, `extension/popup.js`)**:
   - Unescaped `evidence` strings and `disclaimer` values derived from untrusted email fields are interpolated directly into `innerHTML`.
2. **Permissive CORS Fallback & Hardcoded Auth Bypass in Extension Bridge (`backend/extensionBridge.js`, `extension/background.js`)**:
   - `backend/extensionBridge.js` returns `Access-Control-Allow-Origin: *` for disallowed origins and accepts hardcoded `[REDACTED]` dev/fallback tokens, allowing arbitrary web pages to invoke the loopback bridge on `127.0.0.1:18492`.
3. **Electron Protocol & Arbitrary File Path Exposure (`main.js`)**:
   - Custom `app://` scheme sets `bypassCSP: true`. IPC handlers `scanner:hashFile` and `email:analyzeEml` read/hash arbitrary `filePath` arguments without directory allowlisting or user dialog verification.
4. **Hardcoded / Local Secrets & Weak Key Derivation**:
   - Legacy/local secrets exist in `.env` (`[REDACTED]`), `docker-compose.yml` (`[REDACTED]`), `agent/enroll.js` & `agent/index.js` & `src/legacy-api-reference/agent/enroll/route.ts` (`[REDACTED]`), and `agent/authToken.json` (`[REDACTED]` — now untracked from Git).
   - `backend/mailboxManager.js` AES-256-CBC fallback key is derived deterministically from `COMPUTERNAME` when `safeStorage` is unavailable.
5. **Frontend-Only RBAC & Auto-Root Session (`src/app/page.tsx`, `src/app/admin/page.tsx`, `LoginPage.tsx`)**:
   - Application defaults to `SENTINEL_ROOT_ADMIN` in `localStorage`; `/admin` allows switching roles (`ROOT_ADMIN`, `ANALYST`, `SOC_OPS`, `DEV_MGR`, `VIEWER`) client-side without backend enforcement.
6. **Unsigned Windows Installer**:
   - `dist/CyberShield Setup 0.1.0.exe` has Authenticode status `NotSigned`.

---

## 5. Verified Performance Issues

- **Repeated PowerShell Spawning in `TerminalFlow.tsx`**: Calls `window.cybershield.diagnoseSystem()` on a `3000ms` interval, spawning 3 sequential PowerShell processes (`Get-MpComputerStatus`, `Get-NetFirewallProfile`, `Confirm-SecureBootUEFI`) every 3 seconds while the Terminal view is open.
- **Unbounded SQLite & State Growth**: `EmailStorage.saveAnalysis()`, `db:addScan`, `db:addTimelineEvent`, and `db:addIncident` append indefinitely to `%APPDATA%\cybershield\cybershield.db` with no retention/pruning policy; `synced_message_ids.json` also grows without bounds.
- **Background Polling Overhead**: `LuxuryDarkDashboard.tsx` (5s/10s), `SettingsFlow.tsx` (2.5s), and `TerminalFlow.tsx` (2.5s/3s) run independent polling timers.

---

## 6. Simulated / Demo Features (Do Not Misrepresent)

- **`ControlPanelModal.tsx` & `telemetryStore.ts` (`triggerUnusualActivity`)**: Injects synthetic DDoS, Zero-Day, and Ransomware events/incidents.
- **`SandboxDetonationModal.tsx`**: Timer-driven fake microVM terminal/heuristic log playback (`Sentinel MicroVM v4.2.1`); no sandbox VM exists.
- **`MalwareDiagnosticScanner.tsx`**: Real client SHA-256 and Shannon entropy, but `/api/virustotal` maps to `vt:analyze` which always returns disabled in standalone mode (so verdicts default to `CLEAN`).
- **`ThreatAnalysisFlow.tsx` & `ZeroTrustRulesFlow.tsx`**: Seeded with static `INITIAL_INCIDENTS` / `INITIAL_RULES` arrays; firewall rules only update React state and do not modify Windows Firewall.
- **`AIAssistantFlow.tsx` & `ForensicsModal.tsx`**: Static fallback analysis text and 3 hardcoded demo hashes.
- **`AuditLogsFlow.tsx`**: Falls back to 5 hardcoded `INITIAL_LOGS` entries when Tauri `invoke` fails.
- **`src/app/api/telemetry/route.ts` & `system-diagnostics/route.ts`**: Legacy route files containing `Math.random()` placeholders (inactive under Electron `output: "export"`).

---

## 7. Active Task Queue

| Task ID | Name | Status | Scope Summary |
| :--- | :--- | :--- | :--- |
| `CS-000` | Read-Only Repository Baseline Audit | **PASS (Audit Complete)** | Verified 15 baseline areas, 5 broken contracts, 6 security blockers, and performance risks. |
| `CS-001` | Git Baseline Preservation, `.gitignore` Hygiene & `PROJECT_SYNC.md` | **COMPLETED** | Ignored secrets/build/temp files, untracked `agent/authToken.json`, created `feat/cybershield-2.0` (`711730d`), initialized `PROJECT_SYNC.md`. |
| `CS-002` | Critical Runtime & Security Fixes | **UPCOMING** | Fix `main.js` Prisma fields, fix Extension Bridge ↔ `EmailThreatEngine` contract, fix `ScanFlow.tsx` `addScan`, patch extension DOM XSS & bridge CORS/token bypass, remove `TerminalFlow.tsx` 3s diagnostics polling, restrict `bypassCSP` & arbitrary file reads. |
| `CS-003` | Dead Code & Legacy Cleanup | **UPCOMING** | Remove Tauri `@tauri-apps/api` imports & `src-tauri/` (or isolate), prune unused `package.json` dependencies, remove duplicate sidebars/charts, clean `src/app/api/` & root test clutter. |
| `Phase 1` | UX Redesign & Honest State Labeling | **PLANNED** | Unify navigation shell, clearly separate simulated/demo tools from live local telemetry, eliminate dead buttons/fetches. |
| `Phase 2` | System Intelligence Map & Real Local Actions | **PLANNED** | Unified local correlation (Email ↔ Endpoint SHA-256/IP), real local quarantine/process controls with elevation prompts, DB retention pruning, signed installer pipeline. |
