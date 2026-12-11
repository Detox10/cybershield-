const { execFile } = require('child_process');
const fs = require('fs');

let appRef = null;
try {
  appRef = require('electron').app;
} catch (_) {}

/**
 * Checks whether the current executable has a valid Authenticode signature.
 * Auto-update installation MUST stay disabled when running unsigned/development builds
 * so tampered or unverified update payloads are never applied automatically.
 */
class UpdateManager {
  constructor(options = {}) {
    this.execPath = options.execPath || process.execPath;
    this.isPackaged = options.isPackaged !== undefined
      ? Boolean(options.isPackaged)
      : Boolean(appRef && appRef.isPackaged);
    this.lastStatus = null;
  }

  async checkSignatureTrust() {
    if (!this.isPackaged) {
      return {
        signed: false,
        status: 'UnpackagedDevelopment',
        reason: 'Auto-update disabled: running unpackaged development build',
      };
    }

    if (process.platform !== 'win32' || !this.execPath || !fs.existsSync(this.execPath)) {
      return {
        signed: false,
        status: 'Unavailable',
        reason: 'Auto-update disabled: executable path unavailable for Authenticode verification',
      };
    }

    return await new Promise((resolve) => {
      const ps = `$sig = Get-AuthenticodeSignature -FilePath $env:CS_EXE_PATH; [PSCustomObject]@{ status=[string]$sig.Status; subject=if($sig.SignerCertificate){[string]$sig.SignerCertificate.Subject}else{''} } | ConvertTo-Json -Compress`;
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', ps],
        { timeout: 6000, env: { ...process.env, CS_EXE_PATH: this.execPath } },
        (err, stdout) => {
          if (err || !stdout || !stdout.trim()) {
            resolve({
              signed: false,
              status: 'Unknown',
              reason: 'Auto-update disabled: could not verify installer Authenticode signature',
            });
            return;
          }
          try {
            const parsed = JSON.parse(stdout.trim());
            const valid = parsed.status === 'Valid';
            resolve({
              signed: valid,
              status: parsed.status || 'NotSigned',
              subject: parsed.subject || null,
              reason: valid
                ? `Verified signature (${parsed.subject})`
                : 'Auto-update disabled: installer is unsigned',
            });
          } catch (_) {
            resolve({
              signed: false,
              status: 'ParseError',
              reason: 'Auto-update disabled: installer signature state unknown',
            });
          }
        }
      );
    });
  }

  async getStatus() {
    const trust = await this.checkSignatureTrust();
    let updaterAvailable = false;
    try {
      require.resolve('electron-updater');
      updaterAvailable = true;
    } catch (_) {}

    this.lastStatus = {
      autoUpdateEnabled: Boolean(trust.signed && updaterAvailable),
      verifyUpdateSignature: Boolean(trust.signed),
      signatureStatus: trust.status,
      signerSubject: trust.subject || null,
      updaterPackagePresent: updaterAvailable,
      notice: trust.signed
        ? updaterAvailable
          ? 'Signed binary verified — updates require valid publisher signature'
          : 'Signed binary verified — configure electron-updater feed URL before release'
        : 'Auto-update disabled: installer is unsigned',
    };
    return this.lastStatus;
  }
}

const updateManager = new UpdateManager();

module.exports = {
  UpdateManager,
  updateManager,
};
