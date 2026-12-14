# CyberShield 1.1.0 — Endpoint Security, Cross-Network Remote Support & Diagnostics Workstation

CyberShield (`v1.1.0`) is an offline-first Windows desktop endpoint security and zero-trust attended remote support workstation built with **Electron 44**, **Next.js 14 (static export)**, **React 18**, **TypeScript**, **Tailwind CSS**, **Prisma + SQLite (`v6`)**, and zero-external-native-addon Node.js + .NET Framework modules.

---

## Core Capabilities

- **Posture, Telemetry & Alert Correlation (`Overview`, `AlertEngine`, `System Map`)**:
  - Live Windows Defender, Firewall, UEFI Secure Boot checks, rolling 60-sample CPU/RAM/Network monitor, 8-node real IPC System Intelligence Map, and 7 SQLite-persisted correlation rules (`NEW_LISTENING_PORT`, `UNSIGNED_STARTUP_ITEM`, `DEFENDER_DISABLED`, `FIREWALL_OFF`, `FAILED_LOGON_SPIKE`, `NEW_SCHEDULED_TASK`, `LARGE_OUTBOUND_TRANSFER`) dispatching real Desktop, HMAC Webhook, Telegram, or TLS/STARTTLS SMTP notifications.
- **Cross-Network Attended Remote Support (`Remote Support`, `relay/`)**:
  - Works seamlessly across different networks via the stateless untrusted WebSocket signaling relay (`relay/worker.ts` or `relay/node-server.js`, with TURN credential brokering) **or** on the same Wi-Fi/LAN via TLS-pinned HTTPS (`:18495`).
  - Shareable Base32 fragment-secret invite links (`cybershield://join#<token>`), offline SVG QR codes, and 9-digit dictation codes protected by scam safety interstitials, ephemeral Ed25519 + DTLS-fingerprint channel binding, and 6-digit SAS confirmation.
  - WebRTC IP leak protection (`default_public_interface_only` / `disable_non_proxied_udp`), adaptive `contentHint="detail"` video presets (`Sharp Text` / `Balanced` / `Smooth Motion`), automatic ICE restart + bounded `resumeToken` signaling recovery, hardened always-on-top floating Recipient Control Pill (`setContentProtection(true)`), explicit one-way **Send Clipboard** (confirmation-gated, redacted audit), View-Only **Helper Laser Pointer** over `1:ptr`, negotiated DataChannels (`0:ctl`, `1:ptr`, `2:inp`, `3+:xfer-*`), and Ed25519 **Peer Cross-Witness Audit Digests** (`AUDIT_WITNESS`).
- **Native-Free Low-Latency Remote Input (`native/input-helper/`, `backend/inputBridge.js`)**:
  - Persistent stdio `.NET Framework` C# helper (`cs-input-helper.exe`, built with built-in `csc.exe` — zero MSVC / `node-gyp`), fail-closed SHA-256 verification before spawn, `PerMonitorV2` multi-monitor & mixed-DPI mapping, `60 Hz` mouse coalescing, rolling rate-cap auto-revoke, `inputLock` + CyberShield self-click protection (`C1`), monotonic `controlEpoch` + synchronous `relall` flush (`C5`), and live UIPI / secure-desktop pause banners.
- **System Admin Tools & Network Monitor (`Diagnostics`)**:
  - Hardware SMART disk & battery telemetry, Windows Event Log viewer (`Application`/`System`/`Security`), consent-gated HKCU Startup & Scheduled Task manager, Windows `winget` update checker/upgrader, enhanced TCP `LISTENING`/`ESTABLISHED` monitor with process names, and offline GeoIP CSV CIDR/range prefix lookup.
- **File Scanner, Native PE/Authenticode & Quarantine Vault (`File Scanner`)**:
  - Streaming SHA-256, PE32/PE32+ header & `W+X` entropy inspector (`backend/peAnalyzer.js`), Windows Authenticode check, YARA-style & directory catch-up scheduled scans, optional VirusTotal lookup, XOR-neutralized Quarantine Vault, and CSV/JSON exports.
- **Email Phishing Defense & Manifest V3 Extension (`Email Security`, `extension/`)**:
  - RFC 5322 `.eml` analyzer, SPF/DKIM/DMARC evaluation, Punycode/homoglyph brand detection, OAuth Gmail/Outlook sync (`safeStorage`), and Chrome/Edge Webmail Extension calling the DNS-rebinding-hardened `127.0.0.1:18492` bridge.
- **Incidents, Fleet & Labs (`Incidents`, `My Devices`, `Settings`)**:
  - Persistent SQLite Kanban stages, UAC-delegated `netsh` IP firewall blocking + Undo, safe PID-reuse-checked `Kill Process`, Public-Wi-Fi-refusing & RFC 1918 private-IP-bound LAN Fleet Receiver with single-token `CSENROLL1` enrollment, `v2 scrypt (N=131072)` `.csbackup`, anchored tamper-evident SQLite hash chains (`audit_anchor.enc` + WAL mode), and default-hidden Labs toggle for the experimental Compute Pool.

---

## Development, Testing & Release Verification

```powershell
# Type-check & lint
npx tsc --noEmit
npm run lint

# Build Prisma client + Next.js static export + CSP hashes + native/input-helper binary
npm run build
npm run sbom

# Run full unit suite (44 tests using isolated temporary SQLite DBs; %APPDATA% untouched) & Electron E2E
npm run test:unit
node tests/electron_runtime_smoke.js
node tests/electron_e2e_prompt7.js

# Package unpacked Windows build & run fail-closed packaged release verification
npm run pack
node scripts/release_verify.js --packaged
```

---

## Security & QA Notice

- **Packaged Electron Fuses & CSP**: Production packages flip `@electron/fuses` via `scripts/afterPack_fuses.js` (`RunAsNode=DISABLE`, `EnableNodeOptionsEnvironmentVariable=DISABLE`, `EnableNodeCliInspectArguments=DISABLE`, `GrantFileProtocolExtraPrivileges=DISABLE`, `EnableCookieEncryption=ENABLE`, `EmbeddedAsarIntegrityValidation=ENABLE`, `OnlyLoadAppFromAsar=ENABLE`) alongside `sandbox: true`, `setContentProtection(true)` on every `BrowserWindow`, and SHA-256 locked `script-src` CSP.
- **Windows SmartScreen & Checksums**: Unsigned dev/community installers (`npm run dist`) report `Authenticode=NotSigned` until signed per [docs/SIGNING.md](docs/SIGNING.md). Verify installer checksums via `dist/SHA256SUMS.txt`.
- **Manual Physical QA Guides**: Multi-PC network/TURN, mixed-DPI multi-monitor `SendInput`/UAC, floating Recipient Pill, Send Clipboard, and Laser Pointer real-hardware test matrices are maintained in [docs/MULTI_PC_TEST.md](docs/MULTI_PC_TEST.md), [docs/INPUT_QA_GUIDE.md](docs/INPUT_QA_GUIDE.md), and [docs/PHASE4_QA_GUIDE.md](docs/PHASE4_QA_GUIDE.md).
- **Additional Docs**: See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/RELAY_DEPLOY.md](docs/RELAY_DEPLOY.md), [docs/PERFORMANCE.md](docs/PERFORMANCE.md), and [docs/USER_GUIDE.md](docs/USER_GUIDE.md).
