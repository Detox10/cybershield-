# CyberShield v1.0.0 — Complete Technical, Plain-Language & Reality-Audit Master Brief

> **Document Purpose & Ground Truth Policy**: Verified directly against the checked-out repository on disk (`C:\Users\bawan\cybershield`, branch `main`, merge commit `8d5f778`, annotated tag `v1.0.0`, pushed to `https://github.com/Detox10/cybershield-.git`). Every file path, dependency version, SQLite table, cryptographic primitive, test result, and limitation below reflects actual code on disk—zero features are exaggerated or fabricated.

---

## Section 1: Plain-Language Overview (Easy English)

### What CyberShield Is
CyberShield is an **all-in-one, offline-first security and system health control center** installed directly on your Windows computer as a desktop app. Instead of uploading your files, browsing activity, and personal alerts to a company cloud server, it analyzes everything—running programs, network connections, suspicious `.exe` installers, phishing emails, startup apps, and system logs—right on your own hard drive using a local SQLite database. You can also connect other computers you own on your local network to monitor them, offer screen-shared remote help (strictly with permission and a kill switch), or donate bounded spare CPU power when your computer is plugged in and idle.

### How CyberShield Helps Real People

- **Everyday Windows Users & Students**:
  - **Catch phishing emails before clicking**: Drop an `.eml` email file into **Email Security** (or run the browser extension on Gmail/Outlook webmail) to catch fake sender names, hidden lookalike links (`rn` vs `m`, Cyrillic characters), and disguised `.exe` attachments wearing `.pdf` icons.
  - **Check sketchy downloads before running them**: Scan any installer or script in **File Scanner** to see whether it has a real Microsoft/vendor digital signature, packed/encrypted malware sections, or YARA threat matches—and safely isolate bad files in the **Quarantine Vault** where they cannot execute.
  - **Verify Windows defenses & password leaks**: Confirm **Windows Defender**, **Windows Firewall**, and **Secure Boot** are on, install pending **Windows `winget` app updates**, and check if a password appears in public data breaches (sending only 5 scrambled hex characters so your real password never leaves your PC).

- **Developers & Power Users**:
  - **Live process, port & startup visibility**: Inspect every running process, open `LISTENING` / `ESTABLISHED` TCP socket with process names, Windows Event Viewer errors (`Application`, `System`, `Security`), non-Microsoft scheduled tasks, and registry startup entries—with offline IP/country lookups via your own loaded GeoIP CSV.
  - **Verify file integrity & keep encrypted offline backups**: Run parallel SHA-256 verification batches or export a passphrase-encrypted `.csbackup` archive of your settings, incidents, audit chains, and scans without touching any cloud account.

- **Families, Small Teams & IT Helpers**:
  - **Monitor your own LAN PCs privately**: Pair Linux, macOS, or Windows computers using a 10-minute one-time code and pinned TLS fingerprint so you can see CPU, RAM, disk space, and system diagnostics in **My Devices**, and cut off any device instantly with **Revoke**.
  - **Remote support built around consent**: Help a family member or teammate view their screen using a one-time `SUP-*` or 9-digit PIN code. Remote mouse/keyboard control is **OFF by default**, sensitive CyberShield alert panels can be **masked before capture**, transferred files must be **explicitly accepted & scanned**, and a red **Stop Sharing** button kills everything in under a second.

### Why It Is Safer & Different from Typical Cloud Tools
1. **Zero forced cloud uploads**: Telemetry, file hashes, email analysis, and incident timelines stay inside `%APPDATA%\cybershield\cybershield.db` on your disk.
2. **Consent-first networking**: The LAN HTTPS listener (`:18495`) and Compute Pool worker start **`OFF`** by default. Nothing pairs or shares screens silently.
3. **Cryptographic certificate pinning (`SHA-256`)**: When connecting PCs over LAN without buying expensive domain certificates, CyberShield pins your exact host certificate's SHA-256 fingerprint instead of skipping HTTPS verification.
4. **Tamper-evident audit logs**: Every firewall block, process termination, remediation action, and remote support step writes to an append-only `SHA-256` hash chain (`policy_audit` and `remote_support_audit`) that proves whether history was modified.

---

## Section 2: Exact Technology Stack & Environment Constraints (AI Handoff Block)

### Verified Versions on Disk

| Component | Package / Runtime | Version (`package.json` / Disk) | Role |
| --- | --- | --- | --- |
| **Desktop Host** | `electron` | `^44.4.5` (installed `44.4.5`; bundled Node `v24.21.0`) | Privileged main process (`main.js`), `app://-/` custom protocol, CSP header injection, OS bridges |
| **Frontend Framework** | `next` | `14.2.24` (`output: "export"`) | Static HTML/JS bundle exported to `out/` and loaded by Electron over `app://-/` |
| **UI Runtime & Language** | `react` / `react-dom` / `typescript` | `^18.3.1` / `^18.3.1` / `^5` | React 18 SPA inside Next.js App Router (`src/app/`) |
| **Styling & Motion** | `tailwindcss`, `framer-motion`, `lucide-react` | `^3.4.17`, `^11.18.2`, `^0.475.0` | Light/Dark Glassmorphism theme tokens + animations + icons |
| **Charts & Primitives** | `recharts`, `sonner`, `@radix-ui/react-*` | `^2.15.1`, `^1.7.4`, `^1.1.x`–`^2.1.6` | Area/bar charts, toast notifications, accessible primitives |
| **State & Validation** | `zustand`, `zod` | `^5.0.3`, `^3.24.1` | Client telemetry ring buffer store + strict IPC runtime validation |
| **Database ORM** | `@prisma/client` / `prisma` | `^5.14.0` | Local SQLite DB (`%APPDATA%\cybershield\cybershield.db`) + raw parameterized SQL migrations |
| **Email & Realtime** | `mailparser`, `ws` | `^3.9.17`, `^8.21.3` | RFC 5322 `.eml` parsing + WebSocket CDP E2E test harness |
| **Packaging** | `electron-builder` | `^26.15.3` | Windows NSIS x64 one-click installer (`CyberShield Setup 1.0.0.exe`) |
| **Companion Agent** | `cybershield-agent` (`agent/package.json`) | `1.0.0` (0 external npm deps) | Pure Node.js CLI daemon (`http`, `https`, `crypto`, `os`, `fs`, `path`) |
| **Browser Extension** | Chrome/Edge MV3 (`extension/manifest.json`) | `1.0.0` (0 external npm deps) | Gmail/Outlook webmail DOM inspector calling `http://127.0.0.1:18492` |

