# Changelog

All notable changes to CyberShield are documented in this file following [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0] - 2026-12-12

### Added
- **Versioned SQLite Persistence & Hash-Chained Audit (`v1`–`v4`)**: Persisted compute jobs, credit ledger, remote support sessions & audits, incidents, notes, stage history, device tags, graph views, scheduled scans, retention history, allowlists, blocked senders, remediation actions, correlated alerts, and settings in `%APPDATA%\cybershield\cybershield.db`. Added `Settings -> Verify audit log integrity`, encrypted `.csbackup` (`v1: scrypt N=16384` in `1.0.0`, upgraded to `v2: scrypt N=131072, r=8, p=1` + `AES-256-GCM` AAD in `1.1`), and `"Delete all my data"`.
- **Alert Correlation Engine & Notification Channels (`backend/alertEngine.js`)**: 7 correlation rules (`NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, `LARGE_OUTBOUND_TRANSFER`), inline Notification Center Ack/Snooze/Clear, plus real Desktop Toast, HMAC-SHA256 Webhook, Telegram Bot API, and pure-Node TLS/STARTTLS SMTP dispatch.
- **System Admin Tools & Offline GeoIP (`backend/systemAdminTools.js`)**: Windows Event Log inspector, consent-gated HKCU Startup & Scheduled Task manager, Windows `winget` update scanner/upgrader, enhanced `LISTENING`/`ESTABLISHED` socket monitor, and binary-search Offline GeoIP CSV lookup.
- **Attended Remote Support & LAN TLS Pinning (`backend/remoteSupportManager.js`, `backend/tlsManager.js`)**: Self-signed LAN HTTPS `:18495` with SHA-256 certificate pinning, chunked SHA-256-verified `RTCDataChannel` file transfer with recipient consent + PE/quarantine integration, pre-capture Privacy Mask, optional consented Remote Control (`user32.dll` `SendInput`), Connection Diagnostics, `coturn` guide, and PDF session audit export.
- **Enforced Bounded Compute Pool (`backend/computePoolManager.js`, `backend/computeWorkerThread.js`)**: Default-`OFF` `worker_threads` worker enforcing AC power, host idle time, V8 `maxRamMb` heap limits, token-bucket bandwidth cap, time-of-day window, and CPU-seconds Credit Ledger.
- **Background Scheduler, Retention Pruning & Consent Remediation (`backend/schedulerManager.js`, `backend/remediationManager.js`)**: Catch-up scheduled folder scans, daily SQLite pruning + `VACUUM`, UAC-delegated `netsh` IP block/unblock, safe PID-reuse-checked process termination, and automated/manual 7-day A4 PDF reports (`backend/reportGenerator.js`).
- **Global UX & Performance (`AppShell.tsx`, `backend/psQueue.js`, `docs/PERFORMANCE.md`)**: `next/dynamic` lazy routes (`-74.2%` initial page JS chunk), window-hidden polling pause (`-92.3%` minimized idle CPU), PowerShell `maxConcurrent = 2` semaphore + TTL cache, `Ctrl+K` global search, `?`/`Ctrl+/` shortcuts dialog, CSV/JSON/PDF exports, and cross-platform Companion Agent parity (`docs/AGENT_PARITY.md`).
- **E2E, Live Verification & Architecture Docs**: Added `tests/electron_e2e_prompt7.js`, `scripts/verify-live-services.js`, `docs/ARCHITECTURE.md`, `docs/THREAT_MODEL.md`, `docs/MULTI_PC_TEST.md`, and `docs/USER_GUIDE.md`.

### Changed & Security Hardened
- Locked Electron renderer down with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, non-`app://-/` navigation block, hash-based `script-src` CSP (`out/csp-hashes.json`, zero `'unsafe-inline'` in `script-src`), Zod IPC validation, CSPRNG `.mailbox_fallback.key`, extension DOM XSS fixes, and CORS allowlisting.
- Purged 119 dead/simulated files (`/admin`, CRM/mobile views, fake Attack/Sandbox modals, legacy Tauri scaffold & Express/Next API routes) and removed remaining demo switches.
