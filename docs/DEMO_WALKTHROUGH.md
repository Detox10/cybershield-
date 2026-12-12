# CyberShield 2.0 — 3-Minute Live Demo Walkthrough

1. **0:00–0:35 — Overview & Security Score Breakdown**
   - Open CyberShield on the **Overview** workspace (`Ctrl+K` also opens instant command palette search across all tabs and findings).
   - Click the circular **Security ScoreRing** to display the live breakdown of Windows Defender, Firewall Profiles, UEFI Secure Boot, and execute safe actions (e.g., *Flush DNS Resolver*).
   - Point out the Light/Dark Glass toggle in the left navigation capsule and the top **Timeline Scrubber** (`Live / 1m / 5m / 15m / 1h`).

2. **0:35–1:15 — Interactive Threat Graph**
   - Navigate to **Threat Graph**.
   - Collapse/expand the **`Host Processes`**, **`Remote Endpoints`**, and **`Email Threat Sensors`** group boxes, drag a node, pan/zoom using the bottom-left **MiniMap**, click a row in **Service Overview** (`☑` selectable & fullscreen `↗`), and inspect its structured evidence in the **AlertDrawer**.

3. **1:15–1:55 — Deep File Scanner, YARA & Defense Toolkit**
   - Open **File Scanner**, inspect a Windows executable or text sample (shows SHA-256, PE32/PE32+ sections & Authenticode status, YARA rules, and **Quarantine Vault**), or run **Folder Scan**.
   - Open **Defense Toolkit** (`ShieldPlus` tab) to verify active Wi-Fi encryption & DNS servers, demonstrate **k-Anonymity Password Breach Check** (only 5 SHA-1 prefix chars sent), and click **Explain Alert** using local/cloud analysis.

4. **1:55–2:30 — Incident Kanban & Multi-Device QR Enrollment**
   - Open **Incidents**, move a finding across the **Kanban Board** (`New` -> `Investigating` -> `Contained` -> `Resolved`) and attach an analyst note.
   - Open **My Devices**, click **Add Device** to show the scannable QR pairing code, single-use `CS-XXXX-XXXX` token, and cross-platform Companion Agent CLI command.

5. **2:30–3:00 — Consent-First Co-Working (Support & Compute Pool)**
   - Open **Remote Support**, click **2-Device Demo** (or generate a 9-digit / `SUP-*` code) to demonstrate explicit consent scopes, live Co-Work DataChannel chat, Privacy Masking toggle, and the immediate **Kill Switch (`End Session`)**.
   - Open **Compute Pool**, toggle contribution **ON**, click **Test Hash-Crack Block** to verify the abuse scanner rejection, then run a real allowlisted `SHA256_BATCH_VERIFY` job in Node `worker_threads` and watch the **Credits Ledger** update.