> **Developer Note for Future AI**: `package.json` still lists several legacy dependencies that are not part of the active Electron runtime core (`ioredis`, `@tanstack/react-query`, `axios`, `react-hook-form`, `@google/genai`, `lottie-react`, `react-markdown`, `tsx`) plus `"start": "next start"` and `"gateway": "tsx src/gateway/server.ts"` (`src/gateway/server.ts` was already deleted in Prompt 5 cleanup). **Do not import Express/Next API routes or Redis/PostgreSQL**—the shipping app is 100% SQLite + Electron IPC.

### Hard Runtime & Build Constraints (Critical for Any Future AI)
1. **NO MSVC C++ Build Tools on Host**: Windows host lacks Visual Studio C++ compiler (`node-gyp`). **Never add native C++ dependencies** (`better-sqlite3`, `keytar`, `argon2`, `@nut-tree-fork/nut-js`, `sqlite3` compilation). Use Node built-ins, PowerShell/Win32 CLI helpers (`execFile`), Electron built-in APIs (`safeStorage`, `powerMonitor`, `desktopCapturer`, `Notification`), and existing `@prisma/client`.
2. **Bundled Electron `v24.21.0` Lacks Argon2**: `crypto.argon2` exists as a property signature on newer Node builds, **but calling `crypto.argon2Sync('argon2id', ...)` throws `ERR_CRYPTO_ARGON2_NOT_SUPPORTED`** at runtime. Do not build features assuming `crypto.argon2` works without testing inside Electron (`ELECTRON_RUN_AS_NODE=1`).
3. **Static Export (`output: "export"`) + Hash-Locked CSP + `sandbox: true`**:
   - Next.js runs solely as a static bundle in `out/` loaded via `app://-/`. There is NO Next.js Node server in production (`src/app/api/` does not exist).
   - `npm run build` runs `prisma generate && next build && node scripts/generate_csp_hashes.js`. Deleting or bypassing `scripts/generate_csp_hashes.js` breaks `out/csp-hashes.json`, causing `main.js` to block inline Next.js hydration scripts (`'unsafe-inline'` is strictly absent from `script-src`).
   - Renderer runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, and `will-navigate` locked to `app://-/`. Every new IPC channel MUST validate `validateSender(event)` and a Zod schema in `backend/ipcValidation.js`.
4. **Windows PowerShell `schannel` vs OpenSSL Note**: During Git push, Windows SChannel failed with `SEC_E_UNTRUSTED_ROOT (0x80090325)` against GitHub while `git -c http.sslBackend=openssl` succeeded with full CA bundle verification.

### Exact Scripts (`package.json`) & Current Release State
- **Checks**: `npx tsc --noEmit` (strict TS), `npm run lint` (`next lint`), `npm run build` (`prisma generate && next build && node scripts/generate_csp_hashes.js`), `npm run sbom` (`docs/sbom.cdx.json`, 945 CycloneDX components).
- **Tests**: Run all 17 `tests/*.test.js` suites + `node tests/electron_runtime_smoke.js` + `node tests/electron_e2e_prompt7.js` + `node scripts/verify-live-services.js` (all use isolated temp SQLite/AppData dirs so `%APPDATA%\cybershield\cybershield.db` is untouched).
- **Packaging**: `npm run dist` (NSIS installer), `node scripts/package_extension.js` (MV3 zip), `npm run dist:checksums` (`scripts/release_verify.js` → `dist/SHA256SUMS.txt`).
- **Git & Release State**:
  - Active branch: **`main`** at merge commit **`8d5f778`** (`release: merge CyberShield 1.0.0 from feat/cybershield-2.0`)
  - Annotated tag: **`v1.0.0`** (pushed to `https://github.com/Detox10/cybershield-.git`)
  - Latest `dist/` outputs (gitignored): `CyberShield Setup 1.0.0.exe` (`178,622,572` bytes, `Authenticode=NotSigned`, SHA-256 `4b3dac8b...`), `cybershield-extension.zip` (`14,256` bytes, SHA-256 `1d91a4d3...`), `SHA256SUMS.txt` (`186` bytes).

---

## Section 3: System Architecture & Folder Map

### 5-Runtime Communication Architecture

```text
+-----------------------------------------------------------------------------+
| 1. NEXT.JS RENDERER UI (Sandboxed Chromium: app://-/, strict hash CSP)      |
|    AppShell -> 12 Views (next/dynamic) + IpcProvider (/api/* fetch shims)   |
+-------------------------------------+---------------------------------------+
                                      | window.cybershield (contextBridge)
                                      v
+-----------------------------------------------------------------------------+
| 2. PRELOAD & ELECTRON MAIN (preload.js + main.js + ipcValidation.js)        |
|    Sender check (app://), Zod validation, Path guards, app:// handler       |
+----------+--------------------------+-----------------------+---------------+
           |                          |                       |
           v                          v                       v
+----------------------+  +-----------------------+  +------------------------+
| 3. LOCAL STORAGE     |  | 4A. WORKER THREADS &  |  | 4B. LOCAL NETWORK      |
| - SQLite DB (Prisma  |  |     BACKGROUND JOBS   |  |     BRIDGES            |
|   + v1..v4 tables)   |  | - computeWorkerThread |  | - Extension Bridge     |
| - safeStorage Keys   |  | - SchedulerManager    |  |   127.0.0.1:18492 HTTP |
| - .mailbox_fallback  |  | - AlertEngine (60s)   |  | - Opt-in LAN TLS Server|
| - Quarantine Vault   |  | - psQueue (max 2 PS)  |  |   0.0.0.0:18495 HTTPS  |
+----------------------+  +-----------------------+  +-----------+------------+
                                                                 ^
                                        +------------------------+---------------------+
                                        | 5. EXTERNAL COMPANIONS                       |
                                        | - agent/cybershield-agent.js (Win/Lin/Mac)   |
                                        | - extension/ MV3 (Gmail & Outlook Webmail)   |
                                        +----------------------------------------------+
```

