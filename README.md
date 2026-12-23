<div align="center">

<img src="docs/assets/cybershield-hero-3d.svg" alt="CyberShield v1.1.0 — Animated 3D Endpoint Security & Zero-Trust Support" width="100%" />

<br /><br />

[![1-Click Installer](https://img.shields.io/badge/1--Click%20Download%20Installer-v1.1.0--rc5%20(Win%20x64)-10B981?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe)
[![All Release Assets](https://img.shields.io/badge/Release%20Files-%26%20Extension-2F5BFF?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5)
[![Unit Tests](https://img.shields.io/badge/Unit%20Tests-45%2F45%20Passing-10B981?style=for-the-badge&logo=checkmarx&logoColor=white)](#-testing--verification)
[![Security Fuses](https://img.shields.io/badge/Electron%20Fuses-7%2F7%20Armed-0EA5E9?style=for-the-badge&logo=electron&logoColor=white)](#-security-architecture)
[![Contributors Welcome](https://img.shields.io/badge/Contributors-Welcome-A78BFA?style=for-the-badge&logo=git&logoColor=white)](#-contributor-hub--open-roadmap)

<br />

<h3>Click Where You Want to Go</h3>

| 👤 For Everyday Users | 🤝 For Remote Helpers | 🧠 For Security Engineers | 💻 For Contributors |
| :---: | :---: | :---: | :---: |
| [**1-Click Download**](#-1-click-download--install) | [**Support Guide**](#-7--attended-cross-network-remote-support) | [**Core Engines**](#-core-engine-workings-how-it-works) | [**Contributor Box**](#-contributor-hub--open-roadmap) |
| [**Workspace How-To**](#-interactive-feature--how-to-guides) | [**Relay & TURN**](#-cross-network-remote-support) | [**3D Architecture**](#-3d-isometric-architecture) | [**Remaining Work**](#-remaining-work--open-bounties) |

</div>

---

> [!TIP]
> **New to CyberShield?** Download **[`CyberShield.Setup.1.1.0.exe`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe)** — one double-click installs and launches the desktop workstation with **zero Visual Studio / MSVC build tools**. All telemetry, Microsoft Defender/Firewall/Secure Boot checks, PE32/PE32+ file inspection, `.eml` phishing analysis, Offline GeoIP lookups, encrypted `.csbackup` snapshots, and same-Wi-Fi Remote Support run locally on your machine.

---

## ⚡ 1-Click Download & Install

| Package | Purpose | SHA-256 Checksum |
| :--- | :--- | :--- |
| [**`CyberShield.Setup.1.1.0.exe`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe) | 1-click Windows 10/11 (x64) NSIS Desktop Installer (`166 MB`) | `c679111419f2542453a33613c4b7513fd3fd568dd4fd46cfb4dbbf0febb7edb0` |
| [**`cybershield-extension.zip`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/cybershield-extension.zip) | Chrome / Edge Manifest V3 Gmail & Outlook Webmail Defense (`14.6 KB`) | `75330b22be8c1fe2fdb10888a272263a39e058ed4d558e484c50beb3695643e9` |
| [**`SHA256SUMS.txt`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/SHA256SUMS.txt) | Official release hash manifest on [GitHub Releases](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5) | — |

<details open>
<summary><b>🖱️ Interactive First-Run & Setup Checklist (Click to Expand / Collapse)</b></summary>

- [ ] **Step 1 — Install Desktop App:** Download [`CyberShield.Setup.1.1.0.exe`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe) and double-click to install. *(Because this build is currently unsigned, click **More info → Run anyway** if Windows SmartScreen prompts.)*
- [ ] **Step 2 — Complete 3-Step Onboarding Wizard:** Run the baseline Windows Defender + Firewall + UEFI Secure Boot check and choose your **Resource Governor** profile (`LOW RESOURCE` · `BALANCED` · `NORMAL`).
- [ ] **Step 3 *(Optional — Browser Phishing Shield)*:** Extract [`cybershield-extension.zip`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/cybershield-extension.zip), load unpacked in `chrome://extensions` or `edge://extensions`, then copy the token from **Email Security → Copy Token** into the extension popup's **Pair** box.
- [ ] **Step 4 *(Optional — Verify Download SHA-256)*:**
  ```powershell
  Get-FileHash "$env:USERPROFILE\Downloads\CyberShield.Setup.1.1.0.exe" -Algorithm SHA256
  ```

> **Desktop-Only Security Guard:** CyberShield strictly locks OS collectors and SQLite behind Electron IPC (`validateSender`). Opening `http://localhost:3000` in a normal browser intentionally renders a browser-only guard instead of an unauthenticated web dashboard.

</details>

---

## ⚙️ Core Engine Workings (How It Works)

<div align="center">
<img src="docs/assets/cybershield-pipeline-3d.svg" alt="CyberShield Four Deterministic Core Pipelines" width="100%" />
</div>

Click any subsystem below to inspect the real mechanics running under the hood:

<details>
<summary><b>📡 Pipeline 01 — Differential Telemetry, psQueue Semaphore & Resource Governor</b></summary>

- **Differential CPU & Memory Sampling ([`backend/telemetry.js`](backend/telemetry.js)):** Measures genuine idle vs. active OS CPU deltas across `os.cpus()` and physical RAM via `os.totalmem()`/`os.freemem()` — zero synthetic curves or `Math.random` noise.
- **PowerShell Concurrency Guard ([`backend/psQueue.js`](backend/psQueue.js)):** Caps host PowerShell inspection (`netstat`, SMART, Event Log, `winget`) at `maxConcurrent = 2` with short TTL response caches so CyberShield never spawns runaway shell spikes.
- **Window-Hidden Idle Suspension:** Automatically pauses background collectors when the main window is minimized or hidden (`window:visibility-changed`), cutting measured idle background CPU usage by **`92.3%`** ([`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)).
- **Hysteresis Resource Governor ([`backend/resourceGovernor.js`](backend/resourceGovernor.js)):** Adapts polling cadence across **`LOW_RESOURCE`**, **`BALANCED`**, and **`NORMAL`** profiles with `5%` recovery hysteresis to prevent rapid throttle oscillation.

</details>

<details>
<summary><b>🧬 Pipeline 02 — PE32/PE32+ Binary Inspector, YARA Signatures, Quarantine & Phishing Engine</b></summary>

- **Electron 44 Sandboxed File Path Resolution:** Uses Electron `webUtils.getPathForFile(file)` on drag-and-drop plus a native `validateSender`-guarded `system:selectFile` dialog so paths resolve safely without weakening `sandbox: true`.
- **Native PE Header & Entropy Analysis ([`backend/peAnalyzer.js`](backend/peAnalyzer.js)):** Parses DOS/PE COFF/Optional headers in pure JS without `node-gyp` — reporting format (`PE32`/`PE32+`), machine, subsystem, compile timestamp, **`W+X` writable+executable sections**, per-section Shannon entropy, and **`ASLR` / `HighEntropyVA` / `DEP(NX)` / `CFG` / `SafeSEH`** security flags, paired with Windows **Authenticode** signature status via `$env:CS_TARGET_PE`.
- **Content & Quarantine Vault ([`backend/extendedScanner.js`](backend/extendedScanner.js)):** Computes streaming SHA-256 hashes, magic-byte types, YARA-style rule matches, and suspends flagged files inside an XOR-neutralized Quarantine Vault (`quarantine_vault/`) that verifies SHA-256 integrity on restore. VirusTotal hash queries run **only** on explicit click when your key is present.
- **Local Email Defense & Loopback Extension ([`backend/emailThreatEngine.js`](backend/emailThreatEngine.js), [`backend/extensionBridge.js`](backend/extensionBridge.js)):** Evaluates `.eml` & live webmail DOM payloads for SPF/DKIM/DMARC (representing missing headers honestly as `UNAVAILABLE`), Cyrillic homoglyphs (`pаypal.com`), Reply-To spoofing, and disguised attachments (`MZ` inside `.pdf`). The loopback bridge (`127.0.0.1:18492`) blocks DNS rebinding via strict `Host`, strict `chrome-extension://`/`edge-extension://` `Origin`, and constant-time `timingSafeEqual` token checks.

</details>

<details>
<summary><b>🔐 Pipeline 03 — SQLite WAL v6, Out-of-Band DPAPI Anchor & .csbackup v2 Cryptography</b></summary>

- **Serialized SQLite WAL Engine ([`backend/persistenceStore.js`](backend/persistenceStore.js)):** Runs `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA synchronous=NORMAL`, and `connection_limit=1` across 6 backwards-compatible schema versions (`v1`–`v6`), deferring `VACUUM` strictly until host idle when no Remote Support session is active.
- **Tamper-Evident Audit Hash Chains + Out-of-Band Anchor ([`backend/auditAnchorStore.js`](backend/auditAnchorStore.js)):** Serializes every write to `policy_audit` and `remote_support_audit` with deterministic SHA-256 `prev_hash -> row_hash` links and writes the latest chain head (`seq`, `rowHash`, `count`) to an OS DPAPI `safeStorage`-encrypted sidecar (`audit_anchor.enc`) to detect silent DB tail truncation or genesis rewrites.
- **Authenticated Encrypted Snapshots (`.csbackup v2`):** Exports and restores SQLite operational tables + embedded audit anchor metadata using **`scrypt` (`N = 131072 / 2^17`, `r = 8`, `p = 1`, explicit `maxmem`) + `AES-256-GCM` with AAD header authentication**, preserving full restore compatibility with legacy `v1` (`N = 16384`) backups.

</details>

<details>
<summary><b>🖥️ Pipeline 04 — Zero-Trust Remote Support, Recipient Control Pill & Native C# Input</b></summary>

- **Fragment-Bound Tokens & Channel Binding ([`backend/inviteToken.js`](backend/inviteToken.js), [`backend/supportChannelBinding.js`](backend/supportChannelBinding.js)):** Packs `{ v: 1, room, k, relay, lan, certFp, exp }` into RFC 4648 Base32 tokens inside `cybershield://join#<token>` (`#fragment` never transmitted to HTTP/relay servers), alongside offline ISO/IEC 18004 SVG QR codes and 9-digit dictation codes. Before video ever starts, peers negotiate data-only DTLS and verify `HELLO`/`HELLO_AUTH` Ed25519 signatures + `HMAC-SHA256(k, transcript)` (or verbal 6-digit SAS).
- **Negotiated DataChannels & Connection Resilience ([`src/lib/supportStreamController.ts`](src/lib/supportStreamController.ts), [`src/lib/supportReconnectController.ts`](src/lib/supportReconnectController.ts)):** Routes control (`0:ctl`), low-latency mouse/laser pointer (`1:ptr`, unreliable), reliable key/click/wheel input (`2:inp`), and chunked SHA-256 file streams (`3+:xfer-*`), adapting `Sharp Text` / `Balanced` / `Smooth Motion` video bitrates via live `getStats()` and executing bounded `resumeToken` ICE restarts with DTLS continuity verification.
- **Hardened Floating Recipient Pill ([`backend/recipientPillManager.js`](backend/recipientPillManager.js)):** Always-on-top `'screen-saver'` `BrowserWindow` with `setContentProtection(true)`, dedicated `preload_pill.js`, `validatePillSender(event)`, `C1` pointer exclusion, and 1-click **Pause Control** / **Stop Sharing**.
- **Native-Free C# `.NET` Input Helper ([`native/input-helper/Program.cs`](native/input-helper/Program.cs), [`backend/inputBridge.js`](backend/inputBridge.js)):** Compiled with Windows' built-in `csc.exe` (`PerMonitorV2` manifest, SHA-256 checked before spawn against [`out/cs-input-helper.hash.json`](out/cs-input-helper.hash.json)). Enforces `--exclude-pid` (`C1`), monotonic `controlEpoch` + synchronous `relall` (`C5`), `60 Hz` coalescing, `500 ms` heartbeat watchdog, rolling rate-cap auto-revoke, and live UIPI / secure-desktop pause detection.
- **Peer Cross-Witness Receipts ([`backend/reportGenerator.js`](backend/reportGenerator.js)):** Both peers exchange signed Ed25519 `AUDIT_WITNESS` digests (`headSeq`, `headHash`, `eventCount`) verified strictly against channel-bound `session.peerPub` and embedded in exported JSON/PDF audit reports.

</details>

---

## 🧩 Interactive Feature & How-To Guides

Click any workspace below to view everyday instructions and controls:

<details open>
<summary><b>1. 📊 Overview, System Intelligence Map & Threat Graph — Live Monitoring</b></summary>

| Feature | How to Use It |
| :--- | :--- |
| **Posture Hero & Breakdown** | Click **Run Diagnostics** on **Overview** to check Microsoft Defender, Domain/Private/Public Firewall profiles, and UEFI Secure Boot. Click the score ring to inspect exact point weights (`+20`/`+15`/`+15`/`+50`) and trigger quick fixes. |
| **Telemetry & Swappable Grid** | Monitor real differential CPU, physical RAM, disk C:\ capacity, live `RX`/`TX` Mbps, and top memory process. Drag cards or click the swap icon to reorder your Overview grid. |
| **Threat Graph** | Explore live OS processes and TCP sockets alongside file/email sensors. Scrub time windows (`5m`–`24h`), filter severities, click nodes to inspect inside **Alert Drawer**, and save view presets. |
| **System Map (`8` Nodes)** | Inspect real measured status, latency, and dependencies across Renderer UI, Electron IPC, SQLite WAL DB, Telemetry Engine, Resource Governor, Diagnostics Engine, Email Analyzer, and Extension Bridge. |
| **Notification Bell** | Evaluates 7 correlation rules (`NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, `LARGE_OUTBOUND_TRANSFER`). Click **Scan Rules**, **Ack**, **Snooze 1h**, **Clear**, or **Explain with AI**. |

</details>

<details>
<summary><b>2. 🩺 Diagnostics, Defender Actions & Built-In Offline GeoIP</b></summary>

Switch across 6 live tabs inside **Diagnostics**:
1. **Posture & Fixes:** Expand evidence trees (`StructuredDataTree`) and run **5 Safe 1-Click Actions**: **Run Quick Scan** (`Start-MpScan`), **Update Definitions** (`Update-MpSignature`), **Open Security Center**, **Flush DNS Cache**, or **Clean Temp Cache**.
2. **Hardware & SMART:** Inspect physical disk SMART status, battery percentage, OS build, logical cores, uptime, and running Windows services.
3. **Startup & Tasks:** Toggle non-OS `HKCU` startup entries and third-party Scheduled Tasks with mandatory confirmation dialogs and SHA-256 `policy_audit` logging (critical Windows entries guarded).
4. **Event Log:** Filter `Application`, `System`, or `Security` Windows logs offline by time window and severity.
5. **Updates (`winget`):** Scan outdated desktop software and run consent-gated `winget` upgrades.
6. **Network Monitor & Offline GeoIP:** Inspect `LISTENING` and `ESTABLISHED` sockets with PID/process resolution, export CSV, and look up any IP offline via **25 built-in public starter CIDRs** (Cloudflare `1.1.1.0/24`, Google `8.8.8.0/24`, Quad9, OpenDNS, GitHub, Microsoft 365/Azure, AWS, Fastly, Akamai) — or import any full GeoIP CSV under **Settings**.

</details>

<details>
<summary><b>3. 🔍 File Scanner, PE Inspector & Quarantine Vault</b></summary>

1. Open **File Scanner** and either click **Browse Local Files** or drag and drop any binary/file onto the drop zone.
2. Review computed **SHA-256**, **PE32/PE32+** sections (`W+X`, entropy, `ASLR`/`DEP`/`CFG`/`SafeSEH`), **Authenticode** publisher status, **YARA-style** matches, and suspicious extracted strings.
3. Click **VirusTotal** *(if your API key is configured)* for reputation lookup, **Quarantine** to isolate into the XOR-neutralized vault, **Allowlist** to mark known-safe hashes, or set up **Daily / Weekly Scheduled Folder Scans** under the schedule bar.

</details>

<details>
<summary><b>4. ✉️ Email Security & 10-Second Chrome/Edge Extension Pairing</b></summary>

1. Drop a `.eml` export or paste raw RFC 5322 headers into **Email Security → Inspect Message** to inspect SPF/DKIM/DMARC, brand lookalikes, and disguised attachments (`MZ` inside `.pdf`).
2. **Pair Browser Extension (10s):** Click **Copy Token** in the **Chrome / Edge Webmail Extension Bridge (`127.0.0.1:18492`)** bar → click the CyberShield extension icon in Chrome/Edge → paste into the **Desktop Bridge** box → click **Pair**. Opened Gmail and Outlook Web emails scan automatically and sync into your SQLite history.
3. Optional Gmail/Outlook OAuth tokens can be added under **Mailbox Sync** (protected via DPAPI `safeStorage`).

</details>

<details>
<summary><b>5. 🛡️ Incidents Kanban & Consent-Gated Remediation</b></summary>

- Track incidents across **`NEW` → `INVESTIGATING` → `CONTAINED` → `RESOLVED`**, attach analyst notes, filter via the virtualized DataTable, and export JSON/CSV.
- Inside **Remediation Center**: apply UAC-elevated Windows Firewall IN/OUT IP blocks (+ 1-click **Undo**), PID-creation-time-verified **Kill Process** (blocking critical system processes), allowlists, and blocked email senders.

</details>

<details>
<summary><b>6. 💻 My Devices (LAN Fleet) & Cross-Platform Companion Agent</b></summary>

1. Under **My Devices**, toggle the opt-in HTTPS LAN Receiver (`:18495`, self-signed TLS cert pinned by SHA-256).
   - **Public Wi-Fi Protection:** Automatically refuses to start if Windows reports a **Public** network profile, binding strictly to private RFC 1918 interfaces (`10.x`, `172.16–31.x`, `192.168.x`) with configurable idle auto-off (`30m` default).
2. Click **Add Device** to mint a single-use 10-minute **`CSENROLL1.*`** token.
3. On any Windows, Linux, or macOS computer with Node.js, run [`agent/cybershield-agent.js`](agent/cybershield-agent.js):
   ```bash
   node agent/cybershield-agent.js enroll CSENROLL1.<token>
   node agent/cybershield-agent.js start
   ```
   View live device telemetry, pull allowlisted read-only **`COLLECT_SYSTEM_DIAGNOSTICS`** reports, or revoke any device instantly.

</details>

<details>
<summary><b>7. 🤝 Attended Cross-Network Remote Support</b></summary>

1. **Get Help (Recipient):** Read and tick the **Scam Safety Interstitial** checkbox (*never sticky*), then click **Create Help Invite** for a `cybershield://join#<base32>` link, offline SVG QR code, or 9-digit phone code.
2. **Help Someone (Helper):** Paste the invite link or type the 9-digit code (reading the matching **6-digit SAS verification code** aloud when connecting by phone code).
3. **Approve & Work Together:** Recipient selects the screen/window and clicks **Approve (Start View-Only Sharing)**. Every session starts **View-Only** (`audio: false`) with an always-on-top **Recipient Control Pill**, **Video Presets** (`Sharp Text` / `Balanced` / `Smooth Motion`), **Pre-Capture Privacy Mask**, **View-Only Laser Pointer** (`1:ptr`, `1500 ms` fade), **Explicit One-Way Send Clipboard** (*receiver chooses **Copy to My Clipboard**; zero silent sync, redacted SHA-256 prefix audit*), encrypted chat, SHA-256 file transfer, auto **ICE Restart**, optional gated remote input control, and signed **Cross-Witnessed** JSON/PDF receipts!

</details>

<details>
<summary><b>8. ⚙️ Security Toolkit, Backups, Audit Integrity, Labs & Shortcuts</b></summary>

- **Security Toolkit:** Run Wi-Fi/DNS security audits, check leaked passwords via **HIBP k-anonymity** (5-char SHA-1 prefix only), run the **Alert Explainer** (offline heuristics or optional Gemini/OpenAI key), and export **7-Day A4 PDF Reports**.
- **Settings:** Switch Light/Dark themes, configure Desktop/HMAC Webhook/Telegram/SMTP alerts, configure Remote Support Relay URL & **Privacy Mode**, export/restore **`v2 scrypt` + `AES-256-GCM` `.csbackup`** snapshots, verify SHA-256 audit chains against `audit_anchor.enc`, or toggle the default-hidden **Labs (Experimental)** bounded Compute Pool.
- **Shortcuts:** `Ctrl+K` (Global Command Palette), `Ctrl+/` or `?` (Shortcuts), `Esc` (Close drawers/modals).

</details>

---

## 🏛️ 3D Isometric Architecture

<div align="center">
<img src="docs/assets/cybershield-architecture-3d.svg" alt="CyberShield v1.1.0 Animated 3D Isometric Architecture" width="100%" />
</div>

<details>
<summary><b>🔁 View Cryptographic Remote Support Handshake & Cross-Witness Flow (Mermaid)</b></summary>

```mermaid
sequenceDiagram
  autonumber
  participant R as Recipient PC (Get Help)
  participant X as Untrusted Relay (Worker / Node ws)
  participant H as Helper PC (Help Someone)

  Note over R: Ticks Scam Safety Interstitial
  R->>X: POST /v1/rooms + WS join (NO secret k)
  R-->>H: cybershield://join#base32(room, k) OR 9-digit code
  H->>X: WS join(room)
  Note over R,H: Pre-approval data-only DTLS (a=fingerprint:sha-256)
  R->>X: HELLO (Ed25519 pub_R, nonce_R, DTLS_R)
  X->>H: Forward HELLO
  H->>X: HELLO (Ed25519 pub_H, nonce_H, DTLS_H)
  X->>R: Forward HELLO
  R<<->>H: HELLO_AUTH (Ed25519 Sig + HMAC(k, Transcript))
  Note over R,H: Dictation mode requires verbal 6-digit SAS match
  Note over R: Picks Screen + Ticks Unexpected Caller Check + Approves
  R<<->>H: Direct E2E WebRTC Media (View-Only Default) + 0:ctl / 1:ptr / 2:inp / 3+:xfer
  R<<->>H: Exchange Ed25519 AUDIT_WITNESS Receipts -> Anchored SQLite & PDF
```

</details>

<details>
<summary><b>🗂️ Complete Repository & Module Map (38 Backend Modules + Relay + Helper + Agent)</b></summary>

| Directory / Entry | Key Modules & Responsibilities |
| :--- | :--- |
| **`main.js`, `preload.js`, `preload_pill.js`** | Single-instance lock, custom `app://-/` + `cybershield://` protocol, hash-locked CSP injection, `validateSender`/`validatePillSender` + Zod IPC router, `webUtils.getPathForFile`, `setDisplayMediaRequestHandler` consent barrier |
| **`backend/` (Core & OS)** | `telemetry.js`, `psQueue.js`, `resourceGovernor.js`, `diagnostics.js`, `systemAdminTools.js`, `data/starter-geoip.csv`, `systemHealth.js`, `peAnalyzer.js`, `extendedScanner.js`, `emailThreatEngine.js`, `emailStorage.js`, `mailboxManager.js`, `extensionBridge.js` |
| **`backend/` (Persistence & Security)** | `db.js`, `persistenceStore.js`, `auditAnchorStore.js`, `securityStore.js`, `securityTools.js`, `alertEngine.js`, `reportGenerator.js`, `schedulerManager.js`, `remediationManager.js`, `ipcValidation.js`, `deepLink.js`, `windowSecurity.js`, `updateManager.js`, `labsGate.js` |
| **`backend/` (Fleet, Support & Labs)** | `fleetManager.js`, `tlsManager.js`, `remoteSupportManager.js`, `inviteToken.js`, `supportChannelBinding.js`, `supportNetworkPolicy.js`, `supportSignaling.js`, `coworkProtocol.js`, `inputBridge.js`, `recipientPillManager.js`, `pill/*`, `computePoolManager.js`, `computeWorkerThread.js` |
| **`src/` (Next.js 14 Static UI)** | `components/cs2/*` (`AppShell`, `OverviewDashboard`, `ThreatGraphView`, `IncidentsView`, `DevicesView`, `RemoteSupportView`, `ComputePoolView`, `SystemIntelligenceMap`, `SecurityToolsView`, `OnboardingWizard`, `DeepLinkConfirmModal`), `components/flows/*` (`ScanFlow`, `EmailSecurityFlow`, `DeviceDiagnosticsFlow`, `SettingsFlow`), `lib/*` (`supportInputProtocol.ts`, `supportStreamController.ts`, `supportReconnectController.ts`, `supportCollabTools.ts`, `qrCodeSvg.ts`) |
| **`native/input-helper/`** | `Program.cs`, `app.manifest` (`PerMonitorV2`), `build.ps1` — built cleanly by Windows `csc.exe` via `scripts/build_input_helper.js` |
| **`relay/`** | `worker.ts`, `room.ts`, `worker-env.d.ts`, `wrangler.toml`, `node-server.js` — Cloudflare Durable Objects + identical Node `ws` adapter |
| **`extension/` & `agent/`** | Manifest V3 extension (`background.js`, `content.js`, `heuristics.js`, `popup.html`, `popup.js`) & cross-platform `cybershield-agent.js` |

</details>

---

## 🌐 Cross-Network Remote Support

| Mode | Setup Needed | How It Connects |
| :--- | :--- | :--- |
| **Same Wi-Fi / LAN** | None (out of the box) | Connects directly over `:18495` self-signed TLS pinned inside the invite token `certFp`. |
| **Internet / Different Networks** | Deploy `relay/` ([Relay Guide](docs/RELAY_DEPLOY.md)) | Cloudflare Worker + Durable Object (WebSocket Hibernation) or Node `ws` self-host (`relay/node-server.js`). Sees **zero** secret `k`, pixels, clipboard text, or keystrokes. |
| **Strict NATs / Privacy Mode** | Deploy `coturn` ([TURN Guide](docs/TURN_SETUP.md)) | Enable **Privacy Mode (Relay Only)** in Settings so WebRTC applies `disable_non_proxied_udp` and hides direct IPs behind TURN. |

---

## 🔒 Security Architecture

| Defense Layer | Enforced Control |
| :--- | :--- |
| **Renderer & CSP** | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, non-`app://-/` navigation denied, SHA-256 hash-locked `script-src` CSP (`zero 'unsafe-inline'` or `'unsafe-eval'`). |
| **Packaged Electron Fuses** | Armed via [`scripts/afterPack_fuses.js`](scripts/afterPack_fuses.js): `RunAsNode=DISABLE`, `EnableNodeOptionsEnvironmentVariable=DISABLE`, `EnableNodeCliInspectArguments=DISABLE`, `GrantFileProtocolExtraPrivileges=DISABLE`, `EnableCookieEncryption=ENABLE`, `EmbeddedAsarIntegrityValidation=ENABLE`, `OnlyLoadAppFromAsar=ENABLE`. |
| **Screen & Self-Approval** | `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`) on every `BrowserWindow`, reference-counted `inputLock` on consent dialogs, `--exclude-pid` self-click drop, monotonic `controlEpoch`, and synchronous `relall` flush. |
| **Secrets & Tamper Evidence** | DPAPI `safeStorage` (`lan-key.enc`, `audit_anchor.enc`, API keys), `.csbackup v2` `scrypt (N=131072)` + `AES-256-GCM` AAD, append-only SQLite hash chains, and Ed25519 Peer Cross-Witness receipts. |
| **Local Bridges** | Loopback bridge (`127.0.0.1:18492`) enforces exact `Host`, strict extension `Origin`, and `timingSafeEqual`. LAN Fleet (`:18495`) refuses Public Wi-Fi and binds only RFC 1918 interfaces. |

---

## 🧪 Testing & Verification

All **`45/45` unit/integration suites**, live Electron runtime smoke, live UI + IPC E2E (`electron_e2e_prompt7.js`), `tsc`, `eslint`, and fail-closed packaged fuse/boot gates (`scripts/release_verify.js --packaged`) pass cleanly using isolated temporary SQLite databases (leaving user `%APPDATA%` untouched):

<details>
<summary><b>🛠️ Build & Verify from Source (Commands & Tooling)</b></summary>

**Prerequisites:** Windows 10/11, Node.js `>= 20`, and built-in Windows .NET Framework 4 `csc.exe` (**zero Visual Studio / MSVC / `node-gyp` toolchain required**).

```powershell
# 1. Install dependencies & validate types/lint
npm ci
npx tsc --noEmit
npm run lint

# 2. Build Prisma client, Next.js static export, CSP hashes, cs-input-helper.exe & SBOM
npm run build
npm run sbom

# 3. Run all 45 unit/integration tests + live Electron smoke & E2E
npm run test:unit
node tests/electron_runtime_smoke.js
node tests/electron_e2e_prompt7.js

# 4. Package Windows NSIS installer + extension & run fail-closed packaged verification
npm run dist
node scripts/package_extension.js
node scripts/release_verify.js --packaged
```

</details>

---

## 🚀 Contributor Hub & Open Roadmap

<div align="center">
<img src="docs/assets/cybershield-contributors-3d.svg" alt="Contribute to CyberShield Open Source Motion Banner" width="100%" />
</div>

> [!IMPORTANT]
> **🤝 Calling Contributors, Security Researchers & Testers!**
> Whether you write TypeScript glassmorphism UI, Electron/IPC security hardening, C# Win32 automation, Cloudflare Workers, or run real dual-PC hardware tests — **your PRs are genuinely welcome here.** CyberShield is built with a strict **"zero fake data & zero native C++ build pain"** philosophy, so every contribution lands cleanly on any stock Windows 10/11 + Node.js machine!

### 📋 Remaining Work & Open Bounties

Help us push CyberShield from Release Candidate (`v1.1.0-rc5`) to full production `v1.1.0` and beyond:

| Priority | Track / Work Item | Current Gap | Skills Needed |
| :---: | :--- | :--- | :--- |
| 🔴 **P0** | **Execute 18 Dual-PC Physical QA Tests** | Automated suites pass on 1 PC; real Wi-Fi ↔ cellular hotspot, symmetric NAT TURN, mixed-DPI `100%/150%/200%` `SendInput`, minimized Pill & laser tests are `PENDING MANUAL VERIFICATION` | 2 Windows PCs · [`MULTI_PC_TEST.md`](docs/MULTI_PC_TEST.md) · [`INPUT_QA_GUIDE.md`](docs/INPUT_QA_GUIDE.md) · [`PHASE4_QA_GUIDE.md`](docs/PHASE4_QA_GUIDE.md) |
| 🔴 **P0** | **Commercial Code Signing Pipeline** | `CyberShield.Setup.1.1.0.exe` is `NotSigned` (SmartScreen prompt, auto-update disabled) | EV/OV Authenticode or Azure Trusted Signing · [`docs/SIGNING.md`](docs/SIGNING.md) |
| 🟠 **P1** | **1-Click Deployable Relay + `coturn` Stack** | `relay/` works cleanly when self-hosted, but users must deploy their own relay & `coturn` for cross-network / strict-NAT sessions | Cloudflare Workers / Docker / `coturn` · [`docs/RELAY_DEPLOY.md`](docs/RELAY_DEPLOY.md) · [`docs/TURN_SETUP.md`](docs/TURN_SETUP.md) |
| 🟡 **P2** | **Next.js 16 & Zod 4 Dependency Upgrade** | `next@14.2.24` and `zod@3.25.76` remain pinned to avoid major breaking changes in Electron static export & Zod schemas | Next.js App Router · TypeScript · Zod |
| 🟡 **P2** | **Local Encrypted Credential Vault** | Argon2id vault disabled without MSVC native compilation | Pure-JS / `scrypt (N=131072)` UI + Electron `safeStorage` |
| 🟢 **P3** | **Brand App Icon, Theme Packs & Linux/macOS UI** | `electron-builder` uses default Electron icon; Companion Agent is cross-platform, while the Electron desktop shell targets Windows first | SVG/ICO Design · CSS Tokens · macOS/Linux OS APIs |
| 🟢 **P3** | **Optional Opt-In GPU Compute Worker Plugin** | Labs Compute Pool runs local `worker_threads` CPU jobs cleanly, while GPU compute reports unavailable | WebGPU / External Signed Worker Plugin Architecture |

<details>
<summary><b>🧬 Contributor Engineering Box — Rules, Setup & Mandatory PR Checklist (Click to Expand)</b></summary>

#### Non-Negotiable Repository Rules
1. **Zero Simulated / Fake UI Data:** Never ship placeholder charts, random scores, or mocked backend results — use honest empty states or real OS telemetry.
2. **Strict Electron Sandbox & CSP:** Every `BrowserWindow` must keep `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, and `setContentProtection(true)`. Zero `'unsafe-inline'` or `'unsafe-eval'` in `script-src`, zero `.innerHTML` in `src/`/`extension/`/`backend/pill/`, zero `Math.random()`.
3. **Fail-Closed IPCs:** Every `ipcMain.handle` MUST call `validateSender(event)` (or `validatePillSender(event)`) and validate payloads using a strict Zod schema in [`backend/ipcValidation.js`](backend/ipcValidation.js).
4. **Zero Native `node-gyp` / MSVC Addons:** Keep `package.json` free of `binding.gyp` / C++ compilation dependencies so contributors build in seconds with `npm ci`.

#### Pre-PR Verification Checklist
- [ ] Fork and branch from `main`: `git checkout -b feat/your-improvement`
- [ ] Make minimal, well-tested changes with zero `TODO` / `FIXME` leftovers
- [ ] Run typecheck & lint: `npx tsc --noEmit && npm run lint` (`0` warnings/errors)
- [ ] Run build & full verification suite:
  ```powershell
  npm run build
  npm run test:unit
  node tests/electron_runtime_smoke.js
  node tests/electron_e2e_prompt7.js
  node scripts/release_verify.js --skip-packaged
  ```
- [ ] Attach test output + screenshots/steps in your Pull Request!

</details>

---

## ⚠️ Honest Release Boundaries

- **Same-User Threat Boundary:** OS DPAPI (`safeStorage`) protects against offline disk inspection and DB-only tail truncation, not malware already running with identical logged-in Windows user privileges.
- **OS Security Prompts:** Windows intentionally blocks remote `Ctrl+Alt+Del` and pauses remote input injection over elevated Task Manager / UAC prompts (`UIPI` pause banner shown to both peers).

---

## 📚 Documentation Index

| Document | Topic |
| :--- | :--- |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | End-user workspace walkthrough & shortcuts |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System stack & full `backend/` module map |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | STRIDE threat model, mitigations & residual risks |
| [docs/RELAY_DEPLOY.md](docs/RELAY_DEPLOY.md) | Cloudflare Workers & Node `ws` signaling relay guide |
| [docs/TURN_SETUP.md](docs/TURN_SETUP.md) | Self-hosted `coturn` / TURN setup for strict NATs |
| [docs/AGENT_PARITY.md](docs/AGENT_PARITY.md) | Cross-platform Companion Agent (`agent/cybershield-agent.js`) |
| [docs/SIGNING.md](docs/SIGNING.md) | Authenticode & Azure Trusted Signing release pipeline |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | Measured bundle, memory & idle CPU benchmarks |
| [docs/MULTI_PC_TEST.md](docs/MULTI_PC_TEST.md) • [docs/INPUT_QA_GUIDE.md](docs/INPUT_QA_GUIDE.md) • [docs/PHASE4_QA_GUIDE.md](docs/PHASE4_QA_GUIDE.md) | Physical 2-PC, mixed-DPI/UAC, and Phase 4 manual QA checklists |
| [docs/QA_LOG.md](docs/QA_LOG.md) • [CHANGELOG.md](CHANGELOG.md) • [docs/sbom.cdx.json](docs/sbom.cdx.json) | Verification log, full changelog & CycloneDX 1.5 SBOM |
