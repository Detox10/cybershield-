# CyberShield 1.1.0 — End-User Guide & Feature Overview

## 1. Navigation & Workspaces

CyberShield opens into a light-first glassmorphism workspace (toggle Light/Dark theme via the bottom-left moon/sun switch on the floating navigation rail).

| Section | Purpose & Key Capabilities |
| --- | --- |
| **Overview** | Live Defender/Firewall/Secure Boot health posture hero card, rolling 60-sample CPU/RAM/Network trends, and recent SQLite activity rail. |
| **Threat Graph** | Draggable node-link topology of running OS processes, netstat sockets, and email threat sensors with timeline scrubbing & Alert Drawer inspection. |
| **Diagnostics** | Multi-tab host inspector: **Posture & Fixes**, **Hardware & SMART**, **Startup & Tasks** (consent-gated HKCU startup & scheduled task toggles), **Event Log**, **Updates** (`winget`), and **Network Monitor** (listening sockets, process names, offline GeoIP lookup). |
| **File Scanner** | Streaming SHA-256 hashing, PE32/PE32+ header + `W+X` entropy inspection, Windows Authenticode publisher check, scheduled/manual folder scans, VirusTotal lookup (optional API key), Quarantine Vault, and CSV/JSON export. |
| **Email Security** | Local RFC 5322 `.eml` analyzer (SPF/DKIM/DMARC, brand lookalikes, attachment magic-bytes/SHA-256) and encrypted OAuth Gmail/Outlook mailbox sync. |
| **Incidents** | Persistent Kanban board (`New` → `Investigating` → `Contained` → `Resolved`), DataTable view, notes, CSV/JSON/Print export, plus embedded **Remediation Center** (`Block IP`, safe `Kill Process`, allowlists, blocked senders, and Undo). |
| **My Devices** | Opt-in LAN Fleet Receiver (`:18495`, automatically blocks Public Wi-Fi and binds only private RFC 1918 interfaces), single-token `CSENROLL1` device pairing with TLS SHA-256 pinning, configurable idle auto-off, allowlisted `COLLECT_SYSTEM_DIAGNOSTICS`, and instant revocation. |
| **Remote Support** | Cross-network & LAN screen sharing (**View-Only** default): Base32 invite link (`cybershield://join#...`), offline QR code, or 9-digit dictation code with mandatory Scam Safety Interstitial, Ed25519 + DTLS channel binding / 6-digit SAS verification, adaptive `Sharp Text`/`Balanced`/`Smooth` presets, auto-reconnect, floating always-on-top Recipient Control Pill, optional native low-latency remote input control, pre-capture Privacy Mask, chunked SHA-256 file transfer, explicit confirmation-gated **Send Clipboard**, View-Only **Helper Laser Pointer**, and Ed25519 **Cross-Witnessed** session audit exports. |
| **Security Toolkit** | Wi-Fi/DNS audit, keyless HIBP k-anonymity password breach check, AI/heuristic Alert Explainer, and 1-click **7-Day Weekly PDF Report** generator. |
| **System Map** | Live 8-node IPC subsystem dependency map measuring real latency across SQLite, Telemetry Engine, Resource Governor, Diagnostics, Email Engine, and Extension Bridge. |
| **Settings** | Theme & Resource Governor controls, **Remote Support Network & Privacy** (Relay Kill Switch, Custom Relay URL, Privacy Mode), **Labs (Experimental)** toggle for Compute Pool, OS Keychain API keys (`safeStorage`), Notification Channels (Desktop, Webhook HMAC, Telegram, SMTP TLS/STARTTLS), Offline GeoIP CSV loader, encrypted `.csbackup`, **"Verify audit log integrity"** (with encrypted `audit_anchor.enc` check), and **"Delete all my data"**. |

---

## 2. Global Shortcuts & Controls

- **`Ctrl+K` / `Cmd+K`**: Open Global Command Palette (search workspaces, alerts, incidents, scans, emails, devices, or trigger quick actions).
- **`Ctrl+/` or `?`**: Open Keyboard Shortcuts dialog.
- **`Esc`**: Close Command Palette, Alert Drawer, Notification Center, or modals.
- **Notification Center (Bell Icon)**: Trigger **Scan Rules** on demand, or **Ack**, **Snooze 1h**, and **Clear** persisted correlated alerts inline.

---

## 3. Remote Support Quick Workflow (Across Different Networks)

1. **Get Help (Recipient)**: Check the mandatory scam safety box and click **Create Help Invite** to get a 1-click **Invite Link** (`cybershield://join#...`), offline **QR Code**, or **9-digit phone code** (10-minute expiry).
2. **Help Someone (Helper)**: Paste the invite link or enter the 9-digit code. If using a 9-digit phone code, read the **6-digit verification code (SAS)** aloud to confirm both computers match.
3. **Approve & Collaborate**: The Recipient picks the screen to share and clicks **Approve (Start View-Only Sharing)**. Sharing always starts **View-Only**. During the session:
   - Both peers can use **Laser Pointer** (Helper points without clicking OS windows), **Send Clipboard** (receiving peer must explicitly click **Copy to My Clipboard**), Encrypted Chat, or accepted File Transfer.
   - The always-on-top **Recipient Control Pill** stays visible even when CyberShield is minimized so **Pause Control** or **Stop Sharing** is always 1 click away.
   - If physical desktop QA checklists are needed before release, see [docs/MULTI_PC_TEST.md](docs/MULTI_PC_TEST.md), [docs/INPUT_QA_GUIDE.md](docs/INPUT_QA_GUIDE.md), and [docs/PHASE4_QA_GUIDE.md](docs/PHASE4_QA_GUIDE.md).

---

## 4. Backups (`.csbackup`) & Audit Chain Verification

1. **Encrypted Backups**: In **Settings → Privacy, Retention & Backup**, enter a passphrase (min 6 chars) and click **Export .csbackup** to save a `v2` `scrypt` (`N=131072` / `2^17`, `r=8`, `p=1`) + `AES-256-GCM` AAD-authenticated archive including audit anchor metadata (with backwards-compatible `v1` restore).
2. **Audit Integrity**: In **Settings → Tamper-Evident Audit Log Integrity & Trail**, click **Verify audit log integrity** to verify SHA-256 links across `policy_audit` and `remote_support_audit` against the out-of-band `audit_anchor.enc` head anchor and inspect `"Cross-Witnessed"` Remote Support receipts.
