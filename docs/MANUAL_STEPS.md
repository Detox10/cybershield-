# CyberShield 1.0.0 — Manual Verification & Release Steps

All features shipped in CyberShield `1.0.0` are real and never fabricate cloud responses, elevation success, or code-signing states. Complete these manual steps for external infrastructure, dual-PC testing, or commercial release signing.

---

## 1. Two-Machine Fleet & Remote Support (`docs/MULTI_PC_TEST.md`)
- Follow the full dual-PC test protocol in [docs/MULTI_PC_TEST.md](MULTI_PC_TEST.md) to verify LAN HTTPS TLS fingerprint pinning, allowlisted remote diagnostics, pre-capture privacy masking, chunked file transfer, and Kill Switch across two physical machines.

## 2. Internet NAT Traversal (`coturn` TURN Server)
- Follow [docs/TURN_SETUP.md](TURN_SETUP.md) to deploy `coturn` on a TLS-enabled VM and configure `STUN URL`, `TURN URL`, `TURN Username`, and `TURN Password` in **Settings -> OS Keychain API Integrations**.

## 3. Live External API & Key Checks (`scripts/verify-live-services.js`)
- HIBP k-anonymity works keyless; VirusTotal v3 (`VIRUSTOTAL_API_KEY`) and Cloud AI Explainer (`GEMINI_API_KEY` / `OPENAI_API_KEY`) require user API keys (either via environment for CLI verification or stored inside Settings `safeStorage`):
  ```powershell
  $env:VIRUSTOTAL_API_KEY="your_vt_key"
  $env:GEMINI_API_KEY="your_gemini_key"
  node scripts/verify-live-services.js
  ```

## 4. Live Windows UAC Firewall & `winget` Verification
1. Run CyberShield as a standard non-admin user -> open **Incidents -> Remediation Center**.
2. Block TEST-NET IP `203.0.113.45`: deny UAC first (verify status `FAILED`), then approve UAC (verify active `CyberShield-Block-203.0.113.45-IN/OUT` via `netsh advfirewall firewall show rule`), and click **Unblock** (verify `UNDONE`).
3. Open **Diagnostics -> Updates**, click **Check Updates** to verify real `winget upgrade` output, and optionally approve updating a safe user package.

## 5. Commercial Windows Authenticode Signing
- Uncertified local installers (`dist/CyberShield Setup 1.0.0.exe`) report `NotSigned` and trigger Windows SmartScreen warnings.
- Before public distribution, provision an EV/OV certificate or Azure Trusted Signing and run `npm run dist:release` per [docs/SIGNING.md](SIGNING.md).
