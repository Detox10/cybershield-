const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIST_DIR = path.resolve(process.argv.find((a) => !a.startsWith('--') && a !== process.argv[0] && a !== process.argv[1]) || path.join(__dirname, '..', 'dist'));
const REQUIRE_SIGNED = process.argv.includes('--require-signed');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let n = 0;
    do {
      n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n > 0) hash.update(n === buf.length ? buf : buf.subarray(0, n));
    } while (n > 0);
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

function checkAuthenticodeWindows(filePath) {
  if (process.platform !== 'win32') return { status: 'NonWindowsHost', valid: false };
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$s = Get-AuthenticodeSignature -FilePath $env:CS_VERIFY_FILE; [PSCustomObject]@{status=[string]$s.Status; message=[string]$s.StatusMessage} | ConvertTo-Json -Compress`,
      ],
      { env: { ...process.env, CS_VERIFY_FILE: filePath }, encoding: 'utf8', timeout: 10000 }
    );
    const parsed = JSON.parse(String(out || '{}').trim());
    return { status: parsed.status || 'Unknown', valid: parsed.status === 'Valid', message: parsed.message || '' };
  } catch (err) {
    return { status: 'Error', valid: false, message: String(err.message || err) };
  }
}

function main() {
  if (REQUIRE_SIGNED && (!process.env.CSC_LINK || !process.env.CSC_KEY_PASSWORD)) {
    console.error('[release_verify] ERROR: --require-signed set, but CSC_LINK / CSC_KEY_PASSWORD are missing.');
    process.exit(1);
  }

  if (!fs.existsSync(DIST_DIR)) {
    console.error(`[release_verify] dist directory not found: ${DIST_DIR}`);
    process.exit(REQUIRE_SIGNED ? 1 : 0);
  }

  const artifacts = fs
    .readdirSync(DIST_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && (d.name.endsWith('.exe') || d.name.endsWith('.zip') || d.name.endsWith('.msi')))
    .map((d) => d.name)
    .sort();

  const lines = [];
  let unsignedCount = 0;

  for (const name of artifacts) {
    const fullPath = path.join(DIST_DIR, name);
    const digest = sha256File(fullPath);
    lines.push(`${digest}  ${name}`);

    if (name.endsWith('.exe') || name.endsWith('.msi')) {
      const sig = checkAuthenticodeWindows(fullPath);
      console.log(`[release_verify] ${name}: SHA-256=${digest} | Authenticode=${sig.status}`);
      if (!sig.valid) unsignedCount += 1;
    } else {
      console.log(`[release_verify] ${name}: SHA-256=${digest}`);
    }
  }

  const sumsPath = path.join(DIST_DIR, 'SHA256SUMS.txt');
  fs.writeFileSync(sumsPath, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
  console.log(`[release_verify] Wrote ${lines.length} checksum(s) to ${path.relative(process.cwd(), sumsPath)}`);

  if (REQUIRE_SIGNED && unsignedCount > 0) {
    console.error(`[release_verify] FAILED: ${unsignedCount} Windows binary artifact(s) are not validly signed!`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { sha256File, checkAuthenticodeWindows };
