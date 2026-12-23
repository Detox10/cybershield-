# Changelog

All notable changes to CyberShield are documented in this file following [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.1.0] - 2026-12-15

### Added
- **Cross-Network Attended Remote Support (`relay/`, `backend/supportSignaling.js`, `backend/inviteToken.js`, `backend/supportChannelBinding.js`, `backend/supportNetworkPolicy.js`)**:
  - Added stateless Cloudflare Worker + Durable Object WebSocket Hibernation signaling relay (`relay/worker.ts`, `relay/room.ts`, `relay/wrangler.toml`) and identical Node.js `ws` relay adapter (`relay/node-server.js`, `docs/RELAY_DEPLOY.md`) with bounded 10-minute room TTL, burn-after-3 failed joins, `16 KB` frame cap, and membership-gated TURN credential brokering.
  - Added compact RFC 4648 Base32 invite tokens (`cybershield://join#<token>` keeping secret `k` strictly in the URL fragment, plus offline ISO/IEC 18004 SVG QR codes via `src/lib/qrCodeSvg.ts` and 9-digit voice-dictation room codes).
  - Implemented ephemeral Ed25519 + DTLS-fingerprint channel binding (`HELLO` / `HELLO_AUTH` over pre-approval data-only DTLS) with 20-bit 6-digit SAS derivation, scam safety interstitial + `"Self-reported name — not verified"` identity warnings, and negotiated DataChannel topology (`0:ctl`, `1:ptr`, `2:inp`, `3+:xfer-*`).
  - Added WebRTC IP leak protection (`default_public_interface_only` / `disable_non_proxied_udp`), persistent Relay Kill Switch / BYO Relay / Privacy Mode Settings (`supportNetworkPolicy.js`), and plain-language ICE connection path classifier.
- **Native-Free Low-Latency Windows Input (`native/input-helper/`, `backend/inputBridge.js`, `src/lib/supportInputProtocol.ts`)**:
  - Replaced legacy per-event PowerShell `SendInput` spawns with a persistent stdio C# .NET Framework helper (`cs-input-helper.exe`, built cleanly via built-in `csc.exe` with `PerMonitorV2` DPI manifest, zero MSVC/`node-gyp`), fail-closed SHA-256 verification (`out/cs-input-helper.hash.json`), `60 Hz` mouse coalescing, `500 ms` heartbeat watchdog, rolling rate-cap auto-revoke, and `C1`/`C5` defenses (`inputLock`, CyberShield window target blocking, `--exclude-pid`, monotonic `controlEpoch`, synchronous `relall` flush, and live UIPI / secure-desktop pause banners).
- **Resilient Support UX & Collaboration (`src/lib/supportStreamController.ts`, `src/lib/supportReconnectController.ts`, `backend/recipientPillManager.js`, `src/lib/supportCollabTools.ts`)**:
  - Added `contentHint="detail"` video presets (`Sharp Text`, `Balanced`, `Smooth Motion`) with real `getStats()` hysteresis adaptation.
  - Added automatic ICE restart + bounded `resumeToken` signaling recovery with DTLS fingerprint continuity guard.
  - Added hardened always-on-top floating Recipient Control Pill (`BrowserWindow` with `setContentProtection(true)`, `sandbox: true`, isolated `preload_pill.js`, `C1` click exclusion, one-click Pause/Stop).
  - Added explicit one-way **Send Clipboard** (`<= 16,384` chars over `0:ctl`, confirmation banner before write, redacted SHA-256 prefix audit) and View-Only **Helper Laser Pointer** over `1:ptr` (`<= 30 Hz`, `1500 ms` auto-fade).
- **Peer Cross-Witness Audit Digests & Packaging Gate (`phase5.1`, `scripts/release_verify.js`)**:
  - Added Ed25519 `AUDIT_WITNESS` signing & verification against channel-bound `session.peerPub`, logged to anchored `remote_support_audit`, displayed via **"Cross-Witnessed"** badges, and embedded in exported JSON/PDF session receipts (`backend/reportGenerator.js`).
  - Added `@electron/fuses` `afterPack` hardening, `safer` `scrypt` (`N=131072`) `.csbackup v2`, `safeStorage`-encrypted `lan-key.enc` and `audit_anchor.enc` tail-truncation detection, `cybershield://` single-instance deep-link handler, Public Wi-Fi refusal + RFC 1918 LAN Fleet binding, Labs gate for Compute Pool, GitHub Actions CI (`windows-latest`), and `node scripts/release_verify.js --packaged`.
- **Day-to-Day Desktop Usability Fixes**:
  - Fixed Electron 44 sandboxed File Scanner file picking & drag-and-drop using `webUtils.getPathForFile(file)` (`preload.js`) + native `system:selectFile` dialog (`main.js`, `ScanFlow.tsx`).
  - Added 1-click Extension Bridge token copy card in `EmailSecurityFlow.tsx` paired with a live Desktop Bridge token input in `extension/popup.html` & `extension/popup.js`.
  - Fixed `OnboardingWizard.tsx` Resource Governor options (`LOW_RESOURCE` | `BALANCED` | `NORMAL`), added built-in public starter CIDRs (`backend/data/starter-geoip.csv`) loaded when no custom GeoIP CSV is configured, and added allowlisted **Defender Quick Scan** + **Update Definitions** triggers in `backend/diagnostics.js` & `DeviceDiagnosticsFlow.tsx`.

### Notes on Physical Manual QA
- Physical 2-PC cross-network/TURN, mixed-DPI multi-monitor UAC/SendInput, and Phase 4–5 desktop checklists are documented in [docs/MULTI_PC_TEST.md](docs/MULTI_PC_TEST.md), [docs/INPUT_QA_GUIDE.md](docs/INPUT_QA_GUIDE.md), and [docs/PHASE4_QA_GUIDE.md](docs/PHASE4_QA_GUIDE.md) (`PENDING MANUAL VERIFICATION` until executed on physical hardware).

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
