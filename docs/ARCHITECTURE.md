# CyberShield 1.0.0 — System Architecture

CyberShield is an offline-first Windows endpoint security, telemetry, diagnostics, attended remote support, and bounded compute workstation. All core operations execute locally with zero mandatory cloud dependencies.

---

## 1. High-Level Stack & Runtime Boundaries

| Layer | Technology | Responsibility |
| --- | --- | --- |
| **Desktop Host** | Electron `^44.4.5` (`main.js`) | Privileged IPC controller, custom `app://-/` protocol handler, hash-locked CSP injection, OS collectors, SQLite orchestration, TLS LAN server (`:18495`), WebExtension loopback bridge (`127.0.0.1:18492`) |
| **IPC Isolation Bridge** | `preload.js` + `src/components/IpcProvider.tsx` | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, Zod schema validation (`backend/ipcValidation.js`), sender URL guard (`app://-/`) |
| **Frontend Workspace** | Next.js `14.2.24` (static export `out/`) + React 18 + TypeScript + Tailwind CSS + Framer Motion + Zustand | Glassmorphism Light/Dark UI (`#2F5BFF` royal-blue accent), `next/dynamic` code splitting, `DataTable` virtualization (`>50` rows), visibility-aware polling |
| **Persistence Engine** | SQLite via Prisma `^5.14.0` (`%APPDATA%\cybershield\cybershield.db`) + `backend/persistenceStore.js` (`v4`) | Operational tables (`compute_jobs`, `credit_ledger`, `remote_support_sessions`, `remote_support_audit`, `incidents`, `policy_audit`, `scheduled_scans`, `retention_history`, `allowlist_entries`, `blocked_senders`, `remediation_actions`, `correlated_alerts`, `settings`), SHA-256 append-only audit chains |
| **Browser Defense** | Manifest V3 WebExtension (`extension/`) | Gmail/Outlook DOM heuristic analyzer calling `127.0.0.1:18492` with CSPRNG token authentication and zero `innerHTML` interpolation |

---

## 2. Backend Module Map (`backend/`)

- **`telemetry.js` & `resourceGovernor.js` & `psQueue.js`**:
  - Host CPU (`os.cpus()`), RAM (`os.totalmem()/freemem()`), disk (`fs.statfsSync`), netstat sockets (both `ESTABLISHED` and `LISTENING` with PID process resolution), throttled by `ResourceGovernor` (`NORMAL` / `BALANCED` / `LOW_RESOURCE`).
  - `psQueue.js` enforces `maxConcurrent = 2` PowerShell concurrency semaphore + TTL caching + window-visibility pause (`setPollingPaused`).
- **`diagnostics.js` & `systemAdminTools.js` & `systemHealth.js`**:
  - Windows Defender, Firewall, UEFI Secure Boot, physical disk SMART, HKCU/HKLM Startup & Scheduled Task manager (`ConsentConfirmDialog` gated), `winget` update scanner/upgrader, Windows Event Log (`Application`/`System`/`Security`), Local Offline GeoIP CSV binary prefix index, and 8-node subsystem health collector.
- **`extendedScanner.js` & `peAnalyzer.js`**:
  - Streaming SHA-256 hashing, magic-byte & YARA-style scanning, PE32/PE32+ header + section `W+X`/entropy analyzer, Windows Authenticode check via `$env:CS_TARGET_PE`, XOR-neutralized Quarantine Vault, and path traversal / internal secret guard (`validateReadableUserFile`).
- **`emailThreatEngine.js` & `emailStorage.js` & `mailboxManager.js`**:
  - RFC 5322 parsing (`mailparser`), SPF/DKIM/DMARC evaluation, Punycode/homoglyph detection, Gmail/Outlook OAuth mailbox sync (`safeStorage` or per-install `.mailbox_fallback.key`).
- **`alertEngine.js` & `reportGenerator.js`**:
  - 7 real correlation rules persisted in `correlated_alerts` with deduplication, Ack/Snooze/Clear lifecycle, real Desktop/Webhook HMAC-SHA256/Telegram/SMTP TLS/STARTTLS dispatch, and automated/manual 7-day A4 PDF reports via offscreen Chromium `printToPDF`.
- **`fleetManager.js` & `tlsManager.js` & `remoteSupportManager.js`**:
  - Opt-in LAN HTTPS receiver (`:18495`) with pure-Node self-signed X.509 certificate + SHA-256 fingerprint pinning, single-use enrollment (`CS-*`) & support (`SUP-*` / 9-digit PIN) codes, SHA-256 device tokens, allowlisted `COLLECT_SYSTEM_DIAGNOSTICS`, WebRTC signaling consent gate (`403` before approval), optional consented input relay (`user32.dll` `SendInput`), and chunked SHA-256-verified `RTCDataChannel` file transfer.
- **`computePoolManager.js` & `computeWorkerThread.js`**:
  - Isolated `worker_threads` runtime enforcing opt-in `enabled: false` default, AC-power check (`powerMonitor`), idle check (`getSystemIdleTime()`), V8 `resourceLimits` (`maxRamMb`), token-bucket bandwidth cap, time-of-day window, and strict workload allowlist (`SHA256_BATCH_VERIFY`, `ENTROPY_INDICATOR_SCAN`, `FILE_HASH_MANIFEST`, `LOG_PATTERN_SCAN`).
- **`schedulerManager.js`, `remediationManager.js`, `securityStore.js`, `updateManager.js`**:
  - Catch-up folder scan scheduler, daily SQLite retention pruning + idle-only `VACUUM`, UAC-delegated `netsh` IP firewall blocking (`BLOCK_IP` + `UNBLOCK_IP`), PID-reuse-checked safe `Stop-Process`, encrypted API keystore + `.csbackup` (`v2: scrypt N=131072 / 2^17, r=8, p=1` + `AES-256-GCM` AAD header, with `v1 N=16384` restore compatibility), and honest unsigned-binary update status.
