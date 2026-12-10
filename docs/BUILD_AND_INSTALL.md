# CyberShield Build and Install

**STATUS**: BLOCKED

## Prerequisites (Missing)
The following prerequisites are currently missing on the host environment:
1. **MSVC v143 - VS 2022 C++ x64/x86 build tools**: Required for compiling Rust for Windows. Download from https://aka.ms/vs/17/release/vs_BuildTools.exe
2. **Windows 10 SDK**: Required for Windows API headers.
3. **Rust Toolchain**: `rustup-init.exe` from https://rustup.rs/

## Frontend Build (Verified Pass)
The Next.js frontend builds correctly to static files:
```powershell
npm install
npm run build
```
This produces the `out/` directory.

## Backend Build (Blocked)
Because the `cargo` and `rustc` commands are unavailable, the command `cargo check` and `npm run tauri build` fail immediately. Native file scanning (SHA256, PE analysis, YARA) cannot be compiled.
