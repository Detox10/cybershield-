# CyberShield 1.0.0 — Endpoint Security, Remote Support & Bounded Compute Workstation

CyberShield (`v1.0.0`) is an offline-first Windows desktop security workstation built with **Electron 44**, **Next.js 14 (static export)**, **React 18**, **TypeScript**, **Tailwind CSS**, **Prisma + SQLite (`v4`)**, and zero-external-dependency Node.js security & OS inspection modules.

---

## Core Capabilities

- **Posture, Telemetry & Alert Correlation (`Overview`, `AlertEngine`, `System Map`)**:
  - Live Windows Defender, Firewall, UEFI Secure Boot checks, rolling 60-sample CPU/RAM/Network monitor, 8-node real IPC System Intelligence Map, and 7 SQLite-persisted correlation rules (`NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, `LARGE_OUTBOUND_TRANSFER`) dispatching real Desktop, HMAC Webhook, Telegram, or TLS/STARTTLS SMTP notifications.
- **System Admin Tools & Network Monitor (`Diagnostics`)**:
  - Hardware SMART disk & battery telemetry, Windows Event Log viewer (`Application`/`System`/`Security`), consent-gated HKCU Startup & Scheduled Task manager, Windows `winget` update checker/upgrader, enhanced TCP `LISTENING`/`ESTABLISHED` monitor with process names, and offline GeoIP CSV CIDR/range prefix lookup.
- **File Scanner, Native PE/Authenticode & Quarantine Vault (`File Scanner`)**:
  - Streaming SHA-256, PE32/PE32+ header & `W+X` entropy inspector (`backend/peAnalyzer.js`), Windows Authenticode check, YARA-style & directory catch-up scheduled scans, optional VirusTotal lookup, XOR-neutralized Quarantine Vault, and CSV/JSON exports.
- **Email Phishing Defense & Manifest V3 Extension (`Email Security`, `extension/`)**:
  - RFC 5322 `.eml` analyzer, SPF/DKIM/DMARC evaluation, Punycode/homoglyph brand detection, OAuth Gmail/Outlook sync (`safeStorage`), and Chrome/Edge Webmail Extension calling the hardened `127.0.0.1:18492` bridge.
- **Incident Kanban, Encrypted Backups & Consent-Gated Remediation (`Incidents`, `Remediation Center`, `Settings`)**:
  - Persistent SQLite Kanban stages (`NEW`/`INVESTIGATING`/`CONTAINED`/`RESOLVED`), UAC-delegated `netsh` IP firewall blocking + Undo, safe PID-reuse-checked `Kill Process`, allowlists, blocked senders, SHA-256 chained `policy_audit`, and passphrase-encrypted `.csbackup` (`v2: scrypt N=131072 / 2^17, r=8, p=1` + `AES-256-GCM` with `v1 N=16384` compatibility).
- **Multi-Device Fleet & Attended Remote Support (`My Devices`, `Remote Support`)**:
  - Opt-in LAN HTTPS receiver (`:18495`) with self-signed TLS & SHA-256 fingerprint pinning, single-use `CS-*`/`SUP-*` codes, zero-shell cross-platform Companion Agent (`agent/cybershield-agent.js`), consent-gated WebRTC screen sharing (`viewOnly: true` default), Privacy Mask, SHA-256 verified DataChannel file transfer, `coturn` TURN config, and Kill Switch.
- **Opt-In Bounded Compute Pool & Security Toolkit (`Compute Pool`, `Security Toolkit`)**:
  - Default-`OFF` isolated `worker_threads` worker enforcing AC power, idle threshold, V8 `maxRamMb`, bandwidth cap, schedule window, CPU-seconds Credit Ledger, keyless HIBP k-anonymity check, AI/heuristic Alert Explainer, and 7-day A4 PDF Security Reports.

---

## Development, Testing & Release Build

```powershell
# Type-check & lint
npx tsc --noEmit
npm run lint

# Build Prisma client + Next.js static export + CSP script SHA-256 hashes
npm run build

# Run all automated tests (isolated temporary SQLite DB; %APPDATA% untouched)
Get-ChildItem tests -Filter *.test.js | ForEach-Object { node $_.FullName }
node tests/electron_runtime_smoke.js
node tests/electron_e2e_prompt7.js
node scripts/verify-live-services.js

# Build Windows NSIS installer, extension zip & verify SHA-256 checksums
npm run dist
node scripts/package_extension.js
npm run dist:checksums
```

---

## Security & Release Integrity Notice

- **Strict Renderer Sandbox & Hash-Locked CSP**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, non-`app://-/` navigation denied, Zod IPC validation, and computed script `'sha256-...'` CSP (`zero 'unsafe-inline'` in `script-src`).
- **Windows SmartScreen & Checksum Verification**: Community/dev builds (`npm run dist`) are **`NotSigned`** until signed with a commercial Authenticode / Azure Trusted Signing certificate (`docs/SIGNING.md`), and auto-update remains disabled on unsigned builds. Verify build integrity via `dist/SHA256SUMS.txt`:
  ```powershell
  Get-FileHash "dist\CyberShield Setup 1.0.0.exe" -Algorithm SHA256
  Get-Content dist\SHA256SUMS.txt
  ```
- **Honest Capability Bounds**: Offline Argon2id local password vault is disabled (`ERR_CRYPTO_ARGON2_NOT_SUPPORTED` on Electron `v24.21.0` Node runtime without MSVC C++ build tools); GPU compute reports unavailable without CUDA/ROCm worker binaries. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/PERFORMANCE.md](docs/PERFORMANCE.md), [docs/USER_GUIDE.md](docs/USER_GUIDE.md), and [docs/MANUAL_STEPS.md](docs/MANUAL_STEPS.md).
