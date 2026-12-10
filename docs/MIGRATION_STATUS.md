# CyberShield Migration Status Matrix

## Overview
| Metric | Status |
|--------|--------|
| Repository size | VERIFIED (742.64 MB) |
| Cleanup completed | VERIFIED (Removed `.next`, build caches) |
| Frontend build | VERIFIED (Next.js static export works) |
| Rust toolchain | UNAVAILABLE |
| Cargo check | FAIL / UNAVAILABLE |
| Tauri dev | FAIL / UNAVAILABLE |
| Tauri production build | FAIL / UNAVAILABLE |
| SQLite | SOURCE IMPLEMENTED |
| System diagnostics | SOURCE IMPLEMENTED |
| Processes | SOURCE IMPLEMENTED |
| Services | SOURCE IMPLEMENTED |
| Network | SOURCE IMPLEMENTED |
| Windows events | SOURCE IMPLEMENTED |
| File hashing | PLANNED (Blocked by Rust) |
| PE analysis | PLANNED (Blocked by Rust) |
| Signatures | PLANNED (Blocked by Rust) |
| Entropy | PLANNED (Blocked by Rust) |
| YARA | PLANNED (Blocked by Rust) |
| Defender | PLANNED (Blocked by Rust) |
| Persistence | PLANNED |
| Incident correlation | PLANNED |
| Quarantine | PLANNED |
| Process response | PLANNED |
| Reports | PLANNED |
| Offline operation | PARTIAL (Frontend works, Rust unavailable) |
| API-key independence | VERIFIED (Legacy dependencies moved to reference dir) |
| Remaining legacy dependencies | POSTGRES, REDIS, VT, GEMINI (Only in `legacy-api-reference`) |
| Security blockers | EXPLICIT BLOCKER: MISSING RUST TOOLCHAIN |

## Explicit Blocker Report
The native application cannot be built, tested, or run because the underlying operating system lacks the Rust compiler (`rustc`), package manager (`cargo`), and MSVC Build Tools.
