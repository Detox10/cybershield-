<div align="center">

<a href="https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe">
  <img src="docs/assets/cybershield-hero-3d.svg" alt="CyberShield 1.1.0 — Frosted Glassmorphism Endpoint Security OS" width="100%" />
</a>

<br />
<br />

<p align="center">
  <a href="https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe"><img src="https://img.shields.io/badge/Download-CyberShield_1.1.0_Setup.exe-2F5BFF?style=for-the-badge&logo=windows11&logoColor=white" alt="1-Click Windows Download" /></a>
  <a href="https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5"><img src="https://img.shields.io/badge/Release-v1.1.0--rc5-0EA5E9?style=for-the-badge&logo=github" alt="Release v1.1.0-rc5" /></a>
  <a href="#verification-status"><img src="https://img.shields.io/badge/Unit_Suites-45%2F45_Passing-10B981?style=for-the-badge&logo=checkmarx&logoColor=white" alt="45/45 Unit Suites Passing" /></a>
  <a href="#core-engine-workings"><img src="https://img.shields.io/badge/Electron_Fuses-7%2F7_Locked-0F172A?style=for-the-badge&logo=electron&logoColor=9FEAF9" alt="7/7 Electron Fuses Locked" /></a>
  <a href="#contributor-hub--open-roadmap"><img src="https://img.shields.io/badge/Contributors-Welcome-7C3AED?style=for-the-badge&logo=opensourceinitiative&logoColor=white" alt="Contributors Welcome" /></a>
</p>

<p align="center">
  <a href="#1-click-download--install"><strong>Download &amp; Install</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#core-engine-workings"><strong>Core Engines</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#interactive-workspace-guide"><strong>Workspace Guide</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#architecture--module-map"><strong>Architecture</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#contributor-hub--open-roadmap"><strong>Contributor Hub</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#remaining-work--open-roadmap"><strong>Open Roadmap</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#documentation-index"><strong>Docs</strong></a>
</p>

</div>

---

**CyberShield 1.1.0** is an **offline-first Windows endpoint security console, cross-network attended remote support tool, and bounded local compute workstation** built with Electron 44, Next.js 14 (static export), SQLite/Prisma, and a zero-dependency C# `.NET Framework` input helper. Every telemetry reading, PE header inspection, email authentication check, firewall rule, and remote support handshake is backed by real OS instrumentation and tamper-evident SHA-256 hash chains — **zero simulated dashboards, zero mock numbers, zero MSVC build dependencies**.

---

## 1-Click Download & Install

| Package | Direct Download | Target Platform | Verification (`SHA-256`) |
| :--- | :--- | :--- | :--- |
| **Windows Desktop Installer** | [**Download `CyberShield.Setup.1.1.0.exe`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe) | Windows 10 / 11 (x64) | `c679111419f2542453a33613c4b7513fd3fd568dd4fd46cfb4dbbf0febb7edb0` |
| **Browser Phishing Guard** | [**Download `cybershield-extension.zip`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/cybershield-extension.zip) | Chrome / Edge (MV3) | `75330b22be8c1fe2fdb10888a272263a39e058ed4d558e484c50beb3695643e9` |
| **Release Checksums** | [**View `SHA256SUMS.txt`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/SHA256SUMS.txt) | All Release Assets | Published alongside [v1.1.0-rc5 Release](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5) |

> [!NOTE]
> **Windows SmartScreen Notice:** Release `v1.1.0-rc5` uses an unsigned NSIS installer until a public EV/OV Authenticode certificate is provisioned (see [Signing Guide](docs/SIGNING.md)). Click **More info &rarr; Run anyway** after verifying the `SHA-256` checksum below.

<details open>
<summary><strong>Interactive Setup Checklist &mdash; Up and Running in 90 Seconds</strong></summary>

1. **Verify &amp; Run the Installer (Optional SHA-256 Check)**
   ```powershell
   Get-FileHash "$env:USERPROFILE\Downloads\CyberShield.Setup.1.1.0.exe" -Algorithm SHA256
   ```
   Confirm the hash matches `c679111419f2542453a33613c4b7513fd3fd568dd4fd46cfb4dbbf0febb7edb0`, then run `CyberShield.Setup.1.1.0.exe`.
2. **Choose Your Resource Profile**
   The first-run wizard lets you select `LOW_RESOURCE`, `BALANCED`, or `NORMAL` (`ResourceGovernor`) to cap CPU polling frequency and memory footprint automatically.
