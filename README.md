# CyberShield 2.0 — Endpoint Security & Trusted Co-Working Suite

CyberShield is an offline-first Windows desktop security workstation built with **Electron 44**, **Next.js 14 (static export)**, **React 18**, **TypeScript**, **Tailwind CSS**, **Prisma + SQLite**, and native Node.js security collectors.

---

## Key Capabilities

1. **Overview & Security Posture Scoring (`HealthHeroBar`, `OverviewDashboard`)**
   - Live Windows Defender, Windows Firewall, and UEFI Secure Boot posture evaluation (`SEC-001`–`SEC-003`), clickable Security Score Breakdown modal with safe remediation shortcuts (`OPEN_WINDOWS_SECURITY`, `FLUSH_DNS_CACHE`, `CLEAR_TEMP_CACHE`), rolling 60-sample CPU/RAM/Network buffer, and SQLite live activity feed.

2. **Interactive Threat Graph & Live System Map (`ThreatGraphView`, `SystemIntelligenceMap`)**
   - Draggable node topology connecting active processes (`tasklist`), real `netstat` TCP/UDP endpoints, and SQLite analyzed emails with collapsible group boxes (`Host Processes`, `Remote Endpoints`, `Email Sensors`), zoomable MiniMap, timeline scrubber, stacked severity chart, and selectable/expandable service overview table.
   - Real-time 8-node IPC subsystem health collector measuring SQLite, Resource Governor, Extension Bridge, and telemetry latency.

3. **Device Diagnostics & Safe Remediation (`DeviceDiagnosticsFlow`)**
   - Hardware inventory, physical disk SMART status (`Get-PhysicalDisk`), startup items (`Win32_StartupCommand`), installed software sample, Windows services, netstat sockets, and virtualized process inspector.
   - Structured evidence viewer (`StructuredDataTree` — zero raw JSON dumps), downloadable JSON exports, and printable PDF reports.

4. **File Scanner, Native PE/Authenticode Analyzer & Quarantine Vault (`ScanFlow`)**
   - Local SHA-256 streaming, PE32/PE32+ header & section entropy (`W+X` anomaly detection), Windows `Get-AuthenticodeSignature` check via `$env:CS_TARGET_PE`, YARA-style signature matching, suspicious string extraction, recursive folder scanning, optional VirusTotal hash lookup, and a reversible XOR-neutralized **Quarantine Vault**.

5. **Email Security & Browser Extension (`EmailSecurityFlow`, `extension/`)**
   - Local `.eml` parser (`mailparser`), SPF/DKIM/DMARC verification, Punycode/homoglyph brand lookalike detection, attachment SHA-256 inspection, and OAuth Gmail/Outlook sync via `safeStorage`.

6. **Incident Response Kanban & Triage (`IncidentsView`)**
   - Switchable **Kanban Board** (`New` -> `Investigating` -> `Contained` -> `Resolved`) and **DataTable**, timestamped analyst notes, CSV / JSON / Print PDF export.

7. **Security Toolkit (`SecurityToolsView`)**
   - Live Wi-Fi WLAN cipher & DNS resolver audit, zero-knowledge HIBP **k-anonymity** password breach check (first 5 SHA-1 prefix chars only), offline-capable **AI Alert Explainer** (optional OS Keychain Gemini/OpenAI key), and Weekly Executive Report.

8. **Multi-Device Fleet & Co-Working System (`DevicesView`, `RemoteSupportView`, `ComputePoolView`)**
   - Opt-in LAN Fleet Receiver (`:18495`) with single-use CSPRNG codes + QR enrollment matrix and cross-platform zero-dependency Companion Agent (`agent/cybershield-agent.js`).
   - Consent-first **Attended Remote Support** with 9-digit PIN & `SUP-*` codes, granular recipient scopes, view-only WebRTC capture (`audio: false`), live DataChannel chat/file transfer, privacy masking, and instant kill switch.
   - Opt-in **Bounded Compute Pool** (`OFF` by default) running allowlisted `worker_threads` workloads (`SHA256_BATCH_VERIFY`, `ENTROPY_INDICATOR_SCAN`), hash-cracking abuse blocker, and deterministic Credits Ledger.

---

## Development & Verification Commands

```powershell
# Typecheck
npx tsc --noEmit

# Build static Next.js export
npx next build

# Run full unit & E2E suites (non-destructive, uses temporary isolated storage)
node tests/peAnalyzer_security.test.js
node tests/computePoolManager.test.js
node tests/remoteSupportManager.test.js
node tests/fleet_diagnostics.test.js
node tests/fleet_e2e.test.js
node tests/fleetManager.test.js
node tests/systemHealth.test.js
node tests/extension_heuristics.test.js
node tests/extension_bridge_security.test.js
node tests/extendedSecurityAndTools.test.js

# Live Electron CSP & boot smoke check
node tests/electron_runtime_smoke.js

# Package Windows installer, extension zip & verify SHA-256 checksums / signing
npm run dist
node scripts/package_extension.js
npm run dist:checksums
```

> **Windows SmartScreen & Code Signing Notice:** Uncertified local builds (`npm run dist`) are **unsigned** and will trigger a Windows SmartScreen *"Unknown publisher"* warning; automatic updates remain disabled unless running a validly signed binary. See [docs/SIGNING.md](docs/SIGNING.md) for EV/OV certificate, Azure Trusted Signing, and SignPath configuration (`npm run dist:release`).
>
> Architectural details and STRIDE Threat Model for Remote Support and Bounded Compute are documented in [docs/CO_WORKING_ARCHITECTURE.md](docs/CO_WORKING_ARCHITECTURE.md).
