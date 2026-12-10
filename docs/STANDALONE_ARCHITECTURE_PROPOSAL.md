# CyberShield Standalone Architecture Proposal

## 1. Core Philosophy
CyberShield is a local-first Windows Endpoint Detection, Diagnostics, and Digital Forensics platform. It continuously observes system activity, performs evidence-based file and behavioral analysis, correlates security events into incidents, provides controlled response actions, and stores forensic information locally without requiring cloud APIs or API keys.

**CRITICAL RULE:**
NO MOCK DATA. NO FAKE HASHES. NO RANDOM SECURITY VALUES. NO SIMULATED MALWARE. NO UNDOCUMENTED FALLBACKS. NO CLAIM OF "IMPLEMENTED" WITHOUT REAL EVIDENCE.

## 2. Architecture Shift
**From (Web EDR):** Next.js API + Node.js Agent + PostgreSQL + Redis
**To (Standalone App):** Tauri (Rust Core) + Next.js (Static UI Export) + SQLite

### Target Architecture Diagram
```text
┌────────────────────────────────────────────────────────────┐
│ CYBERSHIELD DESKTOP                                        │
│ Windows .exe                                               │
├────────────────────────────────────────────────────────────┤
│ Next.js / React UI (Static Export)                         │
│                                                            │
│ Dashboard │ Scanner │ Processes │ Network │ Events       │
│ Incidents │ Forensics │ Quarantine │ Reports │ Settings  │
└──────────────────────────┬─────────────────────────────────┘
                           │ Tauri IPC
┌──────────────────────────▼─────────────────────────────────┐
│ RUST SECURITY CORE                                         │
├────────────────────────────────────────────────────────────┤
│ System Collector │ Process Collector │ Network Collector   │
│ Service Collector │ Event Log Collector │ Persistence Scanner│
│ File Scanner │ PE Analyzer │ Hash Engine │ YARA Engine     │
│ Defender Adapter │ Risk Engine │ Correlation Engine        │
│ Quarantine Manager │ Audit Logger                          │
└──────────────────────────┬─────────────────────────────────┘
                           │
┌──────────────────────────▼─────────────────────────────────┐
│ SQLite (Local Database)                                    │
├────────────────────────────────────────────────────────────┤
│ telemetry │ scans │ events │ incidents │ evidence          │
│ quarantine │ reports │ audit                               │
└────────────────────────────────────────────────────────────┘
```

## 3. Key Technical Decisions
1. **Remove External Dependencies:** The app must function fully without Internet, API keys (VirusTotal/Gemini), Docker, PostgreSQL, Redis, Python, or Node.js on the host.
2. **Local AI & Analysis:** Use rule-based local evidence engines. AI (via Ollama/llama.cpp) and external APIs (VirusTotal) should be *optional enhancements*, not critical path requirements.
3. **Windows Defender Integration:** Leverage local Defender (`MpCmdRun.exe`) as a reliable fallback/source for local threat detection without API keys.
4. **No Arbitrary Command Execution:** Remove any shell execution paths from the UI. All actions must be explicit, allowlisted Rust functions (e.g., `terminate_process(pid)`, `quarantine_file(path)`).
5. **Real Quarantine System:** Move suspicious files to a protected quarantine directory with complete audit trails, metadata logging, and strict restore controls.
6. **Process Protection:** The Rust core must validate process targets before termination to prevent critical system instability or PID reuse attacks.

## 4. Planned Repository Structure
```text
cybershield/
├── app/               # React/Next frontend (UI only)
├── src-tauri/         # Rust Security Core & Tauri Backend
│   ├── src/
│   │   ├── commands/
│   │   ├── diagnostics/
│   │   ├── scanner/
│   │   ├── database/  # SQLite integration
│   │   └── ...
│   └── tauri.conf.json
├── rules/             # YARA and behavioral rules
└── package.json       # Build orchestration
```
