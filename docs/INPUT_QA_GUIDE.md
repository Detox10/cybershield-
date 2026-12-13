# CyberShield Phase 3 Physical Windows Input QA Guide

This guide covers real-OS physical tests for CyberShield's native v3 remote input pipeline (`1: ptr`, `2: inp`, `InputBridge`, and `cs-input-helper.exe` via Win32 `SendInput`).

Because automated unit and Electron CI suites run `--dry-run` against synthetic/headless displays without UAC desktop switching or physical multi-monitor hardware, **all cases below are marked `PENDING MANUAL VERIFICATION`** until executed on physical Windows desktops.

---

## Preconditions

1. Build the latest Electron app or static bundle (`npm run build`) so `native/input-helper/bin/cs-input-helper.exe` and `out/cs-input-helper.hash.json` are current.
2. Pair two Windows 10/11 PCs using CyberShield **Remote Support** (`Get Help` on PC A, `Help Someone` on PC B) over LAN or internet relay.
3. On PC A (Recipient), approve sharing in **View-Only Mode** first, confirm video is visible on PC B, then click **Allow Control**.

---

## Physical Test Matrix

| QA ID | Scenario | Exact Physical Steps | Expected Observed Result | Status |
| :--- | :--- | :--- | :--- | :--- |
| **INP-01** | **Mixed-DPI Multi-Monitor (`100%` / `150%` / `200%`)** | Connect 2+ monitors to PC A at mismatched scaling (e.g. Display 1 at `100%`, Display 2 at `150%` or `200%`). Share Display 2 (non-primary high-DPI screen) and click four extreme corner icons and small UI checkboxes from PC B. | Every click lands within 1–2 px of the exact visual target across the entire non-primary monitor; `mv` events flow over `1: ptr` smoothly with zero cursor jump back to Display 1. | `PENDING MANUAL VERIFICATION` |
| **INP-02** | **Negative-Origin Monitor (Left / Above Primary)** | Arrange Display 2 to the **left of** (`x < 0`) or **above** (`y < 0`) the Windows primary monitor in Windows Display Settings. Share Display 2 and drag/draw a diagonal stroke across Notepad / MS Paint from PC B. | Negative DIP & physical virtual-desktop offsets map accurately via `SM_XVIRTUALSCREEN` / `SM_YVIRTUALSCREEN`; clicks near the top-left of Display 2 do not clamp to `(0, 0)` of the primary monitor. | `PENDING MANUAL VERIFICATION` |
| **INP-03** | **Portrait Orientation & Letterbox Video Scaling** | Rotate a monitor on PC A to **Portrait (`90°` / `270°`)**. Resize PC B's CyberShield window wide so black pillarbox bars appear left/right of the remote video. Click near top-left/bottom-right edges inside the remote screen and in the black sidebars. | Corners of the actual video frame map cleanly to `(0, 0)` and `(1, 1)` of the rotated portrait screen; clicks in the black pillarbox margins do not trigger unintended remote clicks. | `PENDING MANUAL VERIFICATION` |
| **INP-04** | **UAC / Secure-Desktop & Elevated Window UIPI Pause Banner** | While PC B has input control active, trigger a Windows UAC prompt (or open elevated `Taskmgr.exe` and focus it) on PC A. | Both PC A and PC B immediately show the amber banner: `"Control paused: Windows security prompt is active. Ask the person at the PC to respond."` Remote clicks/typing into UAC/Task Manager are blocked. Once dismissed, normal control resumes automatically. | `PENDING MANUAL VERIFICATION` |
| **INP-05** | **`Ctrl+Alt+Del` Honest OS Limitation** | On PC B while focused on the remote video canvas, press `Ctrl + Alt + Delete`. | PC B blocks forwarding locally (`0` injection sent) and displays the inline hint: `"Windows blocks Ctrl+Alt+Del over remote sessions for security. Ask the person at the PC to press it directly."` Helper binary also refuses any `Ctrl+Alt+Del` combo server-side. | `PENDING MANUAL VERIFICATION` |
| **INP-06** | **CyberShield Self-Click / Self-Type Drop (`C1` Defense)** | Position PC A's CyberShield window visibly on the shared screen (or click into CyberShield while `setContentProtection` allows local user view). On PC B, attempt to click **Revoke Control**, **Stop Sharing**, or type into a CyberShield field. | Main process (`isInputTargetingCyberShield`) AND `cs-input-helper.exe` (`--exclude-pid`) drop pointer & keyboard inputs targeting any CyberShield window; helper cannot revoke/grant itself consent or touch CyberShield UI. | `PENDING MANUAL VERIFICATION` |
| **INP-07** | **Mid-Drag Kill Switch, Focus Blur & Heartbeat Watchdog Recovery** | (a) Hold left mouse button / `Shift` on PC B and click **Revoke Control** or **Stop Sharing Immediately** on PC A. (b) Repeat drag and Alt-Tab PC B away from CyberShield (`blur`). (c) Kill `cs-input-helper.exe` mid-drag via Task Manager on PC A to verify supervision. | (a) `relall` + incremented `controlEpoch` releases held button/keys immediately (`0` stuck Shift/mouse). (b) Helper `onBlur` releases held keys/buttons cleanly. (c) `InputBridge` auto-recovers within crash rate limits or halts safely without hanging Electron. | `PENDING MANUAL VERIFICATION` |
| **INP-08** | **Mid-Session Monitor Disconnect (`DISPLAY_NOT_FOUND`) & IME/Unicode Text** | (a) Type accented/non-ASCII text (`é`, `ñ`, `€`) via keyboard on PC B into Notepad on PC A. (b) Unplug or disable a secondary monitor while sharing it. | (a) Characters inject cleanly via `op: "txt"` (`KEYEVENTF_UNICODE`) without double-typing. (b) Both peers surface the plain-language disconnected-display warning instead of clicking another monitor blind. | `PENDING MANUAL VERIFICATION` |