### Complete Active Folder & File Map

#### `main.js` & `preload.js`
- `main.js` (1,792 lines): Window lifecycle, visibility pause (`minimize`/`hide`/`restore`/`show`, `--start-minimized`), custom `app://-/` protocol, strict hash-based CSP header injection, `desktopCapturer` consent handler, `validateReadableUserFile()`, all IPC handlers (`telemetry:*`, `system:*`, `db:*`, `scanner:*`, `security:*`, `settings:*`, `persistence:*`, `email:*`, `governor:*`, `extension:*`, `fleet:*`, `support:*`, `compute:*`, `scheduler:*`, `remediation:*`, `alerts:*`, `admin:*`, `geoip:*`, `report:*`, `vault:*`).
- `preload.js` (137 lines): Exposes clean `window.cybershield` methods via `contextBridge.exposeInMainWorld` (zero Node module exposure).

#### `backend/` (28 Modules)
| File | Responsibility |
| --- | --- |
| `db.js` | Initializes SQLite Prisma client pointing to `%APPDATA%\cybershield\cybershield.db` (`file:` URL). |
| `persistenceStore.js` | Versioned SQLite migrations (`v1`–`v5`), WAL/busy_timeout pragmas, CRUD for 19 tables, append-only SHA-256 `policy_audit` & `remote_support_audit` hash chains + integrity verifier, `scrypt` (`N=131072` v2 + `N=16384` v1 fallback) + AES-256-GCM `.csbackup` export/restore, `localStorage` migration, wipe all data. |
| `ipcValidation.js` | Zod schemas for IPC payloads (`filePathSchema`, `blockIpSchema`, `killProcessSchema`, `wingetUpgradeSchema`, etc.). |
| `telemetry.js` | Differential CPU (`os.cpus()`), RAM (`os.totalmem()/freemem()`), disk (`fs.statfsSync`), network throughput (`netstat -e`), `tasklist`, `netstat -ano -p tcp` (`ESTABLISHED` + `LISTENING` + PID name), visibility polling pause (`setPollingPaused`). |
| `psQueue.js` | Global OS command concurrency semaphore (`maxConcurrent = 2`) + TTL single-flight cache for PowerShell calls. |
| `resourceGovernor.js` | `NORMAL` / `BALANCED` / `LOW_RESOURCE` modes, hysteresis throttling, dynamic polling intervals, scan semaphore (`acquireScanPermit`). |
| `diagnostics.js` | Defender, Firewall, UEFI Secure Boot posture checks, hardware/SMART/services/battery inventory, safe DNS/temp/Windows Security actions. |
| `systemHealth.js` | 8-node subsystem health & latency collector (`system:getHealthMap`) avoiding redundant PowerShell calls. |
| `systemAdminTools.js` | Windows Event Log query, HKCU Startup & Scheduled Tasks inspector/toggle, `winget` update check/upgrade, binary-search Offline GeoIP CSV loader & RFC1918 IP classifier. |
| `extendedScanner.js` | Streaming SHA-256/magic-byte check, YARA-style indicator scanner, recursive directory scan (respecting SQLite allowlist), VirusTotal v3 lookup, reversible XOR Quarantine Vault. |
| `peAnalyzer.js` | Zero-dependency PE32/PE32+ DOS/COFF/Optional header, ASLR/DEP/CFG, Certificate Table, `W+X`/entropy section parser + `$env:CS_TARGET_PE` Authenticode lookup. |
| `emailThreatEngine.js` | RFC 5322 `.eml` parser (`mailparser`), SPF/DKIM/DMARC evaluation, Punycode/Cyrillic/Greek homoglyph & Levenshtein brand lookalike detection, attachment SHA-256 & magic-byte mismatch, structured extension email analyzer. |
| `emailStorage.js` | Saves email analyses, URLs, headers, attachments, threat indicators & linked incidents in Prisma SQLite. |
| `mailboxManager.js` | Gmail REST & Microsoft Graph OAuth refresh-token mailbox sync encrypted via `safeStorage` or per-install CSPRNG `.mailbox_fallback.key`. |
| `extensionBridge.js` | Loopback HTTP bridge (`127.0.0.1:18492`) with CSPRNG file-persisted auth token (`extension_auth.json`), `timingSafeEqual`, strict extension CORS, structured analysis. |
| `fleetManager.js` | Opt-in LAN HTTPS receiver (`:18495`), CSPRNG 10m single-use `CS-*` codes, SHA-256 device token auth, heartbeat storage, allowlisted `COLLECT_SYSTEM_DIAGNOSTICS` queue, shared HTTP router for Remote Support. |
| `tlsManager.js` | Pure-Node RSA 2048 self-signed X.509 certificate generator (`lan-cert.pem`/`lan-key.pem` in `userData`), colon-hex SHA-256 fingerprint formatter, strict TLS pin verifier. |
| `remoteSupportManager.js` | Attended `SUP-*` / 9-digit PIN session broker, 5-attempt/5-min brute-force IP lockout, `403` pre-approval gate, WebRTC bounded signal queue, audit chain logger. |
| `coworkProtocol.js` | Binary `16 KB` chunk frame codec (`0x43` magic header), `ChunkedFileAssembler` + SHA-256 verifier, dangerous executable extension blocker. |
| `computePoolManager.js` | Default-`OFF` worker orchestrator enforcing `acPowerOnly`, `idleOnly`, `maxRamMb`, `BandwidthLimiter`, `allowedHours`, Resource Governor gate, job timeouts, CPU-seconds credit ledger. |
| `computeWorkerThread.js` | Isolated `worker_threads` sandbox implementing only 4 allowlisted workloads (`SHA256_BATCH_VERIFY`, `ENTROPY_INDICATOR_SCAN`, `FILE_HASH_MANIFEST`, `LOG_PATTERN_SCAN`). |
| `alertEngine.js` | 7 real correlation rules (`correlated_alerts`), dedupe/snooze lifecycle, Desktop/HMAC-Webhook/Telegram/pure-Node TLS SMTP alert dispatchers. |
| `reportGenerator.js` | Synthesizes 7-day SQLite/OS data into HTML & A4 PDF via hidden `BrowserWindow.webContents.printToPDF()`. |
| `schedulerManager.js` | 60s background timer driving catch-up scheduled folder scans (`OFF`/`DAILY`/`WEEKLY`), daily SQLite retention pruning + `VACUUM`, and weekly PDF checks. |
| `remediationManager.js` | Consent-gated OS actions: UAC-elevated `netsh advfirewall` IP Block/Unblock (`Start-Process -Verb RunAs` keeping Electron non-admin), PID + start-time-verified `Stop-Process` with critical Windows process denylist, allowlist/blocked-sender sync. |
| `securityStore.js` | Encrypted OS Keychain API store (`virustotal`, `gemini`, `openai`, `hibp`, `turn`, `smtp_pass`, `telegram_token`, `webhook_secret`), user settings, local audit trail. |
| `securityTools.js` | Wi-Fi WLAN/DNS security audit, keyless HIBP k-anonymity 5-char SHA-1 range lookup, Gemini/OpenAI/local heuristic Alert Explainer. |
| `updateManager.js` | Checks Electron packaging/signing state and explicitly disables auto-update on unsigned/dev builds with upgrade notice. |

