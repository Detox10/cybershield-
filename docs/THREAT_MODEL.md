# CyberShield 1.0.0 — Security Threat Model (STRIDE)

This threat model analyzes CyberShield's three highest-privilege subsystems—**Attended Remote Support**, **Multi-Device LAN Fleet**, and **Bounded Compute Pool**—alongside IPC containment, implemented mitigations, and residual risks.

---

## 1. Renderer & IPC Boundary

| STRIDE Threat | Attack Vector | Implemented Mitigation | Residual Risk |
| --- | --- | --- | --- |
| **Tampering / XSS Injection** | Untrusted email HTML, filenames, or malicious script injection in UI | Hash-locked CSP (`script-src 'self' app: 'sha256-...'`, **zero** `'unsafe-inline'` or `'unsafe-eval'`), `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, DOM `textContent` construction in browser extension | `style-src` permits `'unsafe-inline'` for React/Framer Motion inline style props; React/DOM escaping protects style attributes |
| **Elevation of Privilege** | Malicious IPC payload, navigation to external site, or abusing `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` / unpacked code tampering on the packaged binary | `will-navigate` blocks non-`app://-/` origins; `setWindowOpenHandler` denies popups; `validateSender(event)` verifies `app://` sender frame; `backend/ipcValidation.js` enforces Zod schemas (`net.isIP`, winget regex, path guards); packaged builds flip `@electron/fuses` via `scripts/afterPack_fuses.js` (`RunAsNode=DISABLE`, `EnableNodeOptionsEnvironmentVariable=DISABLE`, `EnableNodeCliInspectArguments=DISABLE`, `OnlyLoadAppFromAsar=ENABLE`, `EnableEmbeddedAsarIntegrityValidation=ENABLE`, `EnableCookieEncryption=ENABLE`, `GrantFileProtocolExtraPrivileges=DISABLE`) | Compromised Electron main process OS user account itself retains user-level filesystem privileges; development `node_modules/electron/` binary stays unfused for local tests |
| **Information Disclosure** | Scanning `.env`, `cybershield.db`, leaking API keys, or reading `lan-key.pem` | `validateReadableUserFile()` blocks `userData` paths and secret filenames; `securityStore` encrypts API secrets and `tlsManager` migrates & encrypts LAN TLS keys (`lan-key.enc`) using OS `safeStorage` when available (`lan-key.pem` deleted); `.csbackup` v2 uses `scrypt` (`N=131072` / `2^17`, `r=8`, `p=1`, explicit `maxmem`) + `AES-256-GCM` with AAD-authenticated header (with `v1 N=16384` legacy restore compatibility) | **Same-user malware boundary**: Both OS `safeStorage` (Windows DPAPI under the active desktop user session) and fallback disk modes (`plaintext-fallback` `lan-key.pem` / `.security_store.key` when keychain is unavailable) remain accessible to malware executing under the exact same OS user account |
| **DNS Rebinding / Local Probing** | Malicious webpage resolving a domain to `127.0.0.1` or issuing cross-origin local requests to Extension Bridge `:18492` | Loopback bridge enforces socket loopback IP (`127.0.0.1`/`::1`), exact `Host: 127.0.0.1:<port>` match (`403` otherwise), strict Chromium/Edge extension `Origin` allowlist on protected endpoints & preflight (`403` for missing/`null`/web origins), `Vary: Origin`, and constant-time `X-CyberShield-Auth` verification (`timingSafeEqual`) | Minimal unauthenticated `GET /health` still responds on `Host === 127.0.0.1:<port>` with `{ ok: true, status: 'online' }` (zero tokens, config, or mail data) |

---

## 2. Attended Remote Support (`backend/remoteSupportManager.js`, `main.js`)

