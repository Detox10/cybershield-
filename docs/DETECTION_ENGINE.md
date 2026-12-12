# CyberShield Detection Engine

*Status: PLANNED (Blocked by missing Rust environment)*

## 1. File Metadata & Entropy
CyberShield calculates SHA-256 natively via Rust (`hash_file(path)`). It parses file headers for PE traits, sections, and calculates Shannon entropy. High entropy alone is not a conviction.

## 2. Signature Validation
The engine parses Authenticode certificates to determine SIGNED, UNSIGNED, or INVALID status.

## 3. YARA Integration
A local directory `rules/yara/` feeds into the Rust YARA parser, tagging files with matching namespace strings.

## 4. Defender Co-Scanning
Where available, CyberShield orchestrates Microsoft Defender via controlled `MpCmdRun.exe` parameter execution—avoiding arbitrary shell injection.

## 5. Correlated Verdicts
No single weak indicator convicts a file. An incident requires compounding evidence (e.g., Unsigned + Network Activity + Persistence + Suspicious Parent Process).