#### Frontend (`src/`)
- **`src/app/`**: `layout.tsx`, `globals.css` (Light/Dark CSS variables `--cs-*`, `[data-low-resource="true"]`, `prefers-reduced-motion`), `page.tsx` (`runtimeState === "BROWSER_ONLY"` guard blocking non-Electron browser access).
- **`src/components/IpcProvider.tsx`**: Overrides `window.fetch("/api/...")` so legacy REST calls route through `window.cybershield` IPC channels transparently.
- **`src/store/telemetryStore.ts`**: Zustand store maintaining `MAX_RING_SAMPLES = 60` samples (~5 min @ 5s interval), persisted policy actions, scans, emails, incidents, fleet devices, and network stats.
- **`src/tokens/themeManager.ts`** & **`src/lib/`**: Theme mode persistence (`ThemeManager`), `coworkTransfer.ts` chunked WebRTC transfer helper, `exportUtils.ts` CSV formula-injection-safe + JSON download helpers.
- **`src/components/cs2/` (18 Files)**:
  `AppShell.tsx` (floating capsule `IconRail` + `next/dynamic` lazy routes + `Ctrl+K` / `Ctrl+/` + visibility polling pause), `OverviewDashboard.tsx`, `HealthHeroBar.tsx`, `TelemetryAreaChart.tsx` (`React.memo`), `ActivityRail.tsx`, `ThreatGraphView.tsx`, `SystemIntelligenceMap.tsx`, `IncidentsView.tsx`, `RemediationCenterView.tsx`, `DevicesView.tsx`, `QrCodeSvg.tsx`, `RemoteSupportView.tsx`, `ComputePoolView.tsx`, `SecurityToolsView.tsx`, `ConsentConfirmDialog.tsx`, `OnboardingWizard.tsx`, `ShortcutsModal.tsx`, `types.ts`.
- **`src/components/flows/` (4 Files)**: `ScanFlow.tsx`, `EmailSecurityFlow.tsx`, `DeviceDiagnosticsFlow.tsx`, `SettingsFlow.tsx`.
- **`src/components/glass/` (17 Files)**: `GlassCard`, `GlassButton`, `PillFilter`, `SegmentedControl`, `StatusPill`, `MetricCard`, `ScoreRing`, `TimelineScrubber`, `IconRail`, `DataTable` (virtualized `> 50` rows), `AlertDrawer`, `MiniMap`, `CommandPalette`, `StructuredDataTree`, `NotificationCenter`, `Toast`, `index.ts`.

#### Companions, Extension, Scripts & Tests
- **`agent/`**: `cybershield-agent.js` (zero-dependency CLI `enroll` & `run` with `--fingerprint` pinning + Linux `/proc/meminfo` & `/etc/os-release`), `package.json`.
- **`extension/`**: `manifest.json`, `background.js`, `content.js`, `content.css`, `heuristics.js`, `popup.html`, `popup.js` (pure DOM APIs, zero `innerHTML`).
- **`scripts/`**: Build/release (`generate_csp_hashes.js`, `package_extension.js`, `release_verify.js`, `generate_sbom.js`), benchmarks & checks (`measure_performance.js`, `verify-live-services.js`, `audit-no-fake-data.ps1`, plus legacy migration/phase verification helpers).
- **`tests/`**: `17` unit/integration suites (`tests/*.test.js`), `tests/electron_runtime_smoke.js`, and `tests/electron_e2e_prompt7.js` (CDP WebSocket UI + IPC verification across all views).

### SQLite Database Schema (`%APPDATA%\cybershield\cybershield.db`)
- **Prisma Schema (`12` models in `prisma/schema.prisma`)**: `AgentCommand`, `Agent`, `TelemetrySnapshot`, `CyberEvent`, `Incident`, `EmailAnalysis`, `EmailHeader`, `EmailUrl`, `EmailAttachment`, `ThreatIndicator`, `PhysicalForensicReport`, `ScannedFileRecord`.
- **`PersistenceStore` Versioned Migrations (`v1`–`v4`, `19` managed tables)**:
  - Metadata & Audit (`v1`): `schema_migrations`, `policy_audit`, `remote_support_audit`, `settings`
  - Operations (`v1`): `compute_jobs`, `credit_ledger`, `remote_support_sessions`, `incidents`, `incident_notes`, `incident_stage_history`, `device_tags`, `graph_views`
  - Compute Hardening (`v2`): alters `compute_jobs`/`credit_ledger` + adds `compute_rejected_log`
  - Scheduler & Remediation (`v3`): `scheduled_scans`, `retention_history`, `allowlist_entries`, `blocked_senders`, `remediation_actions`
  - Alert Correlation (`v4`): `correlated_alerts`
