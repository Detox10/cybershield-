# CyberShield Windows Code Signing & Release Pipeline

CyberShield distributes a native Windows installer (`CyberShield Setup <version>.exe`). Without a valid Authenticode signature from a trusted Certificate Authority (CA), Windows Defender SmartScreen displays an **"Unknown publisher"** warning, and automatic updates remain **disabled** by design (`backend/updateManager.js`).

---

## 1. Environment Variables (`electron-builder`)

Configure CI or a local signing workstation with a `.pfx` / hardware-backed certificate:

```powershell
$env:CSC_LINK = "file:///C:/secrets/cybershield-signing.pfx"
$env:CSC_KEY_PASSWORD = "<certificate-password>"
npm run dist:release
```

`package.json` configures RFC 3161 timestamping (`http://timestamp.digicert.com`) so signatures remain valid after the leaf certificate expires. `scripts/release_verify.js --require-signed` verifies `Get-AuthenticodeSignature` returns `Valid` and writes `dist/SHA256SUMS.txt`.

---

## 2. Recommended Signing Options

1. **Commercial EV / OV Authenticode Certificate** (DigiCert, Sectigo, GlobalSign):
   - Modern CA/Browser Forum rules store private keys on FIPS 140-2/3 hardware tokens or cloud HSMs. Export/use via PKCS#11 or CSP URI supported by `electron-builder`.
   - EV certificates establish immediate SmartScreen reputation compared to newly issued OV certificates.
2. **Microsoft Azure Trusted Signing** (`trusted-signing-cli` / GitHub Action `azure/trusted-signing-action`):
   - Cloud-hosted short-lived signing certificates billed monthly (~$9.99/mo tier), eliminating physical USB HSM shipping delays while providing Microsoft-backed SmartScreen trust.
3. **SignPath.io (Free for Verified Open Source)**:
   - Submit open-source repository builds to SignPath so unsigned GitHub Actions artifacts are signed inside SignPath's isolated signing environment after tag approval.

---

## 3. Verifying Checksums & Signature Manually

```powershell
Get-FileHash ".\dist\CyberShield Setup 0.1.0.exe" -Algorithm SHA256
Get-Content ".\dist\SHA256SUMS.txt"
Get-AuthenticodeSignature ".\dist\CyberShield Setup 0.1.0.exe" | Format-List Status, StatusMessage, SignerCertificate
```
