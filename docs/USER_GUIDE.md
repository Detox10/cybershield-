# CyberShield 1.0.0 — End-User Guide & 3-Minute Demo Script

## 1. Navigation & Workspaces

CyberShield opens cleanly into a light-first glassmorphism workspace (toggle Light/Dark theme via the bottom-left moon/sun switch on the floating navigation rail).

| Section | Purpose & Key Capabilities |
| --- | --- |
| **Overview** | Live Defender/Firewall/Secure Boot health posture hero card, rolling 60-sample CPU/RAM/Network trends, and recent SQLite activity rail. |
| **Threat Graph** | Draggable node-link topology of running OS processes, netstat sockets, and email threat sensors with timeline scrubbing & Alert Drawer inspection. |
| **Diagnostics** | Multi-tab host inspector: **Posture & Fixes**, **Hardware & SMART**, **Startup & Tasks** (consent-gated HKCU startup & scheduled task toggles), **Event Log** (`Application`/`System`/`Security`), **Updates** (`winget`), and **Network Monitor** (listening sockets, process names, offline GeoIP prefix lookup). |
| **File Scanner** | Streaming SHA-256 hashing, PE32/PE32+ header + `W+X` entropy inspection, Windows Authenticode publisher check, recursive scheduled/manual folder scans, VirusTotal lookup (if API key configured), Quarantine Vault restore/delete, and CSV/JSON history export. |
| **Email Security** | Local RFC 5322 `.eml` analyzer (SPF/DKIM/DMARC, brand lookalikes, attachment magic-bytes/SHA-256) and encrypted OAuth Gmail/Outlook mailbox sync. |
| **Incidents** | Kanban board (`New` → `Investigating` → `Contained` → `Resolved`), DataTable view, analyst notes, CSV/JSON/Print export, plus embedded **Remediation Center** (`Block IP` UAC firewall rules, safe `Kill Process`, allowlists, blocked senders, and 1-click Undo). |
| **My Devices** | Opt-in HTTPS LAN Fleet Receiver (`:18495`), one-time CSPRNG enrollment codes (`CS-*`) with TLS SHA-256 fingerprint pinning, live telemetry badges, allowlisted `COLLECT_SYSTEM_DIAGNOSTICS` drawer, and instant revocation. |
| **Remote Support** | Attended WebRTC screen sharing (`SUP-*` or 9-digit PIN), Recipient consent panel, pre-capture Privacy Mask, live DataChannel Chat & SHA-256 verified File Transfer, Connection Diagnostics (`RTT`/bitrate), optional consented Remote Control, and Kill Switch. |
| **Compute Pool** | Default-`OFF` bounded `worker_threads` worker (`SHA256_BATCH_VERIFY`, `ENTROPY_INDICATOR_SCAN`, `FILE_HASH_MANIFEST`, `LOG_PATTERN_SCAN`) enforcing AC power, idle time, V8 `maxRamMb`, bandwidth cap, allowed hours, and CPU-seconds Credit Ledger. |
| **Security Toolkit** | Wi-Fi/DNS audit, keyless HIBP k-anonymity password breach check, AI/heuristic Alert Explainer, and 1-click **7-Day Weekly PDF Report** generator. |
| **System Map** | Live 8-node IPC subsystem dependency map measuring real latency across SQLite, Telemetry Engine, Resource Governor, Diagnostics, Email Engine, and Extension Bridge. |
| **Settings** | Theme & Resource Governor controls, OS Keychain API keys (`safeStorage`), Notification Channels (Desktop, Webhook HMAC, Telegram, SMTP TLS/STARTTLS) with **Send Test**, Offline GeoIP CSV loader, Automated Weekly PDF toggle, encrypted `.csbackup` Export/Restore, **"Verify audit log integrity"**, and **"Delete all my data"**. |

---

## 2. Global Shortcuts & Controls

- **`Ctrl+K` / `Cmd+K`**: Open Global Command Palette (search pages, correlated alerts, incidents, scans, emails, devices, or trigger actions).
- **`Ctrl+/` or `?`**: Open Keyboard Shortcuts dialog.
- **`Esc`**: Close Command Palette, Alert Drawer, Notification Center, or modals.
- **Notification Center (Bell Icon)**: Trigger **Scan Rules** on demand, or **Ack**, **Snooze 1h**, and **Clear** persisted correlated alerts inline.

---

## 3. Backups (`.csbackup`) & Audit Chain Verification

1. **Encrypted Backups**: In **Settings → Privacy, Retention & Backup**, enter a passphrase (min 6 chars) and click **Export .csbackup** to save a `v2` `scrypt` (`N=131072` / `2^17`, `r=8`, `p=1`, explicit `maxmem`) + `AES-256-GCM` authenticated archive with header integrity verification. **Restore .csbackup** also remains backwards-compatible with legacy `v1` (`N=16384`) backups.
2. **Audit Integrity**: In **Settings → Tamper-Evident Audit Log Integrity & Trail**, click **Verify audit log integrity** to walk every row in `policy_audit` and `remote_support_audit` verifying SHA-256 links from `GENESIS`.

---

## 4. Real 3-Minute Demo Script (Zero Simulated Data)

1. **0:00 — Host Posture & System Map**: Start on **Overview**, point out the live CPU/RAM metrics and Windows Security Posture score, then click **System Map** to show all 8 live subsystems measured directly from SQLite and IPC.
2. **0:45 — File Scanner & PE/Authenticode Inspection**: Open **File Scanner**, select any `.exe` (e.g., `C:\Windows\System32\notepad.exe` or a local binary), inspect computed SHA-256, PE sections/ASLR/DEP flags, and Windows Authenticode signature, and export CSV.
3. **1:30 — Diagnostics & Alert Rules**: Open **Diagnostics → Network Monitor**, inspect real `LISTENING`/`ESTABLISHED` TCP sockets with process names, test an offline IP lookup (`192.168.1.1`), and click **Notification Center → Scan Rules**.
4. **2:15 — Security Toolkit & Audit Chain**: Open **Security Toolkit → Security Report** and click **Generate 7-Day PDF**, then switch to **Settings** and click **Verify audit log integrity** to prove the SHA-256 audit chain passes.