- **Tamper-Evident Audit Hash Chain (`policy_audit` & `remote_support_audit`)**: Every serialized write runs through an internal promise queue (`_auditWriteQueue`), fetches the preceding row's `row_hash` (`'GENESIS'` if row 1), deterministically serializes sorted JSON (`canonicalJson(payload)`), and computes `row_hash = SHA-256(prev_hash + '|' + canonicalJson)`. Calling **Verify audit log integrity** walks every row from `seq = 1` and pinpoints the exact corrupted `seq` if altered.

---

## Section 4: Module-by-Module Working Mechanisms (Under the Hood)

1. **Live Telemetry, Resource Governor & Threat Graph**:
   - *UI*: Top metric cards, CPU/RAM chart, Threat Graph draggable topology (`Host Processes`, `Remote Endpoints`, `Email Sensors`), Activity Rail.
   - *Files*: `telemetry.js`, `psQueue.js`, `resourceGovernor.js`, `telemetryStore.ts`, `AppShell.tsx`, `OverviewDashboard.tsx`, `ThreatGraphView.tsx`, `TelemetryAreaChart.tsx`.
   - *Mechanics*: Renderer polls `/api/telemetry` every `5s`, pushing into `ringBuffer` (max `60` points ≈ 5 min). Backend samples `os.cpus()` & `os.totalmem()` with zero subprocesses, uses `fs.statfsSync`, runs `netstat -e`, `netstat -ano -p tcp`, and `tasklist /FO CSV /NH` behind `singleFlight()` + governor TTLs, and pauses polling automatically via `setPollingPaused(true)` when Electron fires `minimize`/`hide` or `document.visibilityState === 'hidden'`. PowerShell calls go through `psQueue` (`maxConcurrent = 2` + TTL cache).
2. **Windows Diagnostics, Event Log, Startup/Tasks, `winget` & Offline GeoIP**:
   - *UI*: **Diagnostics** tabs (`Posture & Fixes`, `Hardware & SMART`, `Startup & Tasks`, `Event Log`, `Updates`, `Network Monitor`) + **System Map**.
   - *Files*: `diagnostics.js`, `systemAdminTools.js`, `systemHealth.js`, `DeviceDiagnosticsFlow.tsx`, `SystemIntelligenceMap.tsx`.
   - *Mechanics*: Security posture scores Defender/Firewall/Secure Boot (`SEC-001`–`SEC-003`). `systemAdminTools.js` queries Windows Event Viewer (`Get-WinEvent` with `Application`/`System`/`Security` allowlist & graceful access-denied handling), enumerates HKCU/HKLM startup entries + Authenticode status + non-Microsoft scheduled tasks (moving disabled HKCU entries safely under `HKCU:\Software\CyberShield\DisabledStartup`), parses `winget upgrade` tables and validates `/^[A-Za-z0-9._-]+$/` IDs, and binary-searches user-loaded IPv4 CIDR/range GeoIP CSV files locally in memory (`O(log N)`).
3. **File Scanner, PE Analyzer, YARA & Quarantine Vault**:
   - *UI*: **File Scanner** single-file deep inspector, folder scan, VirusTotal button, Quarantine Vault table, CSV/JSON exports.
   - *Files*: `extendedScanner.js`, `peAnalyzer.js`, `ScanFlow.tsx`, `main.js`.
   - *Mechanics*: `validateReadableUserFile()` blocks `userData`, `.env`, keys, and DB files before `scanner:hashFile` computes SHA-256 (gated by `resourceGovernor.acquireScanPermit()`). `peAnalyzer.js` reads PE32/PE32+ DOS/COFF/Optional headers & section table (computing per-section Shannon entropy & `W+X` anomalies) plus Windows `Get-AuthenticodeSignature` via `$env:CS_TARGET_PE`. Suspicious files move to `QuarantineVault`, which XOR-transforms payloads on disk with an internal key + preserves SHA-256 + original path metadata for safe restore/delete.
4. **Email Threat Center & Chromium MV3 Extension**:
   - *UI*: **Email Security** `.eml` paste/upload, history table, OAuth mailbox manager, plus Gmail/Outlook inline banners inside Chrome/Edge.
   - *Files*: `emailThreatEngine.js`, `emailStorage.js`, `mailboxManager.js`, `extensionBridge.js`, `extension/*`, `EmailSecurityFlow.tsx`.
   - *Mechanics*: `.eml` inputs parse via `mailparser` and check SPF/DKIM/DMARC headers, display-name spoofing, Punycode (`xn--`)/Cyrillic/Greek homoglyphs, anchor-text mismatches, attachment SHA-256/magic bytes, and SQLite `blocked_senders`. The MV3 extension extracts structured metadata from webmail DOM (`heuristics.js` offline + `background.js` calling `127.0.0.1:18492/api/extension/analyze-email` with runtime-generated `extension_auth.json` token validated via `timingSafeEqual` + strict `chrome-extension://`/`edge-extension://` CORS) and renders alerts using `createElement`/`textContent`.
