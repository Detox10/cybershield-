const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const PS_SCRIPT = path.join(ROOT_DIR, 'native', 'input-helper', 'build.ps1');
const EXE_PATH = path.join(ROOT_DIR, 'native', 'input-helper', 'bin', 'cs-input-helper.exe');
const HASH_JSON_PATH = path.join(ROOT_DIR, 'out', 'cs-input-helper.hash.json');

function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

function buildInputHelper() {
  if (process.platform !== 'win32') {
    console.log('[build_input_helper] Non-Windows platform detected; skipping Win32 helper build.');
    return { skipped: true, platform: process.platform };
  }

  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT],
    {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      windowsHide: true,
    }
  );

  if (res.error) {
    throw new Error(`Failed to invoke PowerShell build script: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`native/input-helper/build.ps1 exited with code ${res.status}`);
  }

  if (!fs.existsSync(EXE_PATH)) {
    throw new Error(`Expected built binary missing: ${EXE_PATH}`);
  }
  if (!fs.existsSync(HASH_JSON_PATH)) {
    throw new Error(`Expected hash metadata missing: ${HASH_JSON_PATH}`);
  }

  const meta = JSON.parse(fs.readFileSync(HASH_JSON_PATH, 'utf8'));
  const actualSha = computeFileSha256(EXE_PATH);
  if (!meta.sha256 || meta.sha256.toLowerCase() !== actualSha) {
    throw new Error(
      `SHA-256 mismatch between binary (${actualSha}) and ${HASH_JSON_PATH} (${meta.sha256})`
    );
  }

  return {
    skipped: false,
    exePath: EXE_PATH,
    hashJsonPath: HASH_JSON_PATH,
    sha256: actualSha,
    sizeBytes: meta.sizeBytes,
    compiler: meta.compiler,
  };
}

if (require.main === module) {
  try {
    buildInputHelper();
  } catch (err) {
    console.error('[build_input_helper] Error:', err.message || err);
    process.exit(1);
  }
}

module.exports = {
  buildInputHelper,
  computeFileSha256,
  EXE_PATH,
  HASH_JSON_PATH,
};
