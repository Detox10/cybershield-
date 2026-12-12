# CyberShield Co-Working Architecture: Attended Support & Bounded Compute Pool

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Host["Trusted Desktop Runtime (Electron Main)"]
    RS["RemoteSupportManager\n(backend/remoteSupportManager.js)"]
    CP["ComputePoolManager\n(backend/computePoolManager.js)"]
    WK["worker_threads\n(computeWorkerThread.js)"]
    FM["FleetManager LAN HTTP\n(127.0.0.1 / RFC1918 :18495)"]
    CAP["desktopCapturer + displayMediaHandler"]
  end

  subgraph Peer["Remote Co-Work Peer (WebRTC / LAN)"]
    HELPER["Helper / Operator UI"]
    TARGET["Target Workstation UI"]
  end

  HELPER -->|"1. createInvite -> SUP-XXXX-XXXX + 9-digit PIN"| RS
  TARGET -->|"2. inspectInvite (verify Helper identity)"| RS
  TARGET -->|"3. Explicit Consent & Source Selection -> targetToken"| CAP
  CAP --> RS
  RS -->|"4. postSignal / pollSignals (blocked 403 before approval)"| FM
  TARGET <-->|"5. WebRTC Media (video only, audio:false) + RTCDataChannel Chat/File"| HELPER
  CP -->|"6. Resource Governor Permit + Abuse Check"| WK
```

---

## 2. Granular Permission Matrix

| Capability | Default State | Required Consent | Enforce Layer |
| :--- | :--- | :--- | :--- |
| Screen Viewing (Video Only) | `OFF` | Recipient verifies identity, picks exact screen/window, clicks **Approve** | `RemoteSupportManager` (`AWAITING_APPROVAL` -> `ACTIVE_VIEW_ONLY`) + `setDisplayMediaRequestHandler` |
| Audio Capture (`audio: false`) | **Blocked** | Disabled (`audio: false`) | `navigator.mediaDevices.getDisplayMedia` |
| Remote Mouse/Keyboard Control | **Blocked (`false`)** | Explicit opt-in toggle (`remoteControlAllowed`) | Backend `grantedScopes` + renderer view-only enforcement |
| Co-Work Chat & File Transfer | Opt-in scope (`fileTransfer`) | Recipient consent checkbox at approval | WebRTC `RTCDataChannel` (`cybershield-cowork`) |
| Privacy Screen Masking | Toggleable | Recipient/Operator mask button & Settings default | Instant blur overlay on stream |
| Session Kill Switch | Always available | 1-click **Stop Sharing / End Session** | `support:stopSession` clears tokens & stops `MediaStreamTrack`s |
| Compute Contribution | **OFF (`enabled: false`)** | Explicit user opt-in toggle + Resource Governor clear | `ComputePoolManager` (`403` when disabled/paused) |
| Compute Workload Types | Allowlisted Only | `SHA256_BATCH_VERIFY`, `ENTROPY_INDICATOR_SCAN` | Frozen `ALLOWED_COMPUTE_WORKLOADS` + `PROHIBITED_ABUSE_PATTERNS` |

---

## 3. Core Schemas & Contracts

### Attended Support Session Record (`RemoteSupportManager`)
- `sessionId` (UUID v4)
- `code` (`SUP-XXXX-XXXX`, CSPRNG 8-char Crockford alphabet, single-use)
- `numericId` (`XXX-XXX-XXX`, 9-digit CSPRNG PIN, single-use)
- `state`: `"AWAITING_APPROVAL" | "ACTIVE_VIEW_ONLY" | "ENDED"`
- `requestedScopes` & `grantedScopes`: `{ viewOnly, remoteControl, fileTransfer, diagnostics, durationMinutes }`
- `hostToken` / `targetToken`: 32-byte CSPRNG tokens verified via `crypto.timingSafeEqual`
- `totalSignals` (bounded `<= 100`), payload cap `32 KB`

### Bounded Compute Pool Policy & Job Record (`ComputePoolManager`)
- `policy`: `{ enabled: false, paused: false, maxCpuPercent: 50, maxConcurrentJobs: 1, acPowerOnly: true, idleOnly: false, maxRamMb: 512, bandwidthCapMbps: 25, poolScope: 'PRIVATE' | 'TEAM' | 'PUBLIC', maxJobTimeoutMs: 10000 }`
- `job`: `{ id, workloadType, owner, itemCount, timeoutMs, status, durationMs, batchDigest, digestVerified, error }`
- `creditsLedger`: Deterministic credits earned strictly upon verified `batchDigest` completion (`10 + itemCount * 2`).

---

## 4. STRIDE Threat Model (Remote Support & Shared Compute)

| Threat Category | Concrete Risk | Implemented Mitigation |
| :--- | :--- | :--- |
| **Spoofing** | Malicious actor impersonates a trusted helper or peer | Invite codes (`SUP-*` & 9-digit IDs) are single-use CSPRNG, expire automatically, and target views `operatorName` via non-consuming `inspectInvite` before approving; peer requests validate 32-byte tokens using `timingSafeEqual`. |
| **Tampering** | Modifying WebRTC SDP/ICE or compute batch outputs | WebRTC signaling runs over token-authenticated local/LAN endpoints with 32 KB limits; compute results require verified SHA-256 `batchDigest` checks. |
| **Repudiation** | Disputing who accessed screen or ran remote diagnostics | Every invite creation, approval, diagnostic request (`AgentCommand`), and session termination is recorded in timestamped sanitized audit logs (`auditLog` & SQLite). |
| **Information Disclosure** | Silent background capture, SSRF via LAN URLs, credential leaks | `setDisplayMediaRequestHandler` expires selections in 15s and blocks unapproved `getDisplayMedia`; `support:remoteRequest` blocks public IPs (RFC 1918/loopback only) and paths outside `/api/support/*`; audit logs never expose tokens. |
| **Denial of Service** | CPU/RAM exhaustion from compute pool or signaling floods | Compute pool enforces `maxCpuPercent` (10–80%), `maxConcurrentJobs` (<= 2), `15s` hard `worker.terminate()` timeouts, `64 KB` item payload limits, and integrates `ResourceGovernor` host throttling (`429`). |
| **Elevation of Privilege** | Arbitrary command execution, RCE via compute payloads, hash cracking | `ALLOWED_DIAGNOSTIC_ACTIONS` rejects non-allowlisted actions; `ALLOWED_COMPUTE_WORKLOADS` + `PROHIBITED_ABUSE_PATTERNS` block scripts, mining, and hash-cracking; WebRTC view-only locks remote input off. |