5. **Multi-Device Fleet & Zero-Dependency Companion Agent**:
   - *UI*: **My Devices** LAN listener toggle, QR + CLI enrollment modal, device telemetry table, Diagnostic Drawer, Revoke button.
   - *Files*: `fleetManager.js`, `tlsManager.js`, `agent/cybershield-agent.js`, `DevicesView.tsx`, `QrCodeSvg.tsx`.
   - *Mechanics*: User explicitly opts in to bind HTTPS `:18495` using `tlsManager.js` (RSA-2048 self-signed X.509 cert + colon-hex SHA-256 fingerprint). `generateEnrollmentCode` issues single-use 10m `CS-XXXX-XXXX` codes. Agent CLI (`enroll --fingerprint ...`) verifies TLS pin in `checkServerIdentity`, receives a 32-byte token saved `0o600` (server stores `SHA-256(token)` only in `Agent.credentialSecret`). Heartbeats report CPU/RAM/disk/uptime and poll only `COLLECT_SYSTEM_DIAGNOSTICS` jobs (`0` shell calls in agent; returns OS + `/proc/meminfo` & `/etc/os-release` on Linux + explicit `capabilities`).
6. **Consent-First Attended Remote Support**:
   - *UI*: **Remote Support** Helper invite & Recipient join/consent panels, persistent **`SCREEN SHARING ACTIVE`** bar, Chat, Chunked File Transfer, Privacy Mask toggle, Connection Diagnostics, Kill Switch, PDF Audit Export.
   - *Files*: `remoteSupportManager.js`, `coworkProtocol.js`, `coworkTransfer.ts`, `RemoteSupportView.tsx`, `main.js`.
   - *Mechanics*: Helper creates invite (`SUP-*` & 9-digit PIN, 10m TTL). Recipient runs `inspectInvite()` (rate-limited: `5` wrong attempts per IP → `5 min` HTTP `429` lockout) without consuming code, optionally toggles **Privacy Masking ON prior to capture**, chooses a `desktopCapturer` window/screen (`setDisplayMediaRequestHandler` denies silent capture), and clicks **Approve**. Pre-approval signaling returns `403`. Audio is `false`; `remoteControlAllowed` defaults `false` (and when enabled uses Win32 `user32.dll` `SendInput` gated in both renderer & main process). DataChannel file transfer splits into `16 KB` (`0x43`) frames with `64 KB` backpressure, computes SHA-256, rejects dangerous executable extensions from unchecked auto-writes, requires recipient acceptance, and scans written bytes via YARA/PE/Quarantine. Supports STUN/TURN (`coturn`) and live `RTCPeerConnection.getStats()`.
7. **Bounded Compute Pool**:
   - *UI*: **Compute Pool** master switch (`OFF` default), Emergency Stop, policy sliders (`maxCpuPercent`, `maxConcurrentJobs`, `maxRamMb`, `bandwidthCapMbps`, `acPowerOnly`, `idleOnly`, `allowedHours`), job builder, rejected-abuse log, Credits Ledger.
   - *Files*: `computePoolManager.js`, `computeWorkerThread.js`, `ComputePoolView.tsx`.
   - *Mechanics*: Runs `worker_threads` with V8 `resourceLimits` (`maxOldGenerationSizeMb`, catching `ERR_WORKER_OUT_OF_MEMORY`), hard timeout `<= 15s` calling `worker.terminate()`, Electron `powerMonitor` battery + idle-second checks, `BandwidthLimiter` token bucket, overnight-capable `allowedHours`, Resource Governor throttle checks, and strictly 4 workloads (`SHA256_BATCH_VERIFY`, `ENTROPY_INDICATOR_SCAN`, `FILE_HASH_MANIFEST`, `LOG_PATTERN_SCAN`). Blocked patterns (`crack`, `brute_force`, `miner`, etc.) write to `compute_rejected_log`. Rewards scale deterministically by measured CPU-seconds (`credit_ledger`).