| STRIDE Threat | Attack Vector | Implemented Mitigation | Residual Risk |
| --- | --- | --- | --- |
| **Spoofing** | MITM on LAN HTTPS `:18495` or rogue helper claiming an active session | Self-signed TLS X.509 cert (`tlsManager.js`) pinned by explicit lowercase/uppercase SHA-256 fingerprint check in Node `tls` (`checkServerIdentity` + cert digest equality); single-use 10m CSPRNG codes (`SUP-*` / 9-digit PIN); `inspectInvite()` displays Helper name prior to approval | Peer-to-peer WebRTC media relies on DTLS-SRTP; signaling across internet requires self-hosted `coturn` TLS (`turns:`) |
| **Repudiation** | Disputed remote actions, tail-truncation of SQLite audit rows, or rewriting chains from `GENESIS` | Append-only SHA-256 hash-chained `remote_support_audit` & `policy_audit` tables **paired with an out-of-band head anchor sidecar** (`audit_anchor.enc` encrypted via OS `safeStorage` after every serialized audit write + `.csbackup` AAD/encrypted anchor reconciliation) verified via `Settings -> Verify audit log integrity` (detects `TAIL_TRUNCATED_SINCE_ANCHOR`, `ANCHOR_MISMATCH_REWRITTEN`, and `ANCHOR_FILE_MISSING`). **Phase 5.1 Cross-Witnessing**: during v2 Remote Support sessions, both peers automatically sign and exchange Ed25519 `AUDIT_WITNESS` digests (`headSeq`, `headHash`, `eventCount`) over `0: ctl`, verified strictly against the channel-bound `session.peerPub`, logged to `remote_support_audit` (`PEER_AUDIT_WITNESS_VERIFIED` / `PEER_AUDIT_WITNESS_INVALID`), and embedded in exported JSON/PDF session receipts. | **Same-user malware / root OS access**: Local DPAPI `safeStorage` (or `plaintext-fallback` `audit_anchor.json` when keychain is unavailable) stops casual DB edits and DB-only tail truncation; if an attacker compromises the local machine BEFORE cross-witnessing or in non-Remote-Support workflows, local logs remain bounded by the OS user boundary. Across Remote Support sessions, post-hoc local log deletion or rewriting contradicts the remote peer's signed `AUDIT_WITNESS` receipt. |
| **Information Disclosure** | Silent screen capture or leaking private alert windows during screen share | `setDisplayMediaRequestHandler` requires explicit source selection; `audio: false` (view-only); optional **Privacy Mask** hides sensitive panels before capture starts; prominent active banner + instant Kill Switch | OS desktop capture still captures any visible third-party application window chosen in the monitor picker |
| **Tampering / EoP** | Unauthorized remote input or malicious dropped file execution | Remote control defaults **OFF**, requires separate Recipient toggle + per-message DataChannel check + OS main-process `controlConsent` gate; dangerous extensions blocked cleanly, transferred bytes SHA-256 verified, manual accept required before disk write & quarantine/PE scan | When Recipient explicitly turns Remote Control ON, helper input runs under the logged-in user's desktop privilege until toggled OFF |

---

## 3. Multi-Device LAN Fleet (`backend/fleetManager.js`, `agent/cybershield-agent.js`)

| STRIDE Threat | Attack Vector | Implemented Mitigation | Residual Risk |
| --- | --- | --- | --- |
| **Spoofing** | Reusing leaked setup token or brute-forcing heartbeat tokens | Single-use 10m CSPRNG `CS-*` code; 32-byte random device tokens stored strictly as `SHA-256` hashes; `crypto.timingSafeEqual`; LAN listener OFF by default; TLS SHA-256 pinning on agent CLI | LAN passive sniffers see encrypted TLS payloads; compromised enrolled endpoint can push telemetry until **Revoke Access** (`401`) |
| **Elevation of Privilege** | Arbitrarily executing commands on enrolled machines | Agent enforces **zero `child_process` calls**; host accepts **only** allowlisted `COLLECT_SYSTEM_DIAGNOSTICS`; command results verified against `command.agentId === authenticatedDeviceId` | None within agent protocol; OS compromise of host PC requires separate OS remediation |

---

## 4. Bounded Compute Pool (`backend/computePoolManager.js`, `backend/computeWorkerThread.js`)

| STRIDE Threat | Attack Vector | Implemented Mitigation | Residual Risk |
| --- | --- | --- | --- |
| **Denial of Service (CPU/RAM/Battery)** | Unbounded compute draining battery, locking UI, or exhausting RAM | Default contribution **`OFF`**; `acPowerOnly` enforced via Electron `powerMonitor`; `idleOnly` threshold gating; `worker_threads` V8 `resourceLimits` (`maxOldGenerationSizeMb`, catching `ERR_WORKER_OUT_OF_MEMORY`); hard job timeout (`<=15s`) -> `worker.terminate()`; `BandwidthLimiter` token bucket | Host CPU thermal headroom on multi-core laptops remains bounded by OS scheduler and `maxCpuPercent` worker concurrency |
| **Tampering / Abuse** | Executing arbitrary JS/shell or password-cracking jobs | Worker rejects non-allowlisted workloads (`HASH_CRACK`, `ARBITRARY_SCRIPT`, `CRYPTO_MINE` logged to `compute_rejected_log`); strictly accepts bounded batch SHA-256, entropy, manifest verify, or log-pattern scans | None known inside worker allowlist |

---

## 5. Software Distribution Residual Risk

- Uncertified NSIS builds (`dist/CyberShield Setup 1.0.0.exe`) report `Authenticode = NotSigned` and trigger Windows SmartScreen warnings until built cleanly with EV/OV certificate / Azure Trusted Signing (`docs/SIGNING.md`). Users verify local integrity using `dist/SHA256SUMS.txt`.
