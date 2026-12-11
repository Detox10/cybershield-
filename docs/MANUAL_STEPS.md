# CyberShield 2.0 — Required Manual & Infrastructure Steps

The features in this repository are implemented honestly without mocked external responses. Actions that require external cloud infrastructure, physical dual-PC hardware, API keys, or commercial certificates are documented here.

---

## 1. Multi-PC Internet Remote Support (`coturn` TURN Server)
- **Why manual step needed**: Symmetric NATs on separate home/office networks cannot traverse WebRTC P2P directly without an internet-reachable TURN relay server.
- **How to enable**: Follow [docs/TURN_SETUP.md](TURN_SETUP.md) to run `coturn` on your own public VM and save the `stun:` / `turns:` URL + HMAC secret in **Settings -> Keychain Integrations**.

## 2. Multi-PC Live Verification
- **Why manual step needed**: Automated CI on a single host cannot physically test streaming across two separate LAN PCs or NATs.
- **How to verify**:
  1. Launch CyberShield on **PC A** (Helper) and **PC B** (Recipient) on the same LAN.
  2. Enable the opt-in HTTPS LAN Receiver on **PC A** and generate a Support Invite (`SUP-*` or 9-digit PIN + Host TLS SHA-256 Fingerprint).
  3. On **PC B**, enter `https://<PC_A_IP>:18495`, paste the TLS SHA-256 fingerprint, verify Helper identity, toggle **Privacy Masking**, click **Approve View-Only Screen Share**, exchange chat messages + a test file, verify `Connection Diagnostics` reports live RTT/bitrate, and test the **Stop Sharing** Kill Switch.

## 3. External API Keys (Optional Cloud Lookups)
- Configure personal keys inside **Settings -> OS Keychain API Integrations** (protected by Electron `safeStorage`):
  - **VirusTotal v3 Key**: Required for cloud multi-engine SHA-256 lookups in File Scanner & Received Support File verification.
  - **Gemini / OpenAI Key**: Optional for cloud AI Alert Explainer (offline deterministic analyzer runs automatically when unconfigured).

## 4. Windows Installer Code-Signing (Flaw #12)
- `dist/CyberShield Setup 0.1.0.exe` is currently `NotSigned`. Obtaining an EV/OV Authenticode certificate (or Azure Trusted Signing / SignPath) is required before public distribution so Windows SmartScreen trusts the binary cleanly and auto-updates (`backend/updateManager.js`) can be enabled. Follow [docs/SIGNING.md](SIGNING.md) (`CSC_LINK`, `CSC_KEY_PASSWORD`, `npm run dist:release`, and `dist/SHA256SUMS.txt` verification).

## 5. Live Windows UAC Firewall Block / Unblock Verification (Flaw #8)
- **Why manual step needed**: Automated unit tests mock `netsh.exe` / UAC prompts so CI never mutates your live host firewall or stalls on Windows UAC overlays.
- **How to verify on Windows**:
  1. Confirm CyberShield runs unprivileged (normal Windows user token — NOT Run as Administrator).
  2. Navigate to **Incidents -> Remediation Center** (or select a Remote Endpoint node in **Threat Graph**).
  3. Enter an isolated test IP (e.g., `203.0.113.45` TEST-NET-3) and click **Block IP via Firewall**.
  4. Verify the explicit consent modal explains the `CyberShield-Block-203.0.113.45-IN` / `-OUT` rules and click **Block IP (UAC)**.
  5. Test **UAC Denial**: click **No** on the Windows UAC prompt -> confirm the action logs status **`FAILED`** in Remediation Action History and does **NOT** appear under Active Firewall Blocks.
  6. Test **UAC Approval**: repeat and click **Yes** on the UAC prompt -> verify `netsh advfirewall firewall show rule name=CyberShield-Block-203.0.113.45-IN` in PowerShell shows the active `Block` rule, then click **Unblock** (confirm UAC) and verify the rule is deleted and status transitions to **`UNDONE`**.
