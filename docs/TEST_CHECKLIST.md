# CyberShield 2.0 Verification Test Checklist

## Automated Unit, Security & Integration Tests
- [ ] `npx tsc --noEmit` — Zero TypeScript errors across `src/`
- [ ] `npx next build` — Clean static export generated into `out/`
- [ ] `node tests/extendedSecurityAndTools.test.js` — Keychain keystore, YARA rules, QuarantineVault restore SHA-256, HIBP k-anonymity prefix, 9-digit PIN & Compute abuse/credits
- [ ] `node tests/peAnalyzer_security.test.js` — PE header/section parser, W+X detection, metacharacter-safe Authenticode check
- [ ] `node tests/computePoolManager.test.js` — Worker timeout, Resource Governor throttle, digest verification
- [ ] `node tests/remoteSupportManager.test.js` — Strict `403` pre-approval gate, `401` single-use code reuse block, `403` CORS origin block
- [ ] `node tests/fleet_diagnostics.test.js` — Allowlist-only `COLLECT_SYSTEM_DIAGNOSTICS` queue and ownership check
- [ ] `node tests/fleet_e2e.test.js` — Zero-dependency companion agent enrollment, heartbeat & `401` revocation
- [ ] `node tests/fleetManager.test.js` — Enrollment expiry & timing-safe token validation
- [ ] `node tests/systemHealth.test.js` — Live health collector structure & degraded/disconnected honesty
- [ ] `node tests/extension_heuristics.test.js` — Spoofing, Punycode & attachment risk detection
- [ ] `node tests/extension_bridge_security.test.js` — CORS allowlist & Bearer token auth
- [ ] `node tests/electron_runtime_smoke.js` — Live Electron launch against `out/`, zero CSP violations, zero uncaught exceptions, `ORPHAN_ELECTRON=0`

## Manual UI & Packaging Verification
- [ ] **No Raw JSON Dumps**: Expand evidence in Diagnostics, AlertDrawer, and Settings Audit Log — renders via `StructuredDataTree`
- [ ] **Overview**: Click `ScoreRing` -> Breakdown Modal opens; click *Run Diagnostics* -> status banner updates score
- [ ] **Threat Graph**: Drag node, collapse group container, click `☑` row checkbox, expand table fullscreen (`↗`), collapse/expand bottom dock
- [ ] **Remote Support & Compute**: Test **Stop Sharing** Kill Switch and **Emergency Stop** button
- [ ] **Packaging**: Verify `dist/CyberShield Setup 0.1.0.exe` and `dist/cybershield-extension.zip` exist cleanly
