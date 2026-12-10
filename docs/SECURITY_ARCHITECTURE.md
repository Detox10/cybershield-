# CyberShield Security Architecture

CyberShield is transitioning to a **Local-First, Rust-Native** architecture.

## Trust Boundary
The frontend React application (`Next.js`) acts purely as a presentation layer. It possesses no authority to:
- Declare a file malicious.
- Terminate a process.
- Quarantine files.
- Bypass file hashes.

All security-sensitive operations MUST be routed through strongly-typed Tauri IPC commands.

## Storage
Data persistence uses local SQLite via `rusqlite`. The `system_snapshots`, `processes`, and `incidents` tables reside entirely on the local disk at `%LOCALAPPDATA%\CyberShield\cybershield.db`. No remote PostgreSQL or Redis cache is used in the desktop application.

## Process Privileges
CyberShield operates primarily as a standard user for read-only telemetry gathering. Administrative elevation is explicitly requested and validated only when modifying system state (e.g., Quarantine, Process Termination).