8. **Alert Correlation, Scheduler, Retention & Weekly PDF**:
   - *UI*: Bell Notification Center (inline **Ack**, **Snooze 1h**, **Clear**, **Scan Rules**), Alert Channel settings + **Send Test**, Scheduled Folder Scan card, Security Toolkit → 7-Day PDF button.
   - *Files*: `alertEngine.js`, `schedulerManager.js`, `reportGenerator.js`, `NotificationCenter.tsx`, `SecurityToolsView.tsx`, `SettingsFlow.tsx`.
   - *Mechanics*: `alertEngine` evaluates `NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, and `LARGE_OUTBOUND_TRANSFER`, deduplicating into `correlated_alerts` and sending Desktop (`Notification`), HMAC-SHA256 Webhook HTTPS POST, Telegram Bot API, or pure-Node TLS/STARTTLS SMTP emails. `schedulerManager` ticks every 60s executing due/missed scans, daily DB retention pruning + `VACUUM` (preserving open incidents & hash chains), and optional weekly `printToPDF` reports.
9. **Consent-Gated Remediation Center & Encrypted `.csbackup`**:
   - *UI*: **Incidents → Remediation Center** (Block IP, Kill Process inspect, Allowlists, Blocked Senders, Action History + Undo); **Settings** Export/Restore `.csbackup` + Delete all data.
   - *Files*: `remediationManager.js`, `persistenceStore.js`, `RemediationCenterView.tsx`, `ConsentConfirmDialog.tsx`, `SettingsFlow.tsx`.
   - *Mechanics*: Every mutation opens `ConsentConfirmDialog`, executes (`netsh` delegated cleanly via `Start-Process -Verb RunAs` keeping Electron non-admin; `Stop-Process` verifies executable path + start-time + `CRITICAL_PROCESS_DENYLIST`), records `remediation_actions` + `policy_audit`, and supports 1-click Undo. `.csbackup` v2 derives a 32-byte key via `crypto.scryptSync(passphrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 MiB })` and encrypts JSON bundles with `AES-256-GCM` AAD header authentication (while retaining `v1 N=16384` legacy restore compatibility).
10. **Security Hardening**:
    - *Files*: `main.js`, `preload.js`, `backend/ipcValidation.js`, `backend/securityStore.js`, `backend/updateManager.js`, `scripts/generate_csp_hashes.js`, `scripts/generate_sbom.js`, `src/app/page.tsx`.
    - *Mechanics*: Hash-locked `script-src` (`'sha256-...'`, zero `'unsafe-inline'`/`'unsafe-eval'`), `sandbox: true`, Zod IPC checks, `safeStorage` (or CSPRNG key) API keystore, browser-only block screen, unsigned updater lock, CycloneDX 1.5 SBOM.

---

## Section 5: Complete Reality & Truth Audit

### 5.1 Table 1 — 100% Real & Verified Working Features

| Feature | Exact Implementation Files | Verification Evidence on Disk |
| --- | --- | --- |
| Live OS Telemetry, `psQueue`, Minimized Idle Pause | `telemetry.js`, `psQueue.js`, `resourceGovernor.js`, `main.js`, `AppShell.tsx` | `features_perf_prompt6.test.js`, `scripts/measure_performance.js` (0.63% minimized CPU, -74.2% `/` chunk), `electron_runtime_smoke.js` |
| System Intelligence Map (8 live nodes) | `backend/systemHealth.js`, `SystemIntelligenceMap.tsx` | `tests/systemHealth.test.js` (4/4), `tests/electron_e2e_prompt7.js` (8 nodes live in IPC) |
| Windows Security Posture + PE32/32+ & YARA + Quarantine | `diagnostics.js`, `extendedScanner.js`, `peAnalyzer.js`, `ScanFlow.tsx` | `tests/peAnalyzer_security.test.js` (4/4), `tests/extendedSecurityAndTools.test.js` (5/5) |
| Email `.eml` Analyzer & Extension Loopback Bridge | `emailThreatEngine.js`, `emailStorage.js`, `extensionBridge.js`, `extension/*` | `tests/emailThreatEngine.test.js` (14/14), `tests/extension_heuristics.test.js` (6/6), `tests/extension_bridge_security.test.js` (4/4) |
| Versioned SQLite `v1`–`v4`, Hash-Chained Audit & `.csbackup` | `persistenceStore.js`, `SettingsFlow.tsx` | `tests/persistenceStore.test.js` (4/4 incl. tamper break detection), `electron_e2e_prompt7.js` |
| Multi-Device LAN Fleet + Zero-Dep Companion Agent | `fleetManager.js`, `tlsManager.js`, `agent/cybershield-agent.js`, `DevicesView.tsx` | `tests/fleetManager.test.js` (7/7), `tests/fleet_e2e.test.js`, `tests/fleet_diagnostics.test.js` |
| Attended Remote Support Consent Gate, Lockout, Chunked File Codec & TLS | `remoteSupportManager.js`, `coworkProtocol.js`, `tlsManager.js`, `RemoteSupportView.tsx` | `tests/remoteSupportManager.test.js` (5/5), `tests/remoteSupport_prompt2.test.js` (5/5) |
| Enforced Bounded Compute Pool & Credits Ledger | `computePoolManager.js`, `computeWorkerThread.js`, `ComputePoolView.tsx` | `tests/computePoolManager.test.js` (5/5), `tests/computePool_prompt3.test.js` (6/6) |
| Scheduled Scanner & Retention Pruning (`VACUUM`) | `schedulerManager.js`, `persistenceStore.js` | `tests/remediation_scheduler_prompt4.test.js` (5/5) |
| Alert Correlation Engine (7 Rules), Local GeoIP, Agent Parity | `alertEngine.js`, `systemAdminTools.js`, `agent/cybershield-agent.js` | `tests/features_perf_prompt6.test.js` (all 7 rules, HMAC webhook, binary GeoIP, Linux parity) |
| Keyless HIBP k-Anonymity Range Check + Offline AI Explainer | `securityTools.js`, `scripts/verify-live-services.js` | Live verified (`prefixSent=5BAA6, count=52373976`) |
| Hash-Locked CSP, Sandbox, Zod IPC, All 12 Views + Subtabs Render | `main.js`, `ipcValidation.js`, `scripts/generate_csp_hashes.js`, `AppShell.tsx` | `tests/security_hardening_prompt5.test.js` (5/5), `tests/electron_e2e_prompt7.js` (0 errors, 0 `<pre>`, 0 blank pages), `tsc`, `lint`, `build` |

### 5.2 Table 2 — Partially Implemented / Needs Live Manual or External Verification

| Feature | What Is Built in Code | What Remains Untested Live / Manual |
| --- | --- | --- |
| **Windows Installer Signing & Auto-Update** (`Flaw #12`) | Env-driven signing hooks (`CSC_LINK`), `docs/SIGNING.md`, `scripts/release_verify.js`, `SHA256SUMS.txt`, safe `updateManager.js` lock | Installer (`CyberShield Setup 1.0.0.exe`) is **`NotSigned`**; requires EV/OV or Azure Trusted Signing certificate to remove SmartScreen warning and enable auto-updates. |
| **Internet WebRTC NAT Traversal** (`Flaw #6`) | Configurable STUN/TURN UI, `safeStorage` TURN credential storage, `docs/TURN_SETUP.md` | Automated tests run over localhost; requires self-hosted **`coturn`** VM to verify internet relay across symmetric NATs (`docs/MULTI_PC_TEST.md`). |
| **Multi-PC LAN Screen Share & Control** | Complete WebRTC signaling, `desktopCapturer`, Win32 `SendInput`, 16 KB chunked transfer, live `getStats()` | Tested programmatically/over single host; requires two physical PCs on a LAN to verify live video streaming and dual-machine mouse/key control. |
| **UAC IP Firewall Blocking (`netsh`) & `Kill Process`** (`Flaw #8`) | `remediationManager.js` elevated `netsh` execution + `taskkill` + PID reuse guard + Consent UI + Undo | Unit tests mock `execFile`/UAC (`remediation_scheduler_prompt4.test.js`); live Windows UAC Approve/Deny prompt behavior requires manual OS check (`docs/MANUAL_STEPS.md`). |
| **Windows Event Viewer `Security` Log, Startup Toggle & Live `winget`** | `systemAdminTools.js` PowerShell Event Log query, HKCU startup registry swap, `winget` parser & runner | Verified with unit mocks (`features_perf_prompt6.test.js`); live `Security` log requires Admin/Event Log Readers, and `winget upgrade` requires manual run on a machine with outdated apps. |
| **VirusTotal v3, Gemini/OpenAI, Telegram, SMTP Channels** | Real HTTPS clients + pure-Node TLS/STARTTLS SMTP socket implementation + Settings `"Send Test"` buttons | Tested against loopback mock servers/stubs because API keys (`VIRUSTOTAL_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, SMTP/Telegram tokens) were unset (`verify-live-services.js`). |
| **Weekly A4 PDF `printToPDF` Render** | `reportGenerator.js` offscreen Electron `BrowserWindow.printToPDF()` + scheduler hook | Unit test verified HTML generation via mocked PDF writer; live Chromium PDF spooler inside packaged Electron remains manual-click verified. |
| **`npm audit` Dependency Scan** | `docs/sbom.cdx.json` (945 CycloneDX components generated cleanly) | `npm audit --json` timed out after 30s in this shell environment; advisory status was not obtained live during this handoff audit. |

### 5.3 Table 3 — Fake / Demo / Placeholder / TODO Code Scan Results

Fresh search executed across `src/`, `backend/`, `agent/`, `extension/`, `main.js`, and `preload.js`:

| Pattern Searched | Matches Found | Exact File / Line | Honest Classification |
| --- | --- | --- | --- |
| `<pre>` raw JSON dumps (`src/`) | `0` | — | **Clean** (all structured trees use `StructuredDataTree.tsx`) |
| `Math.random` / `TODO` / `FIXME` | `0` | — | **Clean** |
| `\b(simulate\|simulated\|mock\|mocked\|fake\|demo)\b` | `2` | `src/app/page.tsx:77` (*"Zero simulated telemetry or fallback mock data..."*)<br>`backend/emailThreatEngine.js:763` (*"...behind a fake brand name."*) | **Benign UI/Prose** (0 fake features) |
| `placeholder` (all matches: `75`) | `75` | `58` standard React `<input placeholder=...>` / `searchPlaceholder` props; `3` TypeScript prop types in `DataTable.tsx` (`:21,41,143`); `14` internal worker map variable `placeholderEntry` in `backend/computePoolManager.js` (`:660–795`) | **Benign UI/Code** (0 stubbed data) |

### 5.4 Table 4 — Intentionally Skipped / Unavailable Features

| Feature | Decision | Exact Technical Reason |
| --- | --- | --- |
| **Offline Local Argon2id Password Vault** | **Skipped** (`vault:getCapability` reports unavailable in UI) | Bundled Electron Node (`v24.21.0`) throws `ERR_CRYPTO_ARGON2_NOT_SUPPORTED` on `crypto.argon2Sync('argon2id', ...)`, and Windows lacks MSVC build tools to compile native `argon2`. Password breach checking stays keyless via HIBP k-anonymity. |
| **GPU Compute Acceleration (`CUDA`/`ROCm`/`OpenCL`)** | **Unavailable (Honest UI State)** | Host bundles Node `worker_threads` (CPU only); no native GPU compute worker bindings ship with Electron. |
| **Multi-User RBAC / Cloud Admin Console** | **Removed (`Prompt 5`)** | Purged fake client-side `/admin` RBAC switching & legacy SaaS server routes; CyberShield 1.0.0 is an authenticated single-owner local workstation. |
| **Unattended Shell Execution on Remote Devices** | **Prohibited by Design** | Fleet receiver accepts strictly `COLLECT_SYSTEM_DIAGNOSTICS`; zero arbitrary remote shell/command execution exists. |
| **Silent Auto-Updates on Unsigned Installer** | **Locked (`updateManager.js`)** | Disabled whenever `Authenticode !== Valid` to avoid serving unverified unsigned binaries. |

---

## Section 6: Pending Tasks, Risks & Recommended Next Roadmap (`v1.1.0`)

### Prioritized Release & Manual Verification Checklist
1. **[High — Distribution] Commercial Code Signing (`Flaw #12`)**: Provision an EV/OV Authenticode certificate or Azure Trusted Signing account, configure `CSC_LINK`/`CSC_KEY_PASSWORD`, run `npm run dist:release`, verify `Authenticode=Valid` on `CyberShield Setup 1.0.0.exe`, and enable signed auto-updates.
2. **[High — Network QA] Physical 2-PC + `coturn` Validation (`Flaw #6`)**: Execute every row in `docs/MULTI_PC_TEST.md` across two separate physical PCs (LAN direct + hosted `coturn` VM on symmetric NAT).
3. **[Medium — OS Live QA] Live UAC Firewall, Event Viewer & Live Keys**: Test UAC Approve/Deny `netsh` rules (`docs/MANUAL_STEPS.md`), `winget upgrade`, and run `node scripts/verify-live-services.js` with real `VIRUSTOTAL_API_KEY` and `GEMINI_API_KEY`.
4. **[Medium — Hygiene] Dependency & Audit Cleanup**: Run `npm audit` on an open npm registry connection to inspect advisories, remove unused legacy packages from `package.json` (`ioredis`, `@tanstack/react-query`, `axios`, `react-hook-form`, `@google/genai`, `lottie-react`, `react-markdown`, `tsx`) and obsolete `"start"` / `"gateway"` scripts, and remove stale open IDE tabs pointing to already-deleted legacy paths.
5. **[Low — Optional Windows CA Fix] Investigate SChannel Root Store (`SEC_E_UNTRUSTED_ROOT`)**: Check local Windows root store certificates or configure `git config --global http.sslBackend openssl` so standard Git commands work cleanly against GitHub without SChannel errors.

### Recommended Next `v1.1.0` Feature Upgrades
- Enable Electron auto-update download verification once a commercial signing certificate is provisioned.
- Implement native Windows code/registry ETW or Sysmon event stream ingestion (via read-only `Get-WinEvent` Sysmon channel support) for deeper process-creation lineage.
- Add optional multi-language localization (`i18n`) and accessibility high-contrast preset refinement across `DataTable` and `ThreatGraphView`.
