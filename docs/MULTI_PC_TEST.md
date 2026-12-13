# CyberShield v1.1 — Multi-PC Physical Verification Playbook

> **Status:** Automated headless, integration, and Electron smoke/E2E suites have passed on a single Windows host. Multi-PC physical LAN, cross-network cellular hotspot, symmetric NAT, OS `WDA_EXCLUDEFROMCAPTURE` screen-capture, and end-to-end physical UI tests below remain **`PENDING MANUAL VERIFICATION`** until executed across two physical computers.

---

## Prerequisites

1. Build and install/launch **CyberShield** on two separate Windows machines (**PC-A: Person Getting Help / Recipient**, **PC-B: Trusted Helper**).
2. For cross-network tests (**B, C, D**), deploy the untrusted signaling relay & optional TURN broker following [RELAY_DEPLOY.md](RELAY_DEPLOY.md).
3. On both PCs, open **Settings → Remote Support Network & Privacy**, ensure **Internet Relay Connection (Kill Switch)** is **ON**, enter your deployed `wss://<your-relay>` URL, and click **Test Connection** to confirm `Connected cleanly`.

---

## Scenario A — Same-LAN Direct Connection (Zero Relay Required)

1. Connect **PC-A** and **PC-B** to the same Private Wi-Fi / LAN network (Windows Network Profile set to **Private**).
2. On **PC-A**, open **Remote Support → Get Help (Share Screen)**:
   - Click **Enable Same-Wi-Fi Receiver** if prompted.
   - Read the scam warning, check **I asked this person for help myself...**, and click **Create Help Invite**.
   - **Expected:** Displays one-click `cybershield://join#<token>` link, crisp offline `<svg>` QR code, and 9-digit code (`XXX XXX XXX`). Users never manually copy IPs or SHA-256 TLS hashes.
3. Transfer the `cybershield://join#...` link to **PC-B** (or paste it into **Remote Support → Help Someone** on **PC-B**) and click **Connect**.
4. **Expected on PC-A:**
   - Approval screen displays Helper's self-reported display name with **`Self-reported name — not verified`**, **Unexpected Caller** warning, and green **`Invite link cryptographically verified`** banner (no 6-digit SAS match needed in link mode).
   - Pick a screen/window, check the confirmation box, and click **Approve (Start View-Only Sharing)**.
5. **Expected on Both PCs:**
   - Red active sharing banner appears on **PC-A**; live view-only screen stream renders on **PC-B**.
   - Connection path badge reads **`Direct (same network)`**.
   - Verify **PC-A**'s CyberShield window renders **black / excluded** (`WDA_EXCLUDEFROMCAPTURE`) inside **PC-B**'s video view.

---

## Scenario B — Cross-Network Connection (Home Wi-Fi vs Phone Hotspot)

1. Keep **PC-A** on Home/Office Wi-Fi and connect **PC-B** to a separate **Mobile Hotspot / Cellular** network.
2. On **PC-A**, verify **Same-Wi-Fi Receiver** does not leak if on a Public hotspot, and create a new **Help Invite**.
3. On **PC-B**, paste the `cybershield://join#...` link into **Help Someone** and click **Connect**.
4. **Expected:**
   - If LAN candidates are unreachable from cellular, **PC-B** automatically falls back cleanly to the configured `wss://` relay (`TRANSPORT_FALLBACK` audited).
   - After **PC-A** picks a screen and clicks **Approve**, video stream + encrypted chat (`ctl`) + file transfer (`xfer-0`) work smoothly.
   - Connection path badge reads **`Direct (internet)`** (STUN hole-punch) or **`Relayed`** (strict firewall/CGNAT).

---

## Scenario C — Forced "Relayed" Mode (Symmetric NAT / Privacy Mode)

1. On **PC-A** (and optionally **PC-B**), open **Settings → Remote Support Network & Privacy** and toggle **Hide My IP (Relay-Only Privacy Mode)** to **ON**.
2. Verify the status pill switches to **`disable_non_proxied_udp`** (`Privacy Mode: ON`).
3. Create a Help Invite on **PC-A** and join from **PC-B**.
4. **Expected:**
   - Direct LAN addresses are omitted from the generated invite token.
   - WebRTC uses `iceTransportPolicy: 'relay'` via TURN; peers never exchange direct/LAN IP candidates.
   - Active session badge reads **`Relayed`**.

---

## Scenario D — 9-Digit Phone Dictation & Mandatory 6-Digit SAS Gate

1. On **PC-A**, create a Help Invite and read ONLY the **9-digit code** (`XXX XXX XXX`) aloud over a voice call to **PC-B** (do NOT send the link).
2. On **PC-B → Help Someone**, type the 9 digits and click **Connect**.
3. **Expected:**
   - Both **PC-A** and **PC-B** complete Stage 1 data-only DTLS binding and display the **same 6-digit Verification Code (`XXX XXX`)**.
   - **PC-A**'s **Approve** button remains **disabled** until the user checks **"The 6-digit code matches what my helper read aloud"** (`sasConfirmed`) AND confirms the caller warning.
   - Checking both and clicking **Approve** records `SAS_CONFIRMED` and `SESSION_APPROVED` in SQLite.

---

## Scenario E — Security Controls, Input Lock & Kill Switches

1. **Pre-Approval Screen Guard:** Before **PC-A** clicks **Approve**, verify no screen frames or audio are transmitted.
2. **CyberShield Window Self-Approval Defense (`inputLock` / C1):** While screen sharing is active and **Allow Control** is temporarily toggled **ON**, have **PC-B** try to move/click/type into **PC-A**'s CyberShield window or file-accept dialog.
   - **Expected:** Events targeting CyberShield windows/bounds are dropped (`INPUT_BLOCKED` / `TARGET_CYBERSHIELD_WINDOW`).
3. **Instant Revoke & Stop (`C5`):** Click **Revoke Control** or **Stop Sharing Immediately** on **PC-A**; verify input halts immediately and queued events flush cleanly.
4. **Relay Kill Switch:** Turn **Internet Relay Connection (Kill Switch)** to **OFF** in Settings, then try creating a relay invite or entering a 9-digit code — verify clean refusal (`Internet Relay is turned off in Settings...`).
5. **1-Click Deep-Link Safety:** Open a `cybershield://join#...` link from an external browser/Run prompt on **PC-B** — verify CyberShield focuses and opens an `inputLock`-protected confirmation modal without auto-connecting.

---

## Manual Verification Log

| Test ID | Scenario | PC-A / PC-B Hardware | Result | Operator Notes |
| --- | --- | --- | --- | --- |
| `MPC-01` | Same-LAN Direct (`Direct (same network)`) & Capture Exclusion | Windows 10/11 × 2 | **PENDING MANUAL VERIFICATION** | — |
| `MPC-02` | Home Wi-Fi ↔ Mobile Hotspot Cross-Network Session | Windows 10/11 × 2 | **PENDING MANUAL VERIFICATION** | — |
| `MPC-03` | Symmetric NAT / Privacy Mode (`Relayed` Badge, IP Hidden) | Windows 10/11 × 2 + TURN | **PENDING MANUAL VERIFICATION** | — |
| `MPC-04` | 9-Digit Dictation & Matching 6-Digit SAS Gate (`sasConfirmed`) | Windows 10/11 × 2 | **PENDING MANUAL VERIFICATION** | — |
| `MPC-05` | `inputLock`, Control Revoke, Kill Switch & `cybershield://` Prompt | Windows 10/11 × 2 | **PENDING MANUAL VERIFICATION** | — |
