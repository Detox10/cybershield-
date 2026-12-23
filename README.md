<div align="center">

<img src="docs/assets/cybershield-hero-3d.svg" alt="CyberShield v1.1.0 — Animated 3D Endpoint Security & Zero-Trust Support" width="100%" />

<br /><br />

[![1-Click Installer](https://img.shields.io/badge/1--Click%20Download%20Installer-v1.1.0--rc5%20(Win%20x64)-10B981?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe)
[![All Release Assets](https://img.shields.io/badge/Release%20Files-%26%20Extension-2F5BFF?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5)
[![Unit Tests](https://img.shields.io/badge/Unit%20%26%20Integration%20Tests-45%2F45%20Passing-10B981?style=for-the-badge&logo=checkmarx&logoColor=white)](#-testing--verification)
[![Security Fuses](https://img.shields.io/badge/Electron%20Fuses-7%2F7%20Armed-0EA5E9?style=for-the-badge&logo=electron&logoColor=white)](#-security-architecture)
[![Zero Native Addons](https://img.shields.io/badge/Build-Zero%20MSVC%20%2F%20node--gyp-6366F1?style=for-the-badge)](#-build--verify-from-source)

<br />

[1-Click Download](#-1-click-download--install) • [Interactive Guides](#-interactive-feature--how-to-guides) • [3D Architecture](#-3d-isometric-architecture) • [Remote Support](#-cross-network-remote-support) • [What Changed in v1.1](#-whats-new-in-v110) • [Security Model](#-security-architecture)

</div>

---

> [!TIP]
> **New to CyberShield?** Download **[`CyberShield.Setup.1.1.0.exe`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe)** — one double-click installs and launches the app with zero Visual Studio / MSVC build tools required. All local telemetry, Defender/Firewall checks, File Scanner, `.eml` analyzer, Offline GeoIP, SQLite backups, and same-Wi-Fi Remote Support work immediately out of the box.

---

## ⚡ 1-Click Download & Install

| Package | Purpose | SHA-256 Checksum |
| :--- | :--- | :--- |
| [**`CyberShield.Setup.1.1.0.exe`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe) | 1-click Windows 10/11 (x64) NSIS Installer | `c679111419f2542453a33613c4b7513fd3fd568dd4fd46cfb4dbbf0febb7edb0` |
| [**`cybershield-extension.zip`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/cybershield-extension.zip) | Chrome / Edge Manifest V3 Gmail & Outlook Phishing Extension | `75330b22be8c1fe2fdb10888a272263a39e058ed4d558e484c50beb3695643e9` |
| [**`SHA256SUMS.txt`**](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/SHA256SUMS.txt) | Release checksum manifest on [Releases Page](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5) | — |

<details>
<summary><b>🖱️ Step-by-Step First-Run Checklist (Click to Expand)</b></summary>

- [ ] **Step 1:** Download [`CyberShield.Setup.1.1.0.exe`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe) and double-click to install. *(If Windows SmartScreen appears because this release candidate is unsigned, click **More info → Run anyway**.)*
- [ ] **Step 2:** Complete the **3-Step Onboarding Wizard** (`Welcome to CyberShield v1.1` → run baseline Defender/Firewall/Secure Boot scan → choose Resource Governor profile `LOW RESOURCE` / `BALANCED` / `NORMAL`).
- [ ] **Step 3 *(Optional — Browser Phishing Shield)*:** Extract [`cybershield-extension.zip`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/cybershield-extension.zip), open `chrome://extensions` or `edge://extensions`, turn on **Developer mode → Load unpacked**, then copy your token from **CyberShield → Email Security** into the extension popup's **Pair** field.
- [ ] **Step 4 *(Optional — Verify Integrity)*:**
  ```powershell
  Get-FileHash "$env:USERPROFILE\Downloads\CyberShield.Setup.1.1.0.exe" -Algorithm SHA256
  ```

> **Desktop-Only Guard:** CyberShield enforces Electron IPC + SQLite storage locally; opening `http://localhost:3000` in a plain browser intentionally displays a browser-only guard instead of desktop controls.

</details>

---

## 🧩 Interactive Feature & How-To Guides

Click any module below to expand step-by-step usage instructions and keyboard shortcuts:

<details open>
<summary><b>1. 📊 Overview, System Intelligence Map & Threat Graph — Live Host Monitoring</b></summary>

| What You See | How to Use It |
| :--- | :--- |
| **Security Posture Hero** | Click **Run Diagnostics** to evaluate Microsoft Defender Real-Time Protection, all 3 Windows Firewall profiles (`Domain`/`Private`/`Public`), and UEFI Secure Boot. Click the score ring to open the point-by-point **Score Breakdown** modal. |
| **Telemetry & Widgets** | Inspect real differential host CPU, physical RAM, disk usage, network throughput (`RX`/`TX` Mbps), and top memory process. Drag widgets or click the swap icon to reorder your Overview grid. |
| **Threat & Connection Graph** | Inspect live OS processes and `netstat` sockets mapped alongside file/email sensors. Scrub time windows (`5m`–`24h`), filter by severity, click any node to open the **Alert Drawer**, and save custom graph views. |
| **System Map (`8` Nodes)** | View real IPC health, latency, and dependency status across Renderer UI, Electron IPC, SQLite WAL DB, Telemetry Engine, Resource Governor, Diagnostics Engine, Email Analyzer, and Extension Bridge. |
| **Correlated Alerts (Bell)** | 7 real SQLite rules (`NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, `LARGE_OUTBOUND_TRANSFER`). Click **Scan Rules**, **Ack**, **Snooze 1h**, or **Explain with AI**. |

</details>

<details>
<summary><b>2. 🩺 Diagnostics, Defender Actions & Built-In Offline GeoIP — Deep OS Maintenance</b></summary>

1. Open **Diagnostics** from the left rail and switch across 6 live tabs:
   - **Posture & Fixes**: View raw Defender/Firewall/Secure Boot evidence trees (`StructuredDataTree`) plus **5 Safe 1-Click Actions**:
     - **Run Quick Scan** (`Start-MpScan -ScanType QuickScan`)
     - **Update Definitions** (`Update-MpSignature`)
     - **Open Security Center** (`windowsdefender://threatsettings`)
     - **Flush DNS Cache** (`ipconfig /flushdns`)
     - **Clean Temp Cache**
   - **Hardware & SMART**: Inspect physical disk SMART health, OS build, uptime, logical cores, battery charge, and running services.
   - **Startup & Tasks**: Safely disable/re-enable non-OS `HKCU` Startup items and non-Microsoft Scheduled Tasks (critical OS entries protected; every toggle requires explicit confirmation and logs to `policy_audit`).
   - **Event Log**: Query `Application`, `System`, or `Security` logs offline by hours and severity.
   - **Software Updates (`winget`)**: Scan installed packages for updates and trigger consent-gated `winget` upgrades.
   - **Network Monitor & Offline GeoIP**: Inspect all `LISTENING`/`ESTABLISHED` TCP sockets with PID & process names, export CSV, and look up any IP offline using CyberShield's **25 built-in starter public prefixes** (`1.1.1.0/24` Cloudflare, `8.8.8.0/24` Google, Quad9, Microsoft 365/Azure, AWS, GitHub, Fastly, Akamai) — or load any custom GeoIP CSV in **Settings** for full global coverage.

</details>

<details>
<summary><b>3. 🔍 File Scanner, PE32/PE32+ Inspector & Quarantine Vault</b></summary>

- **Scan Any Local File:** Click **Browse Local Files** (native Electron 44 file dialog via `system:selectFile`) or **drag and drop** a `.exe`, `.dll`, `.msi`, script, or document onto the drop zone (path resolved cleanly via `webUtils.getPathForFile` inside the sandboxed renderer).
- **What CyberShield Analyzes Offline:**
  - Streaming **SHA-256** digest
  - **PE32 / PE32+** header parser (`backend/peAnalyzer.js`): section flags, **`W+X` writable+executable** checks, Shannon entropy, **ASLR / HighEntropyVA / DEP(NX) / CFG / SafeSEH** security flags
  - Native Windows **Authenticode** digital signature & publisher check
  - Embedded **YARA-style signature rules** & suspicious string indicators
- **Quarantine & Allowlist:** Quarantine risky files into an XOR-neutralized vault (restore cleanly or delete permanently) or allowlist known file hashes. VirusTotal lookups only run if you supply your own key and explicitly click **VirusTotal**.
- **Scheduled Folder Scans:** Pick any folder and set **Daily** or **Weekly** automated catch-up scans with hour/minute scheduling.

</details>

<details>
<summary><b>4. ✉️ Email Security & 10-Second Chrome/Edge Extension Pairing</b></summary>

1. **Inspect `.eml` or Raw Headers:** Drop a `.eml` file or paste RFC 5322 headers into **Email Security → Inspect Message** to evaluate SPF/DKIM/DMARC, Cyrillic/homoglyph lookalike domains (`pаypal.com`), mismatched `Reply-To`, disguised attachments (e.g., `.pdf` carrying `MZ` PE headers), and risky URLs.
2. **Pair the Chrome / Edge Extension (10 Seconds):**
   - Look at the **Chrome / Edge Webmail Extension Bridge (`127.0.0.1:18492`)** bar at the top of **Email Security** and click **Copy Token**.
   - Click the **CyberShield Webmail Defense** icon in Chrome/Edge, paste the token into the **Desktop Bridge** input, and click **Pair**.
   - Open any email in **Gmail** or **Outlook Web** — verdicts (`High Risk`, `Suspicious`, `No Indicators`) appear live and sync back into your desktop SQLite queue!
3. **Optional Mailbox Sync:** Configure Gmail/Outlook OAuth refresh tokens under **Mailbox Sync** (credentials encrypted via OS DPAPI `safeStorage`).

</details>

<details>
<summary><b>5. 🛡️ Incidents Kanban & Consent-Gated OS Remediation</b></summary>

- Drag or move incidents across **`NEW` → `INVESTIGATING` → `CONTAINED` → `RESOLVED`**, add analyst notes stored in SQLite, or switch to the virtualized DataTable and export JSON/CSV.
- Inside **Remediation Center**:
  - **Block / Unblock IP**: Applies real Windows Firewall (`netsh`) IN/OUT rules via explicit UAC elevation prompt with 1-click **Undo**.
  - **Kill Process**: Checks PID creation-time to prevent PID-reuse mistakes and protects critical Windows OS processes.
  - **Allowlists & Blocked Senders**: Manage trusted hashes/paths and blocked email addresses with full SHA-256 `policy_audit` trail.

</details>

<details>
<summary><b>6. 💻 My Devices (LAN Fleet Receiver) — Multi-Machine Visibility</b></summary>

1. Open **My Devices** and enable the opt-in HTTPS LAN Receiver (`:18495`, self-signed TLS with SHA-256 certificate pinning).
   - **Public Wi-Fi Safety Guard:** CyberShield checks `Get-NetConnectionProfile` and automatically refuses to start the LAN listener if Windows marks your active Wi-Fi as **Public**.
   - **Private Interface Binding:** Binds strictly to private RFC 1918 IPv4 interfaces (`10.x`, `172.16–31.x`, `192.168.x`) with configurable idle auto-off (`30m` default).
2. Click **Add Device** to mint a single-use 10-minute **`CSENROLL1.*`** token (never static secrets).
3. On another Windows, Linux, or macOS computer with Node.js, run the zero-dependency companion agent ([`agent/cybershield-agent.js`](agent/cybershield-agent.js)):
   ```bash
   node agent/cybershield-agent.js enroll CSENROLL1.<your-token>
   node agent/cybershield-agent.js start
   ```
   Enrolled devices send live heartbeats, support read-only allowlisted **`COLLECT_SYSTEM_DIAGNOSTICS`** reports, and can be revoked instantly with 1 click.

</details>

<details>
<summary><b>7. 🤝 Attended Cross-Network Remote Support — Step-by-Step</b></summary>

1. **Need Help (`Get Help` tab):**
   - Read and tick the **Scam Safety Interstitial** checkbox (*never auto-checked*).
   - Click **Create Help Invite** to generate:
     - a **1-click `cybershield://join#<base32>` invite link** + **offline SVG QR code** (secret `k` stays strictly in the URL `#` fragment and never touches the relay server), **AND**
     - a **9-digit voice code** for phone dictation (paired with a **6-digit SAS verification code**).
2. **Helping Someone (`Help Someone` tab):** Paste their link or enter their 9-digit code. If using the 9-digit code, read the 6-digit SAS code aloud to confirm both screens match.
3. **Explicit Approval & Controls:**
   - The Recipient chooses the exact screen/window to share and clicks **Approve (Start View-Only Sharing)**.
   - Every session starts **View-Only (`remoteControlAllowed = false`)** with microphone/system audio disabled (`audio: false`).
   - An always-on-top **Floating Recipient Control Pill** (`setContentProtection(true)` + isolated preload + `C1` click exclusion) stays above fullscreen apps so **Pause Control** or **Stop Sharing** is always 1 click away.
   - Collaborators have **Video Quality Presets** (`Sharp Text` / `Balanced` / `Smooth Motion`), **Pre-Capture Privacy Mask**, **View-Only Laser Pointer** (`1:ptr`, `1500 ms` fade), **Explicit One-Way Send Clipboard** (*receiving peer must click **Copy to My Clipboard**; only length + SHA-256 prefix are logged*), encrypted chat, SHA-256 chunked file transfer, automatic **ICE Restart** on Wi-Fi hiccups, and signed **Cross-Witnessed** JSON/PDF receipts!

</details>

<details>
<summary><b>8. ⚙️ Security Toolkit, Backups, Audit Integrity & Keyboard Shortcuts</b></summary>

- **Security Toolkit:** Run Wi-Fi/DNS risk audits, check passwords against Have I Been Pwned using **k-anonymity** (5-char SHA-1 prefix only), generate plain-English Alert Explanations (works offline via heuristics or online with your Gemini/OpenAI key), and export a **7-Day A4 PDF Security Report**.
- **Settings → Encrypted `.csbackup`:** Export or restore all SQLite tables + audit anchor metadata with `v2` **`scrypt` (`N=131072, r=8, p=1`) + `AES-256-GCM` AAD** authentication (*backwards-compatible with `v1` backups*).
- **Settings → Tamper-Evident Audit Chain:** Click **Verify audit log integrity** to validate SHA-256 links across `policy_audit` and `remote_support_audit` against the out-of-band DPAPI-encrypted `audit_anchor.enc` sidecar (detects row edits, rewritten genesis chains, or tail truncation).
- **Labs Gate:** Experimental bounded Compute Pool (`worker_threads` with AC power, idle time, V8 `maxRamMb`, and bandwidth limits) stays hidden and `OFF` unless explicitly toggled on under **Settings → Labs (Experimental)**.
- **Shortcuts:** `Ctrl+K` (Command Palette), `Ctrl+/` or `?` (Shortcuts), `Esc` (Close overlays/drawers).

</details>

---

## 🏛️ 3D Isometric Architecture

<div align="center">
<img src="docs/assets/cybershield-architecture-3d.svg" alt="CyberShield v1.1.0 Animated 3D Isometric Architecture" width="100%" />
</div>

<details>
<summary><b>🔁 View Cryptographic Remote Support Handshake Sequence (Mermaid Diagram)</b></summary>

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

---

## 🌐 Cross-Network Remote Support

| Network Mode | Setup Needed | How It Connects |
| :--- | :--- | :--- |
| **Same Wi-Fi / LAN** | None (out of the box) | Connects directly over `:18495` self-signed TLS pinned cleanly inside the invite token `certFp`. |
| **Internet / Different Networks** | Deploy `relay/` ([Relay Guide](docs/RELAY_DEPLOY.md)) | Cloudflare Worker + Durable Object (WebSocket Hibernation) or Node `ws` self-host (`relay/node-server.js`). Relay sees **zero** secret `k`, pixels, clipboard text, or keystrokes. |
| **Strict NATs / Privacy Mode** | Deploy `coturn` ([TURN Guide](docs/TURN_SETUP.md)) | Toggle **Privacy Mode (Relay Only)** in Settings so WebRTC enforces `disable_non_proxied_udp` and hides peer IP addresses behind TURN. |

---

## ✨ What's New in v1.1.0

- **Cross-Network Rendezvous & Channel Binding (`relay/`, `backend/inviteToken.js`, `backend/supportChannelBinding.js`, `backend/supportNetworkPolicy.js`):** Untrusted Cloudflare DO / Node `ws` relay, `#fragment` Base32 secrets, offline SVG QR encoder (`src/lib/qrCodeSvg.ts`), ephemeral Ed25519 + DTLS binding + 6-digit SAS, WebRTC IP leak policy enforcement, and negotiated DataChannels.
- **Native-Free Low-Latency Windows Input (`native/input-helper/`, `backend/inputBridge.js`, `src/lib/supportInputProtocol.ts`):** Persistent `.NET Framework` C# stdio `cs-input-helper.exe` built via Windows `csc.exe` (`PerMonitorV2`, `60 Hz` coalescing, rolling rate-cap auto-revoke, SHA-256 integrity gate, `--exclude-pid` self-click defense `C1`, monotonic `controlEpoch` + `relall` `C5`, UIPI/secure-desktop pause banners).
- **Resilient Collaboration & Recipient Pill (`backend/recipientPillManager.js`, `src/lib/supportStreamController.ts`, `src/lib/supportReconnectController.ts`, `src/lib/supportCollabTools.ts`):** `Sharp Text` / `Balanced` / `Smooth` video presets, automatic ICE restart + bounded `resumeToken`, hardened always-on-top floating Pill (`setContentProtection(true)`), confirmation-only Send Clipboard with redacted SHA-256 audit, and View-Only Helper Laser Pointer.
- **Cross-Witnessed Audit & Hardening (`phase1`–`phase5`):** Ed25519 `AUDIT_WITNESS` peer receipts in JSON/PDF reports, 7 flipped `@electron/fuses`, SQLite WAL + `audit_anchor.enc` head anchor sidecar, `.csbackup v2 scrypt N=131072`, DNS-rebinding-hardened Extension Bridge, `cybershield://` single-instance lock, Public Wi-Fi refusal on `:18495`, Labs Compute Pool gate, and fail-closed `release_verify.js --packaged`.
- **Day-to-Day Desktop Fixes (`89cf599`):** Electron 44 `webUtils.getPathForFile` + `system:selectFile` File Scanner fix, 10-second Extension Bridge token pairing UI, built-in starter Offline GeoIP prefixes, Defender Quick Scan + Signature Update actions, and Onboarding Wizard Governor mode parity.

---

## 🔒 Security Architecture

| Defense Layer | Enforced Control |
| :--- | :--- |
| **Renderer & CSP** | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, non-`app://-/` navigation denied, SHA-256 hash-locked `script-src` CSP (`zero 'unsafe-inline'` or `'unsafe-eval'`). |
| **Packaged Electron Fuses** | Flipped via [`scripts/afterPack_fuses.js`](scripts/afterPack_fuses.js): `RunAsNode=DISABLE`, `EnableNodeOptionsEnvironmentVariable=DISABLE`, `EnableNodeCliInspectArguments=DISABLE`, `GrantFileProtocolExtraPrivileges=DISABLE`, `EnableCookieEncryption=ENABLE`, `EmbeddedAsarIntegrityValidation=ENABLE`, `OnlyLoadAppFromAsar=ENABLE`. |
| **Screen & Self-Approval** | `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`) on every `BrowserWindow`, reference-counted `inputLock` on consent dialogs, `--exclude-pid` self-click drop, monotonic `controlEpoch`, and synchronous `relall` flush. |
| **Secrets & Tamper Evidence** | DPAPI `safeStorage` (`lan-key.enc`, `audit_anchor.enc`, API keys), `.csbackup v2` `scrypt (N=131072)` + `AES-256-GCM` AAD, append-only SQLite hash chains, and Ed25519 Peer Cross-Witness receipts. |
| **Local Bridges** | Loopback bridge (`127.0.0.1:18492`) enforces exact `Host`, strict Chromium/Edge extension `Origin`, and `timingSafeEqual` token auth. LAN Fleet (`:18495`) refuses Public Wi-Fi and binds only RFC 1918 interfaces. |

---

## 🛠️ Build & Verify from Source

**Prerequisites:** Windows 10/11, Node.js `>= 20`, and built-in Windows .NET Framework 4 `csc.exe` (**no Visual Studio / C++ / `node-gyp` toolchain needed**).

```powershell
# 1. Install dependencies & type-check / lint
npm ci
npx tsc --noEmit
npm run lint

# 2. Build Prisma client, Next.js static export, CSP hashes, cs-input-helper.exe & SBOM
npm run build
npm run sbom

# 3. Run full automated verification (isolated temp SQLite DBs; %APPDATA% untouched)
npm run test:unit
node tests/electron_runtime_smoke.js
node tests/electron_e2e_prompt7.js

# 4. Build Windows installer & run fail-closed packaged security/fuses/boot gate
npm run dist
node scripts/package_extension.js
node scripts/release_verify.js --packaged
```

---

## ⚠️ Honest Boundaries & Release Notes

> [!IMPORTANT]
> Transparency matters as much as code quality. Before rolling CyberShield out widely, note these verified scope boundaries:

- **Windows SmartScreen (Unsigned Candidate):** `CyberShield.Setup.1.1.0.exe` currently reports `Authenticode=NotSigned` and auto-update stays disabled until signed with an EV/OV or Azure Trusted Signing certificate ([docs/SIGNING.md](docs/SIGNING.md)).
- **Automated vs. Dual-PC Physical QA:** All **`45/45` unit/integration tests**, **Electron smoke/E2E**, and **packaged fuse + boot checks** pass on a single Windows host. Real two-PC network, TURN, mixed-DPI/UAC `SendInput`, minimized Pill, clipboard, and laser checks are tracked transparently as `PENDING MANUAL VERIFICATION` in [`docs/MULTI_PC_TEST.md`](docs/MULTI_PC_TEST.md), [`docs/INPUT_QA_GUIDE.md`](docs/INPUT_QA_GUIDE.md), and [`docs/PHASE4_QA_GUIDE.md`](docs/PHASE4_QA_GUIDE.md).
- **Platform & Runtime Bounds:** OS DPAPI (`safeStorage`) cannot defend against malware running under the same Windows user privileges; GPU compute reports unavailable without CUDA/ROCm workers; Argon2id vault stays disabled on Electron without MSVC native compilation; `next@14.2.24` and `zod@3.25.76` remain intentionally pinned to avoid breaking Next 14 static export compatibility.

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
