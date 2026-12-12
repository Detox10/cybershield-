# CyberShield Cross-Platform Companion Agent Parity Matrix

The CyberShield Companion Agent (`agent/cybershield-agent.js`) runs with **zero third-party npm dependencies** on Windows, macOS, and Linux using Node.js built-in modules (`http`, `https`, `crypto`, `os`, `fs`, `path`).

## Supported Capabilities by Platform

| Capability | Windows (`win32`) | Linux (`linux`) | macOS (`darwin`) | Implementation Notes |
| --- | --- | --- | --- | --- |
| Enrollment (`--code` + TLS SHA-256 pinning) | Full | Full | Full | One-time 10-min enrollment code + SHA-256 pinned HTTPS |
| Heartbeat Telemetry (`cpuLoadPercent`, `memUsagePercent`, `diskUsagePercent`, `uptimeSeconds`) | Full | Full | Full | Sampled via `os.cpus()`, `os.totalmem()/freemem()`, `fs.statfsSync()` |
| Remote Diagnostics (`COLLECT_SYSTEM_DIAGNOSTICS`) | Full | Full | Full | Returns CPU, memory, disk, interfaces, and explicit `capabilities` object |
| Accurate Linux Memory Accounting (`MemAvailable` + `Cached`) | N/A | Full | N/A | Parses `/proc/meminfo` & `/etc/os-release` directly |
| Windows Defender / Firewall / Event Log / `winget` / Startup Manager | Host App Only | Unavailable | Unavailable | Privileged Windows tools run on the CyberShield Desktop host (not inside the zero-shell companion agent) |
| Arbitrary Remote Shell Execution | Blocked | Blocked | Blocked | Strictly disallowed by security design (`COLLECT_SYSTEM_DIAGNOSTICS` allowlist only) |

## Why Defender/Firewall/EventLog Are Unavailable on Non-Windows Agents

- The companion agent enforces a **zero-`child_process` security boundary** (`collectSystemDiagnostics` calls zero shells).
- Platform capabilities are self-declared honestly in every diagnostic report under `capabilities` so the host UI displays `"Linux"` or `"macOS"` availability cleanly without pretending Windows controls exist.