3. **Connect the Chrome / Edge Phishing Extension**
   - Extract `cybershield-extension.zip` and load it unpacked via `chrome://extensions` (enable **Developer mode** &rarr; **Load unpacked**).
   - Open CyberShield &rarr; **Email Security**, click **Copy Bridge Token**, paste it into the extension popup, and click **Save &amp; Test**.
4. **Build From Source (Developers &amp; Contributors)**
   ```powershell
   git clone https://github.com/Detox10/cybershield-.git
   cd cybershield-
   npm ci
   npm run build
   npm run test:unit
   npx electron .
   ```

</details>

---

## Core Engine Workings

<div align="center">
  <img src="docs/assets/cybershield-pipeline-3d.svg" alt="CyberShield Core Engines — Telemetry, Threat Inspection, Zero-Trust Remote Support, and Tamper-Evident Audit" width="100%" />
</div>

<br />

Click any subsystem below to inspect its exact implementation mechanics, OS interfaces, and security invariants:

<details>
<summary><strong>1. Real-Time Telemetry, Diagnostics &amp; 7-Rule Alert Correlation</strong></summary>

- **Telemetry Engine ([`backend/telemetry.js`](backend/telemetry.js)):** Collects live CPU, RAM, disk, network RX/TX rates, and top processes on a bounded timer throttled by `ResourceGovernor` (`backend/resourceGovernor.js`). When the desktop window is minimized or hidden, background polling pauses cleanly (`-92.3%` minimized CPU, recorded in [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)).
- **Command Serialization Queue ([`backend/psQueue.js`](backend/psQueue.js)):** Serializes Windows PowerShell queries through a `maxConcurrent = 2` semaphore with short TTL caching so heavy diagnostics never spawn concurrent shell storms.
- **Host Inspector &amp; Remediation Actions ([`backend/diagnostics.js`](backend/diagnostics.js), [`backend/systemAdminTools.js`](backend/systemAdminTools.js)):** Inspects Windows Defender status, Firewall profiles, Secure Boot, S.M.A.R.T. disk health, Windows Event Logs, `winget` package updates, `LISTENING`/`ESTABLISHED` sockets mapped via binary-search Offline GeoIP CSV (`backend/data/starter-geoip.csv` built in), plus consent-gated HKCU Startup, Scheduled Task, Defender Quick Scan, and Definition Update actions.
- **Alert Correlation Engine ([`backend/alertEngine.js`](backend/alertEngine.js)):** Evaluates 7 correlation rules (`NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, `LARGE_OUTBOUND_TRANSFER`), persists alert Ack/Snooze/Clear state in SQLite, and dispatches Desktop Toast, HMAC-SHA256 Webhook, Telegram Bot API, or pure-Node TLS/STARTTLS SMTP notifications.

</details>

<details>
<summary><strong>2. Streaming File/PE Scanner, Email Analyzer &amp; Loopback Extension Bridge</strong></summary>

- **PE32/PE32+ &amp; Authenticode Analyzer ([`backend/peAnalyzer.js`](backend/peAnalyzer.js), [`backend/extendedScanner.js`](backend/extendedScanner.js)):** Computes streaming SHA-256 hashes (using `webUtils.getPathForFile` in `preload.js` plus native `system:selectFile` dialogs), inspects PE COFF sections for anomalous `W+X` permissions and high Shannon entropy, queries Windows Authenticode publisher trust, integrates optional VirusTotal API lookups (stored via Electron `safeStorage`), and logs quarantine actions.
- **Local RFC 5322 Email Engine ([`backend/emailThreatEngine.js`](backend/emailThreatEngine.js), [`backend/mailboxManager.js`](backend/mailboxManager.js)):** Parses `.eml` messages locally using `mailparser` — validating SPF/DKIM/DMARC headers, flagging brand lookalikes, checking attachment magic bytes &amp; SHA-256 digests, and syncing OAuth mailboxes encrypted with a CSPRNG per-install key.
- **Hardened Loopback Extension Bridge ([`backend/extensionBridge.js`](backend/extensionBridge.js)):** Listens strictly on `127.0.0.1:18492`, rejects invalid `Host` headers against DNS rebinding (`403 Forbidden`), requires valid `chrome-extension://` / `edge-extension://` `Origin` headers, authenticates requests via a per-install Bearer token, and sanitizes extension DOM rendering without `innerHTML`.

</details>

<details>
<summary><strong>3. Zero-Trust Remote Support, Channel Binding &amp; Native C# Input Helper</strong></summary>

- **Stateless Untrusted Signaling Relay ([`relay/`](relay/worker.ts)):** Implemented twice with protocol parity — as a Cloudflare Worker + Durable Object WebSocket Hibernation relay (`relay/room.ts`) and as a Node.js `ws` adapter (`relay/node-server.js`). Enforces `10`-minute room TTL, burn-after-3 failed joins, `16 KB` payload cap, membership-gated TURN credential brokering (`POST /v1/turn`), and zero visibility into invite secret `k`.
- **Base32 Invites &amp; Channel Binding ([`backend/inviteToken.js`](backend/inviteToken.js), [`backend/supportChannelBinding.js`](backend/supportChannelBinding.js)):** Encodes compact RFC 4648 Base32 invite tokens inside `cybershield://join#<token>` URL fragments (never sent to HTTP servers) plus offline ISO/IEC 18004 SVG QR codes (`src/lib/qrCodeSvg.ts`) and 9-digit dictation codes. Ephemeral Ed25519 keys bind both peers' SDP DTLS SHA-256 fingerprints (`HELLO` / `HELLO_AUTH`) and derive a 20-bit 6-digit SAS for voice verification.
- **Scam Interstitial, IP Leak Guard &amp; Floating Recipient Pill ([`backend/remoteSupportManager.js`](backend/remoteSupportManager.js), [`backend/supportNetworkPolicy.js`](backend/supportNetworkPolicy.js), [`backend/recipientPillManager.js`](backend/recipientPillManager.js)):** Requires non-sticky scam acknowledgment before invite creation or approval, marks helper names `"Self-reported name — not verified"`, locks `webContents.setWebRTCIPHandlingPolicy` (`default_public_interface_only` / `disable_non_proxied_udp`), enforces `setContentProtection(true)` on every `BrowserWindow`, and spawns an always-on-top sandboxed **Recipient Control Pill** with 1-click **Pause Control** / **Stop Sharing**.
- **Native-Free C# Input Helper ([`native/input-helper/Program.cs`](native/input-helper/Program.cs), [`backend/inputBridge.js`](backend/inputBridge.js)):** Compiled via built-in `.NET Framework 4` `csc.exe` with `PerMonitorV2` DPI awareness — zero MSVC or `node-gyp`. Main process verifies `cs-input-helper.exe` against `out/cs-input-helper.hash.json` (`SHA-256`) before spawn, coalesces pointer moves at `60 Hz`, enforces `500 ms` heartbeats, blocks clicks over any CyberShield window (`inputLock` / `C1`), increments monotonic `controlEpoch` on revoke (`C5`), and executes synchronous `relall` key/button release on pause or disconnect.
- **Adaptive Stream, Auto-Reconnect &amp; Collaboration ([`src/lib/supportStreamController.ts`](src/lib/supportStreamController.ts), [`src/lib/supportReconnectController.ts`](src/lib/supportReconnectController.ts), [`src/lib/supportCollabTools.ts`](src/lib/supportCollabTools.ts)):** Drives `contentHint="detail"` presets (`Sharp Text`, `Balanced`, `Smooth Motion`) via live `getStats()` hysteresis, recovers dropped relay sockets with `resumeToken` + DTLS fingerprint continuity checks, supports view-only Helper **Laser Pointer** (`1:ptr`, `&le; 30 Hz`), explicit confirmation-gated **Send Clipboard** (`&le; 16 KB` over `0:ctl`), SHA-256 chunked file transfer, and Ed25519 **Cross-Witnessed** session receipts (`AUDIT_WITNESS`).

</details>

<details>
<summary><strong>4. SQLite WAL Persistence, Tamper-Evident Audit Anchoring, Remediation &amp; Labs Compute</strong></summary>

- **Single-Writer SQLite WAL + Head Anchoring ([`backend/db.js`](backend/db.js), [`backend/persistenceStore.js`](backend/persistenceStore.js), [`backend/auditAnchorStore.js`](backend/auditAnchorStore.js)):** Runs `%APPDATA%\cybershield\cybershield.db` with `connection_limit=1`, `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA synchronous=NORMAL`, and idle-only `VACUUM`. Every write to `policy_audit` or `remote_support_audit` hashes the previous row and updates an out-of-band `safeStorage`-encrypted head anchor (`audit_anchor.enc`) to detect tail truncation or rollback.
- **Encrypted `.csbackup v2` Archives:** Exports and restores operational history with `scrypt` (`N=131072`, `r=8`, `p=1`) + `AES-256-GCM` AAD authentication (retaining backwards-compatible `v1` `N=16384` restore).
- **Consent-Gated Remediation &amp; Scheduler ([`backend/remediationManager.js`](backend/remediationManager.js), [`backend/schedulerManager.js`](backend/schedulerManager.js), [`backend/reportGenerator.js`](backend/reportGenerator.js)):** Executes UAC-delegated `netsh` IP blocks, PID-reuse-checked process termination, allowlists, blocked senders, catch-up scheduled scans, daily retention pruning, and 7-day A4 PDF security reports.
- **Labs-Gated Compute Pool &amp; Hardened LAN Fleet ([`backend/computePoolManager.js`](backend/computePoolManager.js), [`backend/fleetManager.js`](backend/fleetManager.js)):** Compute Pool is hidden behind **Settings &rarr; Labs (Experimental)** by default and enforces AC power, idle delay, V8 heap limits, and time windows (`SHA256_BATCH_VERIFY` &amp; `ENTROPY_INDICATOR_SCAN` only; GPU explicitly reported unavailable). Fleet listener (`:18495`) refuses Public Wi-Fi profiles, binds strictly to private RFC 1918 interfaces, uses single-token `CSENROLL1` TLS-pinned enrollment, and shuts down automatically on idle timeout.

</details>

---

## Interactive Workspace Guide

Expand any functional group below to see how every screen works and which shortcuts save time:

<details>
<summary><strong>Monitoring &amp; Diagnostics Views (Overview, Threat Graph, Diagnostics, System Map)</strong></summary>

| Workspace | Core Actions Available | Backing Engines |
| :--- | :--- | :--- |
| **Overview** | Live Defender/Firewall/Secure Boot posture score, 60-sample CPU/RAM/Network charts, recent audit activity | `telemetry.js`, `diagnostics.js`, `persistenceStore.js` |
| **Threat Graph** | Draggable node-link topology of active processes, sockets, and email sensors with timeline scrubbing &amp; Alert Drawer | `telemetry.js`, `alertEngine.js`, `ThreatGraphView` |
| **Diagnostics** | 6 tabs: Posture &amp; Quick Fixes, Hardware &amp; SMART, HKCU Startup &amp; Tasks, Event Log, `winget` Updates, Network Monitor + Offline GeoIP | `diagnostics.js`, `systemAdminTools.js` |
| **System Map** | Live 8-node IPC latency &amp; subsystem health graph measuring real response state across SQLite, Telemetry, Governor, Email &amp; Bridge | `systemHealth.js`, `SystemIntelligenceMap.tsx` |

</details>

<details>
<summary><strong>Scanning, Phishing Defense &amp; Incident Remediation (File Scanner, Email Security, Incidents, Toolkit)</strong></summary>

| Workspace | Core Actions Available | Backing Engines |
| :--- | :--- | :--- |
| **File Scanner** | Drag-and-drop or browse files for SHA-256 + PE32/PE32+ `W+X` entropy + Authenticode checks, folder scans, Quarantine Vault, CSV/JSON export | `peAnalyzer.js`, `extendedScanner.js`, `preload.js` |
| **Email Security** | Analyze `.eml` files offline (SPF/DKIM/DMARC, brand lookalikes, attachment magic bytes), sync OAuth mailboxes, copy Extension Bridge token | `emailThreatEngine.js`, `mailboxManager.js`, `extensionBridge.js` |
| **Incidents** | Persistent Kanban (`New` &rarr; `Investigating` &rarr; `Contained` &rarr; `Resolved`), DataTable, `Block IP`, safe `Kill Process`, allowlists, Undo | `persistenceStore.js`, `remediationManager.js` |
| **Security Toolkit** | Wi-Fi/DNS audit, keyless HIBP k-anonymity breach check, Alert Explainer, 1-click 7-day A4 PDF report generator | `securityTools.js`, `reportGenerator.js` |

</details>

<details>
<summary><strong>Remote Support, Devices &amp; Settings (Remote Support, My Devices, Settings, Labs Compute Pool)</strong></summary>

| Workspace | Core Actions Available | Backing Engines |
| :--- | :--- | :--- |
| **Remote Support** | Create `cybershield://join#...` link, offline QR SVG, or 9-digit phone code; View-Only default, Control Pill, C# remote input, Laser Pointer, Send Clipboard, chunked file transfer, Cross-Witness receipts | `remoteSupportManager.js`, `supportSignaling.js`, `inputBridge.js`, `recipientPillManager.js` |
| **My Devices** | Opt-in `:18495` private-LAN Fleet Receiver (Public Wi-Fi blocked), `CSENROLL1` single-token pairing, `COLLECT_SYSTEM_DIAGNOSTICS`, instant token revocation | `fleetManager.js`, `tlsManager.js`, `agent/cybershield-agent.js` |
| **Settings** | Theme &amp; Resource Governor profiles, Relay Kill Switch / BYO Relay / Privacy Mode, `safeStorage` API keys, Notification Channels, `.csbackup v2`, Audit Integrity Verify, Labs Compute toggle | `persistenceStore.js`, `auditAnchorStore.js`, `supportNetworkPolicy.js`, `labsGate.js` |

</details>

<details>
<summary><strong>Global Keyboard Shortcuts</strong></summary>

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+K` / `Cmd+K` | Open **Global Command Palette** (jump across workspaces, alerts, incidents, scans, emails, devices, or quick triggers) |
| `Ctrl+/` or `?` | Open **Keyboard Shortcuts** reference dialog |
| `Esc` | Close active Command Palette, Alert Drawer, Notification Center, or modal |

</details>

---

## Architecture & Module Map

<div align="center">
  <img src="docs/assets/cybershield-architecture-3d.svg" alt="CyberShield 1.1.0 3D Isometric System Architecture" width="100%" />
</div>

<br />

```mermaid
sequenceDiagram
    autonumber
    participant H as Helper (Main + Renderer)
    participant R as Untrusted Relay (/v1/rooms)
    participant M as Recipient (Main + Renderer)
    participant I as cs-input-helper.exe (SendInput)

    M->>M: Check Scam Safety Interstitial & create Base32 token (k in #fragment)
    M->>R: POST /v1/rooms (zero k) + WS join (host)
    H->>H: Open cybershield://join#token or type 9-digit room code
    H->>R: WS join (guest) &rarr; exchange SDP offer/answer + ICE
    M->>H: DataChannel 0:ctl (pre-approval) HELLO + Ed25519(DTLS_FP, nonces)
    H->>M: HELLO_AUTH + Ed25519 + HMAC(k) or compute 6-digit SAS
    M->>M: User explicitly picks screen &rarr; clicks Approve View-Only
    M->>M: Spawn Recipient Pill + start video track (setContentProtection = true)
    opt Recipient enables Remote Input Control (monotonically incremented controlEpoch)
        H->>M: Pointer (1:ptr, 60 Hz coalesced) / Keys (2:inp, reliable)
        M->>I: Verify controlEpoch + block CyberShield window bounds &rarr; SendInput
    end
    H->>M: End session &rarr; Ed25519 Cross-Witness AUDIT_WITNESS receipt anchored to SQLite
```

<details>
<summary><strong>Complete Repository Module Inventory (Verified On Disk)</strong></summary>

| Layer | Key Files | Responsibility |
| :--- | :--- | :--- |
| **Desktop Shell** | [`main.js`](main.js), [`preload.js`](preload.js), [`preload_pill.js`](preload_pill.js) | Single-instance lock, `cybershield://` deep links, `app://-/` custom protocol + hash-locked CSP, `sandbox: true`, `validateSender` + Zod IPC gate, `webUtils.getPathForFile`, `setWebRTCIPHandlingPolicy` |
| **Security &amp; Audit** | [`backend/ipcValidation.js`](backend/ipcValidation.js), [`backend/windowSecurity.js`](backend/windowSecurity.js), [`backend/securityStore.js`](backend/securityStore.js), [`backend/auditAnchorStore.js`](backend/auditAnchorStore.js), [`backend/tlsManager.js`](backend/tlsManager.js) | Strict Zod IPC validation, `setContentProtection(true)` on every window, `safeStorage` key vault, out-of-band `audit_anchor.enc` chain-head protection, encrypted `lan-key.enc` |
| **Remote Support** | [`backend/remoteSupportManager.js`](backend/remoteSupportManager.js), [`backend/supportSignaling.js`](backend/supportSignaling.js), [`backend/inviteToken.js`](backend/inviteToken.js), [`backend/supportChannelBinding.js`](backend/supportChannelBinding.js), [`backend/supportNetworkPolicy.js`](backend/supportNetworkPolicy.js), [`backend/recipientPillManager.js`](backend/recipientPillManager.js), [`backend/inputBridge.js`](backend/inputBridge.js) | Cross-network room lifecycle, Base32 invites, Ed25519 + DTLS binding, 6-digit SAS, Cross-Witness receipts, IP policy enforcement, always-on-top Recipient Control Pill, `cs-input-helper.exe` supervisor |
| **Scanners &amp; Email** | [`backend/peAnalyzer.js`](backend/peAnalyzer.js), [`backend/extendedScanner.js`](backend/extendedScanner.js), [`backend/emailThreatEngine.js`](backend/emailThreatEngine.js), [`backend/mailboxManager.js`](backend/mailboxManager.js), [`backend/extensionBridge.js`](backend/extensionBridge.js), [`backend/systemHealth.js`](backend/systemHealth.js) | PE32/PE32+ section &amp; Authenticode analyzer, folder scanning, RFC 5322 phishing inspection, encrypted OAuth sync, DNS-rebinding-hardened `:18492` bridge, live subsystem probe |
| **Telemetry &amp; Ops** | [`backend/telemetry.js`](backend/telemetry.js), [`backend/diagnostics.js`](backend/diagnostics.js), [`backend/systemAdminTools.js`](backend/systemAdminTools.js), [`backend/alertEngine.js`](backend/alertEngine.js), [`backend/remediationManager.js`](backend/remediationManager.js), [`backend/schedulerManager.js`](backend/schedulerManager.js), [`backend/persistenceStore.js`](backend/persistenceStore.js), [`backend/reportGenerator.js`](backend/reportGenerator.js), [`backend/fleetManager.js`](backend/fleetManager.js), [`backend/computePoolManager.js`](backend/computePoolManager.js) | OS metrics, PowerShell queue (`psQueue.js`), 7-rule alert engine, UAC `netsh` &amp; safe process remediation, daily retention + `.csbackup v2`, PDF reports, private-LAN fleet manager, Labs Compute Pool |
| **Native Input Helper** | [`native/input-helper/Program.cs`](native/input-helper/Program.cs), `native/input-helper/app.manifest` | Pure C# `.NET Framework 4` stdio `SendInput` daemon compiled via `csc.exe` with `PerMonitorV2` DPI manifest, `--exclude-pid`, UIPI detection, and hash pinning |
| **Signaling Relay** | [`relay/worker.ts`](relay/worker.ts), `relay/room.ts`, [`relay/wrangler.toml`](relay/wrangler.toml), `relay/node-server.js` | Cloudflare Worker + Durable Object Hibernation relay and feature-identical Node.js `ws` self-hosted adapter + membership-gated TURN credential endpoint |
| **Extension &amp; Agent** | [`extension/manifest.json`](extension/manifest.json), [`agent/cybershield-agent.js`](agent/cybershield-agent.js) | Chromium MV3 webmail phishing overlay (`innerHTML`-free) and zero-dependency cross-platform companion agent (`CSENROLL1` single-token + TLS fingerprint pinning) |
| **Frontend (`src/`)** | `src/app/`, `src/components/cs2/`, `src/components/flows/`, `src/lib/` | Next.js 14 static export glassmorphism workspace, offline SVG QR encoder (`qrCodeSvg.ts`), v3 input router (`supportInputProtocol.ts`), adaptive stream &amp; reconnect controllers |

</details>

---

## Contributor Hub & Open Roadmap

<div align="center">
  <img src="docs/assets/cybershield-contributors-3d.svg" alt="CyberShield Contributor Hub — 5 Engineering Tracks" width="100%" />
</div>

<br />

> [!IMPORTANT]
> **Contributor Box &mdash; Looking for High-Impact Open-Source Builders!**
> Whether you specialize in **Electron / Win32 security**, **Cloudflare Workers &amp; WebRTC/TURN**, **Next.js / TypeScript UI**, **Chrome MV3 extensions**, or **cross-platform Node agents**, CyberShield keeps strict invariants so every contribution ships production-safe:
> - **Zero fake UI:** Never add `Math.random()`, mock data, or placeholder cards in shipped UI (`scripts/release_verify.js` fails builds automatically if found).
> - **Zero MSVC / `node-gyp`:** Keep native extensions out of `package.json`; use Node built-ins, pure JS/TS, or `.NET Framework` `csc.exe`.
> - **Strict Renderer &amp; IPC Boundaries:** Preserve `sandbox: true`, `contextIsolation: true`, hash-locked `script-src` CSP (`out/csp-hashes.json`), `setContentProtection(true)`, `validateSender(event)`, and Zod schemas (`backend/ipcValidation.js`).
> - **Audit Everything Sensitive:** Every OS mutation or consent state change must confirm explicitly with the user and write to `policy_audit` or `remote_support_audit`.

### Remaining Work & Open Roadmap

| Priority | Track | What Is Remaining | Where to Start |
| :--- | :--- | :--- | :--- |
| **P0** | **Code Signing &amp; SmartScreen** | Provision an EV/OV Authenticode certificate (or Azure Trusted Signing) and wire env vars in CI so `npm run dist:release` produces a SmartScreen-clean signed installer | [`docs/SIGNING.md`](docs/SIGNING.md), `scripts/release_verify.js` |
| **P0** | **Physical Hardware QA Execution** | Run the 3 real-hardware test checklists (2-PC cross-network TURN/NAT, mixed-DPI multi-monitor UAC `SendInput`, Phase 4 reconnect/pill/clipboard) and record outcomes | [`docs/MULTI_PC_TEST.md`](docs/MULTI_PC_TEST.md), [`docs/INPUT_QA_GUIDE.md`](docs/INPUT_QA_GUIDE.md), [`docs/PHASE4_QA_GUIDE.md`](docs/PHASE4_QA_GUIDE.md) |
| **P1** | **Production Relay &amp; TURN Hosting** | Deploy `relay/` onto a live Cloudflare Workers + Durable Objects domain with Cloudflare Calls TURN (or `coturn` HMAC secret) and document default hosted endpoints | [`relay/wrangler.toml`](relay/wrangler.toml), [`docs/RELAY_DEPLOY.md`](docs/RELAY_DEPLOY.md), [`docs/TURN_SETUP.md`](docs/TURN_SETUP.md) |
| **P1** | **Package &amp; Store Distribution** | Publish `CyberShield` manifest to `winget-pkgs` and submit the hardened MV3 `extension/` bundle to Chrome Web Store &amp; Edge Add-ons | [`extension/manifest.json`](extension/manifest.json), [`package.json`](package.json) |
| **P2** | **Cross-Platform Desktop Support** | Add macOS (`osascript` / Accessibility + DMG) and Linux (Wayland/X11 Portal + AppImage/deb) parity for Host Diagnostics, Remediation, and Remote Support input | [`docs/AGENT_PARITY.md`](docs/AGENT_PARITY.md), [`backend/inputBridge.js`](backend/inputBridge.js) |
| **P3** | **Labs Compute Network &amp; GPU Runtime** | Graduate Labs Compute Pool from local sandboxed runner to an authenticated coordinator protocol + optional sandboxed WebGPU / CUDA / OpenCL job runtime | [`backend/computePoolManager.js`](backend/computePoolManager.js), `backend/computeWorkerThread.js` |

<details>
<summary><strong>Contributor Workflow &amp; Automated Verification Gate Checklist</strong></summary>

1. Fork the repository and branch cleanly from `main` (`feat/<scope>` or `fix/<scope>`).
2. Add or update unit coverage inside `tests/*.test.js` alongside your code changes (`npm run test:unit` runs all suites deterministically).
3. Before opening a Pull Request, every gate below must pass locally on Windows:
   ```powershell
   npx tsc --noEmit
   npm run lint
   npm run build
   npm run test:unit
   node tests/electron_runtime_smoke.js
   node tests/electron_e2e_prompt7.js
   node scripts/release_verify.js --packaged   # when dist/win-unpacked exists
   ```
4. If you modify dependencies in `package.json`, regenerate the CycloneDX 1.5 SBOM:
   ```powershell
   npm run sbom
   ```

</details>

---

## Verification Status

| Check | Scope | Latest Verified Result |
| :--- | :--- | :--- |
| **Unit &amp; Integration Suites** | `npm run test:unit` (`tests/*.test.js`) | `45/45` suites passed (`phase5_releaseReadiness` verified on current `v1.1.0-rc5` state) |
| **Electron Runtime Smoke &amp; E2E** | `tests/electron_runtime_smoke.js` + `tests/electron_e2e_prompt7.js` | Zero uncaught exceptions, zero CSP violations, real SQLite/IPC persistence &amp; Labs gate verified |
| **Packaged Release Gate** | `scripts/release_verify.js --packaged` | `7/7` Electron fuses enabled/locked, `cs-input-helper.exe` SHA-256 verified, `0` native `.node` addons, `SHA256SUMS.txt` generated |
| **Static Security Invariants** | Repo-wide scan across `src/`, `backend/`, `extension/`, `agent/`, `main.js` | `0` `Math.random()`, `0` `.innerHTML` in app/extension/pill, `0` `TODO`/`FIXME`, `0` `'unsafe-inline'` in `script-src`, `0` PowerShell `SendInput` |

### Honest Release Boundaries

- **Unsigned Binary:** Windows installers are SHA-256 checksummed (`SHA256SUMS.txt`) and fuse-locked (`7/7`), not yet Authenticode-signed by a public CA.
- **Physical Multi-PC QA:** Automated two-peer relay, MITM rejection, reconnect, and DPI coordinate math suites pass against loopback/simulated displays; physical two-PC WAN/TURN and live UAC desktop elevation checklists remain [`PENDING MANUAL VERIFICATION`](docs/MULTI_PC_TEST.md).
- **Relay Hosting:** Users can self-host [`relay/`](relay/worker.ts) immediately on Cloudflare Workers + Durable Objects or Node.js (`docs/RELAY_DEPLOY.md`); no shared public production relay URL is hardcoded by default.
- **Platform Support:** Desktop app targets Windows 10/11 (x64); cross-platform fleet monitoring works on Windows, macOS, and Linux via [`agent/cybershield-agent.js`](agent/cybershield-agent.js).

---

## Documentation Index

| Guide | Purpose | Link |
| :--- | :--- | :--- |
| **User Guide** | Full feature walkthrough, shortcuts, and backup restore steps | [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) |
| **Architecture** | Process boundaries, IPC channels, SQLite schema, and signaling topology | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |
| **Threat Model** | Security boundaries, trust assumptions, `C1`–`C6` &amp; `H1`–`H13` controls | [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) |
| **Relay Deployment** | Cloudflare Workers + Durable Objects and Node `ws` operator guide | [`docs/RELAY_DEPLOY.md`](docs/RELAY_DEPLOY.md) |
| **TURN Server Setup** | Self-hosted `coturn` REST HMAC &amp; Cloudflare Calls TURN configuration | [`docs/TURN_SETUP.md`](docs/TURN_SETUP.md) |
| **Code Signing** | EV/OV Authenticode and Azure Trusted Signing pipeline setup | [`docs/SIGNING.md`](docs/SIGNING.md) |
| **Agent Parity Matrix** | Windows, macOS, and Linux telemetry &amp; diagnostics parity | [`docs/AGENT_PARITY.md`](docs/AGENT_PARITY.md) |
| **Performance Benchmarks** | Measured startup latency, bundle size reduction (`-74.2%`), idle CPU (`-92.3%`) | [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) |
| **Manual QA Checklists** | Multi-PC NAT/TURN, mixed-DPI SendInput, and Phase 4–5 desktop checklists | [`docs/MULTI_PC_TEST.md`](docs/MULTI_PC_TEST.md) &middot; [`docs/INPUT_QA_GUIDE.md`](docs/INPUT_QA_GUIDE.md) &middot; [`docs/PHASE4_QA_GUIDE.md`](docs/PHASE4_QA_GUIDE.md) |
| **QA Log &amp; Changelog** | Phase-by-phase verification log and full `1.0.0` / `1.1.0` changelog | [`docs/QA_LOG.md`](docs/QA_LOG.md) &middot; [`CHANGELOG.md`](CHANGELOG.md) |

---

<div align="center">

**Built offline-first in TypeScript, Electron, SQLite, and C# &mdash; PRs and security audits welcome.**

</div>
