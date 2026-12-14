# CyberShield 1.1.0 — System Architecture

CyberShield is an offline-first Windows endpoint security, telemetry, diagnostics, and zero-trust cross-network attended remote support workstation. Local host operations execute strictly on-device, while cross-network Remote Support peers connect end-to-end via WebRTC DTLS-SRTP authenticated through an untrusted signaling relay.

---

## 1. High-Level Stack & Runtime Boundaries

| Layer | Technology | Responsibility |
| --- | --- | --- |
| **Desktop Host** | Electron `^44.4.5` (`main.js`, `preload_pill.js`) | Privileged IPC controller, single-instance & Zod-validated `cybershield://` deep-link guard, `app://-/` protocol handler, hash-locked CSP injection, `setContentProtection(true)` window hardening, `InputBridge` supervisor, WebRTC IP handling policy, hardened floating Recipient Control Pill (`backend/recipientPillManager.js`), TLS LAN server (`:18495`), DNS-rebinding-hardened Extension Bridge (`127.0.0.1:18492`) |
| **IPC Isolation Bridge** | `preload.js` + `preload_pill.js` + `src/components/IpcProvider.tsx` | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, Zod schema validation (`backend/ipcValidation.js`), `validateSender(event)` (`app://-/`) & `validatePillSender(event)` |
| **Native-Free Input Helper** | C# `.NET Framework 4` (`native/input-helper/Program.cs` -> `cs-input-helper.exe`) | Long-lived `PerMonitorV2` stdio Win32 `SendInput` daemon compiled via built-in `csc.exe`, SHA-256 verified before spawn (`out/cs-input-helper.hash.json`), enforcing `--exclude-pid`, UIPI/secure-desktop pause detection, and `Ctrl+Alt+Del` rejection |
| **Frontend Workspace** | Next.js `14.2.24` (static export `out/`) + React 18 + TypeScript + Tailwind CSS + Framer Motion + Zustand | Glassmorphism Light/Dark UI (`#2F5BFF` accent), `next/dynamic` code splitting, `DataTable` virtualization, offline ISO/IEC 18004 SVG QR generator (`src/lib/qrCodeSvg.ts`), adaptive WebRTC stream/reconnect controllers (`supportStreamController.ts`, `supportReconnectController.ts`, `supportInputProtocol.ts`, `supportCollabTools.ts`) |
| **Persistence Engine** | SQLite WAL via Prisma `^5.14.0` (`%APPDATA%\cybershield\cybershield.db`) + `backend/persistenceStore.js` (`v6`) | `connection_limit=1`, `busy_timeout=5000`, `synchronous=NORMAL`, SHA-256 append-only audit chains (`policy_audit`, `remote_support_audit`) paired with `safeStorage`-encrypted `audit_anchor.enc` head anchor sidecar + idle-only deferred `VACUUM` |
| **Signaling Relay (`relay/`)** | Cloudflare Worker + Durable Objects (`worker.ts`, `room.ts`) & Node.js `ws` (`node-server.js`) | Untrusted stateless-by-design WebSocket rendezvous (`POST /v1/rooms`, `WS /v1/rooms/:id`, membership-gated `POST /v1/turn`), never seeing invite secret `k`, screen pixels, clipboard data, or input frames |
| **Browser Defense** | Manifest V3 WebExtension (`extension/`) | Gmail/Outlook DOM heuristic analyzer calling `127.0.0.1:18492` with strict extension `Origin`, `Host: 127.0.0.1:<port>`, and constant-time token checks |

---

## 2. Backend Module Map (`backend/`)

- **`telemetry.js`, `resourceGovernor.js` & `psQueue.js`**:
  - Host CPU, RAM, disk, and netstat sockets (`ESTABLISHED`/`LISTENING` with PID resolution), governed by `ResourceGovernor` (`NORMAL` / `BALANCED` / `LOW_RESOURCE`) and `psQueue.js` (`maxConcurrent = 2`, TTL cache, window-hidden pause).
- **`diagnostics.js`, `systemAdminTools.js` & `systemHealth.js`**:
  - Windows Defender, Firewall, UEFI Secure Boot, SMART disk/battery telemetry, `ConsentConfirmDialog`-gated Startup/Task toggles, `winget` update checker/upgrader, Windows Event Log viewer, Offline GeoIP binary CIDR index, and 8-node health collector.
- **`extendedScanner.js` & `peAnalyzer.js`**:
  - Streaming SHA-256 hashing, YARA-style scanning, PE32/PE32+ header + `W+X` entropy analyzer, Windows Authenticode check, XOR-neutralized Quarantine Vault, and `validateReadableUserFile` path guards.
- **`emailThreatEngine.js`, `emailStorage.js` & `mailboxManager.js`**:
  - RFC 5322 parsing (`mailparser`), SPF/DKIM/DMARC evaluation, Punycode/homoglyph detection, and `safeStorage`/CSPRNG-encrypted OAuth mailbox sync.
- **`alertEngine.js` & `reportGenerator.js`**:
  - 7 correlated alert rules persisted in `correlated_alerts`, Notification Center + Webhook HMAC / Telegram / TLS SMTP delivery, 7-day A4 PDF weekly reports, and Cross-Witnessed Remote Support PDF session reports (`renderSupportSessionReportHtml`).
- **`remoteSupportManager.js`, `inviteToken.js`, `supportChannelBinding.js`, `supportSignaling.js`, `supportNetworkPolicy.js`, `inputBridge.js`, `recipientPillManager.js` & `windowSecurity.js`**:
  - Cross-network Base32 invite tokens (`#fragment` secret `k`), 9-digit dictation codes, pre-approval data-only DTLS handshake with ephemeral Ed25519 + DTLS-fingerprint channel binding & 6-digit SAS, DTLS continuity check on ICE restart, peer cross-witness `AUDIT_WITNESS` signing/verification, `setWebRTCIPHandlingPolicy`, negotiated DataChannels (`0:ctl`, `1:ptr`, `2:inp`, `3+:xfer-*`), SHA-256-verified chunked file transfer, redacted one-way clipboard audit, `InputBridge` helper supervision (`controlEpoch` + `inputLock`), and hardened always-on-top floating Recipient Control Pill.
- **`fleetManager.js` & `tlsManager.js`**:
  - Public-Wi-Fi-refusing, RFC-1918-bound LAN HTTPS receiver (`:18495`) with `safeStorage`-encrypted `lan-key.enc` TLS cert pinning, configurable idle auto-off, single-token `CSENROLL1` enrollment, allowlisted `COLLECT_SYSTEM_DIAGNOSTICS`, and cross-platform companion agent (`agent/cybershield-agent.js`).
- **`computePoolManager.js` & `computeWorkerThread.js`** *(Gated behind Settings → Labs)*:
  - Default-hidden, default-`OFF` `worker_threads` worker enforcing AC power, idle threshold, V8 `maxRamMb`, token-bucket bandwidth cap, schedule window, and allowlisted SHA-256/entropy/manifest workloads.
- **`schedulerManager.js`, `remediationManager.js`, `securityStore.js`, `deepLink.js` & `updateManager.js`**:
  - Catch-up scans, retention pruning + idle-only `VACUUM`, UAC-delegated `netsh` IP blocking + Undo, PID-reuse-checked `Kill Process`, `v2 scrypt (N=131072)` + `AES-256-GCM` AAD backups (`v1` legacy compatible), `cybershield://` never-auto-acting Zod parser, and unsigned-binary update status guard.
