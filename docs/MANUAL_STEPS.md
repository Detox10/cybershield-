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
- `dist/CyberShield Setup 0.1.0.exe` is currently `NotSigned`. Obtaining an EV/OV Authenticode certificate (or Azure Trusted Signing / SignPath) is required before public distribution so Windows SmartScreen trusts the binary cleanly.
