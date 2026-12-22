<div align="center">

# CyberShield

**Offline-first Windows endpoint security, diagnostics, and zero-trust cross-network remote support workstation.**

![Version](https://img.shields.io/badge/version-1.1.0-2F5BFF?style=for-the-badge)
![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D6?style=for-the-badge&logo=windows&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-44-47848F?style=for-the-badge&logo=electron&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-14%20Static-000000?style=for-the-badge&logo=next.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Tests](https://img.shields.io/badge/unit%20tests-44%2F44%20passing-10B981?style=for-the-badge)

[![Download CyberShield for Windows](https://img.shields.io/badge/1--Click%20Download%20Installer-v1.1.0--rc5%20(Windows%20x64)-10B981?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe)
[![All Release Files](https://img.shields.io/badge/Release%20Files-%26%20Extension-2F5BFF?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5)

*Built for transparency, local control, and real OS telemetry — zero simulated data, zero cloud lock-in, zero native `node-gyp` build dependencies.*

[Download](#-quick-start) • [Features](#-feature-overview) • [Architecture](#-architecture) • [Security Model](#-security-model) • [Remote Support](#-cross-network-remote-support) • [Docs](#-documentation)

</div>

---

## Why CyberShield?

- **Local-First & Private by Default** — All telemetry, file scanning, email analysis, event logs, backups, and audit chains run on your PC in SQLite WAL storage. Nothing is uploaded to a mandatory cloud.
- **Zero-Trust Attended Remote Support** — Help family, teammates, or clients across any network using 1-click fragment-secret invite links, offline QR codes, or 9-digit phone codes with **Ed25519 + DTLS channel binding**, **6-digit SAS verification**, **View-Only defaults**, and an always-on-top **Recipient Control Pill**.
- **Hardened & Auditable** — Sandboxed renderer, SHA-256 hash-locked CSP (zero `'unsafe-inline'` in `script-src`), 7 flipped `@electron/fuses`, `safeStorage`-encrypted secrets and audit anchors, and **Ed25519 cross-witnessed session receipts**.

---

## Feature Overview

| Workspace | What It Does |
| :--- | :--- |
| **Overview & System Map** | Live Windows Defender, Firewall, and UEFI Secure Boot posture; rolling 60-sample CPU/RAM/Network telemetry; 8-node real IPC subsystem dependency map; 7 correlated alert rules with Desktop, HMAC Webhook, Telegram, and TLS/STARTTLS SMTP delivery. |
| **Remote Support** | Cross-network (untrusted WebSocket relay + TURN) and same-Wi-Fi LAN (`:18495` TLS-pinned) screen sharing. Includes scam safety interstitials, adaptive `Sharp Text` / `Balanced` / `Smooth` video presets, automatic ICE restart + `resumeToken` recovery, floating always-on-top Recipient Control Pill (`setContentProtection(true)`), pre-capture Privacy Mask, explicit one-way **Send Clipboard** (confirmation-gated + redacted SHA-256 audit), View-Only **Helper Laser Pointer** (`1:ptr`), chunked SHA-256-verified file transfer, and **Cross-Witnessed** JSON/PDF audit exports. |
| **Native-Free Remote Input** | Optional consented mouse/keyboard control backed by a persistent `.NET Framework` C# stdio helper (`cs-input-helper.exe`, built with Windows' built-in `csc.exe`). Supports `PerMonitorV2` multi-monitor & mixed-DPI mapping, `60 Hz` mouse coalescing, rolling rate-cap auto-revoke, self-click exclusion (`C1`), monotonic `controlEpoch` + `relall` flush (`C5`), and live UIPI / secure-desktop pause banners. |
| **Diagnostics & Admin Tools** | Hardware SMART disk & battery telemetry, Windows Event Log inspector (`Application`/`System`/`Security`), consent-gated HKCU Startup & Scheduled Task toggles, `winget` update scanner/upgrader, enhanced TCP `LISTENING`/`ESTABLISHED` monitor, and offline GeoIP CIDR lookup. |
| **File Scanner & Quarantine** | Streaming SHA-256 hashing, PE32/PE32+ header & `W+X` entropy inspector, Windows Authenticode check, YARA-style & catch-up scheduled folder scans, optional VirusTotal lookup, XOR-neutralized Quarantine Vault, and CSV/JSON exports. |
| **Email Security & Extension** | Local RFC 5322 `.eml` analyzer (SPF/DKIM/DMARC, Punycode/homoglyph lookalikes, disguised attachment detection), encrypted OAuth Gmail/Outlook sync, and a Manifest V3 Chrome/Edge extension talking to the DNS-rebinding-hardened `127.0.0.1:18492` bridge. |
| **Incidents & Remediation** | Persistent SQLite Kanban board (`New` → `Investigating` → `Contained` → `Resolved`), analyst notes, UAC-delegated `netsh` IP blocking + 1-click Undo, PID-reuse-checked `Kill Process`, allowlists, and blocked senders. |
| **My Devices (LAN Fleet)** | Opt-in HTTPS receiver (`:18495`) that **refuses Public Wi-Fi** and binds strictly to private RFC 1918 interfaces. Features single-token `CSENROLL1` pairing with TLS SHA-256 pinning, configurable idle auto-off, allowlisted `COLLECT_SYSTEM_DIAGNOSTICS`, and a zero-dependency cross-platform companion agent (`agent/cybershield-agent.js`). |
| **Settings & Labs** | Light/Dark theme, Resource Governor, **Remote Support Network & Privacy** (Relay Kill Switch, custom relay URL, Privacy Mode), **Labs** toggle for the default-hidden experimental Compute Pool, encrypted `.csbackup` (`v2 scrypt N=131072` + `AES-256-GCM` AAD), and **Verify audit log integrity**. |

---

## Architecture

```mermaid
flowchart LR
  subgraph Host["Windows Desktop (Electron 44)"]
    UI["Sandboxed Next.js 14 UI\n(hash-locked CSP, zero unsafe-inline)"]
    Pill["Floating Control Pill\n(setContentProtection, isolated preload)"]
    Main["Main Process (main.js)\nZod IPC · validateSender · Fuses"]
    Helper["cs-input-helper.exe\n(.NET csc.exe · PerMonitorV2 · SHA-256 verified)"]
    DB[("SQLite WAL + Prisma\n%APPDATA%/cybershield/cybershield.db")]
    Anchor["audit_anchor.enc\n(safeStorage / DPAPI)"]
    Bridge["Extension Bridge\n127.0.0.1:18492"]
    LAN["Opt-In LAN TLS Server\nRFC 1918 :18495"]
  end

  Ext["Chrome / Edge Extension\n(Manifest V3)"]
  Agent["Companion Agent\n(Win / Linux / macOS)"]
  Relay["Untrusted Signaling Relay\n(Cloudflare Worker / Node ws)"]
  Peer["Remote Helper / Recipient\n(WebRTC DTLS-SRTP)"]

  UI <-->|Zod IPC| Main
  Pill <-->|validatePillSender| Main
  Main -->|stdio| Helper
  Main <--> DB
  Main <--> Anchor
  Ext <-->|"Host + Origin + timingSafeEqual"| Bridge
  Bridge <--> Main
  Agent <-->|"TLS certFp pinned"| LAN
  LAN <--> Main
  Main <-->|"No secret k · No media"| Relay
  Relay <--> Peer
  Main <==>|"E2E WebRTC Media + DataChannels\n(0:ctl 1:ptr 2:inp 3+:xfer)"| Peer
```

---

## Quick Start

### Option A — 1-Click Download & Install (Recommended for Users)

1. **[Download `CyberShield.Setup.1.1.0.exe` (Windows 10/11 x64)](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/CyberShield.Setup.1.1.0.exe)** — direct 1-click NSIS installer.
   - *(Optional)* [`cybershield-extension.zip`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/cybershield-extension.zip) (Chrome / Edge Manifest V3 extension) and [`SHA256SUMS.txt`](https://github.com/Detox10/cybershield-/releases/download/v1.1.0-rc5/SHA256SUMS.txt) are also on the [Releases page](https://github.com/Detox10/cybershield-/releases/tag/v1.1.0-rc5).
2. Double-click `CyberShield.Setup.1.1.0.exe` — it installs automatically and launches CyberShield in 1 click. *(If Windows SmartScreen shows a prompt because the binary is unsigned, click **More info → Run anyway**.)*
3. Verify the installer hash in PowerShell (optional):
   ```powershell
   Get-FileHash "CyberShield.Setup.1.1.0.exe" -Algorithm SHA256
   ```
4. *(Optional)* Extract `cybershield-extension.zip` and load it in Chrome/Edge **Extensions → Developer Mode → Load unpacked**.

> **Note:** CyberShield requires Electron IPC for telemetry, diagnostics, file scanning, SQLite storage, and Remote Support. Opening `http://localhost:3000` in a standard browser intentionally shows a browser-only notice.

### Option B — Build & Verify from Source

**Prerequisites:** Windows 10/11, Node.js `>= 20`, and built-in .NET Framework 4 `csc.exe` (included with Windows — **no Visual Studio / MSVC build tools required**).

```powershell
# 1. Install dependencies
npm ci

# 2. Type-check and lint
npx tsc --noEmit
npm run lint

# 3. Build Prisma client, static Next.js export, CSP script hashes & cs-input-helper.exe
npm run build
npm run sbom

# 4. Run full automated verification (isolated temporary SQLite DBs; %APPDATA% untouched)
npm run test:unit
node tests/electron_runtime_smoke.js
node tests/electron_e2e_prompt7.js

# 5. Package unpacked Windows build & run fail-closed security/fuses/boot gate
npm run pack
node scripts/release_verify.js --packaged

# 6. (Optional) Build NSIS installer & extension archive
npm run dist
node scripts/package_extension.js
node scripts/release_verify.js --skip-packaged
```

---

## Cross-Network Remote Support

1. **Same Wi-Fi / LAN:** Works directly out of the box with zero external servers (`:18495` TLS-pinned).
2. **Different Networks / Internet:** Deploy the included stateless signaling relay in [`relay/`](relay/) (Cloudflare Workers + Durable Objects, or Node.js `ws` self-host) following [docs/RELAY_DEPLOY.md](docs/RELAY_DEPLOY.md), then enter its URL under **Settings → Remote Support Network & Privacy**.
3. **Strict Symmetric NATs / Privacy Mode:** Optionally configure `coturn` using [docs/TURN_SETUP.md](docs/TURN_SETUP.md) so peers relay cleanly with their IP addresses hidden.

During every session:
- **Scam Safety Interstitial** blocks invite creation & approval until confirmed.
- **View-Only** is always the starting mode; remote control is a separate toggle with an instant kill switch.
- **Never-Silent Clipboard:** Click **Send Clipboard** to push `<= 16,384` chars over `0:ctl`; the other peer must click **Copy to My Clipboard**. Only `charCount` and a SHA-256 prefix are audited.
- **View-Only Laser Pointer:** Helper can highlight areas on the screen over `1:ptr` without sending OS clicks (`1500 ms` auto-fade).

---

## Security Model

| Layer | Protection |
| :--- | :--- |
| **Renderer & CSP** | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, non-`app://-/` navigation blocked, SHA-256 hash-locked `script-src` (`zero 'unsafe-inline'` / `'unsafe-eval'`). |
| **Packaged Binary Fuses** | Flipped via `scripts/afterPack_fuses.js`: `RunAsNode=DISABLE`, `EnableNodeOptionsEnvironmentVariable=DISABLE`, `EnableNodeCliInspectArguments=DISABLE`, `GrantFileProtocolExtraPrivileges=DISABLE`, `EnableCookieEncryption=ENABLE`, `EmbeddedAsarIntegrityValidation=ENABLE`, `OnlyLoadAppFromAsar=ENABLE`. |
| **Window & Input Protection** | `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`) on every `BrowserWindow`, `inputLock` during approval/file/reconnect prompts, `--exclude-pid` self-click drop, monotonic `controlEpoch`, and synchronous `relall` release on revoke/stop. |
| **Secrets & Backups** | API keys, LAN TLS private keys (`lan-key.enc`), and audit anchors (`audit_anchor.enc`) encrypted via OS `safeStorage` (DPAPI) with explicit fallback reporting. `.csbackup v2` uses `scrypt (N=131072, r=8, p=1)` + `AES-256-GCM` with AAD header authentication (`v1` compatible). |
| **Audit Chain** | Append-only SHA-256 chained SQLite tables (`policy_audit`, `remote_support_audit`), out-of-band tail-truncation detection, and Ed25519 **Peer Cross-Witness Audit Digests** (`AUDIT_WITNESS`). |
| **Local Bridges** | Extension Bridge (`127.0.0.1:18492`) enforces exact `Host`, strict Chromium/Edge extension `Origin`, and constant-time token verification (`timingSafeEqual`). LAN Fleet (`:18495`) refuses Public Wi-Fi and binds only RFC 1918 private IPv4 interfaces. |

---

## Honest Notes & Release Status

- **Code Signing & Windows SmartScreen:** Unsigned community/local builds report `Authenticode=NotSigned` and trigger SmartScreen warnings until signed with a commercial Authenticode or Azure Trusted Signing certificate ([docs/SIGNING.md](docs/SIGNING.md)). Auto-update stays disabled on unsigned builds. Verify release files against `dist/SHA256SUMS.txt`:
  ```powershell
  Get-FileHash "dist\CyberShield Setup 1.1.0.exe" -Algorithm SHA256
  Get-Content dist\SHA256SUMS.txt
  ```
- **Physical 2-PC Manual QA Checklists:** Automated unit, integration, packaged-fuse, and Electron E2E suites pass on a single Windows host. Real multi-PC network, TURN, mixed-DPI/UAC `SendInput`, minimized pill, clipboard, and laser checks are tracked transparently as `PENDING MANUAL VERIFICATION` in:
  - [docs/MULTI_PC_TEST.md](docs/MULTI_PC_TEST.md) (`MPC-01`–`MPC-05`)
  - [docs/INPUT_QA_GUIDE.md](docs/INPUT_QA_GUIDE.md) (`INP-01`–`INP-08`)
  - [docs/PHASE4_QA_GUIDE.md](docs/PHASE4_QA_GUIDE.md) (`P4-01`–`P4-05`)
- **Same-User Threat Boundary:** OS DPAPI (`safeStorage`) protects against casual file theft and DB-only tampering, not malware already running with the exact same Windows user privileges.
- **Dependency Notes:** Some transitive `npm audit` findings (e.g., Next.js 14 → 16 major upgrade) remain pinned intentionally to preserve Next.js 14 static export compatibility with Electron 44.

---

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture & complete `backend/` module map
- [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — Workspace walkthrough, shortcuts & cross-network quick flow
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — STRIDE security threat model & residual risk analysis
- [docs/RELAY_DEPLOY.md](docs/RELAY_DEPLOY.md) — Cloudflare Workers & Node `ws` signaling relay deployment
- [docs/TURN_SETUP.md](docs/TURN_SETUP.md) — Self-hosted `coturn` / TURN configuration guide
- [docs/SIGNING.md](docs/SIGNING.md) — Authenticode & Azure Trusted Signing release pipeline
- [docs/AGENT_PARITY.md](docs/AGENT_PARITY.md) — Cross-platform Companion Agent (`agent/cybershield-agent.js`) guide
- [docs/PERFORMANCE.md](docs/PERFORMANCE.md) — Measured bundle, memory & idle CPU benchmarks
- [docs/QA_LOG.md](docs/QA_LOG.md) — Chronological automated verification & manual QA log
- [CHANGELOG.md](CHANGELOG.md) — Full `v1.1.0` & `v1.0.0` release history
- [docs/sbom.cdx.json](docs/sbom.cdx.json) — Generated CycloneDX 1.5 Software Bill of Materials
