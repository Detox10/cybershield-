# CyberShield 1.0.0 — Multi-PC & NAT Verification Guide

Automated tests verify single-host Electron rendering, TLS pinning math, WebRTC consent signaling, and companion agent behavior over loopback. Follow this procedure to validate **two physical machines** over LAN or across internet NATs.

---

## Prerequisites

- **Machine A (CyberShield Host / Helper)**: Windows 10/11 running `CyberShield Setup 1.0.0.exe` (or `npm run build` + `npx electron .`).
- **Machine B (Companion Endpoint or Support Recipient)**:
  - For **Fleet Pairing**: Windows, Linux, or macOS with Node.js >= 20 (`agent/cybershield-agent.js`).
  - For **Attended Remote Support**: Windows PC running CyberShield Desktop.
- Allow inbound TCP **`18495`** on Machine A's local network firewall only while the opt-in HTTPS LAN Receiver is toggled ON.

---

## Test 1 — LAN TLS-Pinned Fleet Enrollment & Remote Diagnostics

1. **On Machine A**:
   - Open **My Devices** (`DevicesView`) and toggle **LAN Fleet Receiver** **ON** (`https://<LAN_IP>:18495`).
   - Record the **TLS SHA-256 Fingerprint** shown in the UI (`XX:XX:...`).
   - Click **Generate Enrollment Code** (valid 10 minutes, single-use `CS-XXXX-XXXX`).
2. **On Machine B**:
   - Copy `agent/cybershield-agent.js` to Machine B and run:
     ```bash
     node cybershield-agent.js enroll --server https://<MACHINE_A_LAN_IP>:18495 --code CS-XXXX-XXXX --fingerprint <SHA256_FINGERPRINT>
     node cybershield-agent.js run
     ```
   - Verify stdout prints clean enrollment + live telemetry heartbeats with redacted token output.
   - Verify re-running `enroll` with the same `CS-*` code fails immediately (`401`).
   - Verify enrolling with a deliberately wrong `--fingerprint` aborts TLS handshake immediately.
3. **Inspect & Revoke on Machine A**:
   - In **My Devices**, confirm Machine B shows **`ONLINE`** with live CPU %, RAM %, Disk %, and uptime.
   - Click **Run Remote Diagnostics** -> inspect CPU, memory, OS, disk, network interfaces, and platform `capabilities` inside the **Device Diagnostics Drawer** (no arbitrary commands accepted).
   - Click **Revoke Access** -> confirm Machine B receives HTTP `401` on next heartbeat and terminates cleanly.

---

## Test 2 — Two-Machine Attended Remote Support (LAN Direct)

1. **On Machine A (Helper)**:
   - Open **Remote Support** -> ensure LAN Receiver `:18495` is **ON** -> click **Create Support Invite**.
   - Share the `https://<MACHINE_A_LAN_IP>:18495` URL, **TLS SHA-256 Fingerprint**, and one-time **9-digit PIN** / **`SUP-*`** code with Machine B.
2. **On Machine B (Recipient)**:
   - Open **Remote Support -> Recipient Panel**.
   - Enter Server URL, TLS SHA-256 Fingerprint, Invite Code/PIN, and optionally toggle **Privacy Masking ON** (must happen *before* screen selection to exclude flagged/sensitive windows cleanly).
   - Select a display/window in the Electron picker and click **Approve View-Only Screen Share**.
   - Confirm **`SCREEN SHARING ACTIVE — VIEW ONLY`** persistent banner appears and **Remote Control** defaults **OFF**.
3. **Verify Real Features & Controls**:
   - Exchange real text messages over **DataChannel Chat**.
   - Send a benign test file via **RTCDataChannel File Transfer** -> verify Recipient must explicitly confirm **Accept & Scan File**, SHA-256 checksum matches sender, and received executable extension checks run cleanly.
   - Open **Connection Diagnostics** on both sides and confirm live `RTCPeerConnection.getStats()` bitrate / RTT / ICE candidate pair values.
   - Toggle **Allow Remote Control** ON briefly on Machine B -> verify helper pointer/key click reaches Machine B only while consented -> toggle **OFF** and confirm helper input is ignored immediately.
   - Click **Stop Sharing** (Kill Switch) -> confirm screen stream & DataChannel terminate within `< 1s` and audit entry hashes cleanly in SQLite (`Settings -> Verify audit log integrity`).

---

## Test 3 — Across Different Networks / Symmetric NATs (`coturn` TURN)

1. Deploy `coturn` on a public TLS server following [docs/TURN_SETUP.md](TURN_SETUP.md).
2. Configure `STUN URL`, `TURN URL` (`turns:<domain>:5349`), `TURN Username`, and `TURN Password` in **Settings -> OS Keychain API Integrations** on both Machine A & Machine B.
3. Re-run Test 2 from separate networks and confirm ICE candidate pair resolves via `relay` cleanly in **Connection Diagnostics**.

---

## Pass / Fail Checklist

| Check | Result (`PASS` / `FAIL`) | Notes |
| --- | --- | --- |
| TLS wrong fingerprint rejected before credential exchange | | |
| One-time fleet code rejected on second attempt | | |
| Agent stops on revocation (`401`) | | |
| Remote Support blocks signaling before Recipient approval (`403`) | | |
| Privacy Mask excludes hidden/sensitive state prior to capture | | |
| File transfer requires explicit Recipient accept + SHA-256 verification | | |
| Kill Switch terminates WebRTC session immediately | | |
| Audit hash chain verifies green (`Settings -> Verify audit log integrity`) | | |
