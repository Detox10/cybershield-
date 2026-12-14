const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync, execSync, spawn } = require('child_process');
const { FuseV1Options, FuseState, getCurrentFuseWire } = require('@electron/fuses');

const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(
  process.argv.find((a) => !a.startsWith('--') && a !== process.argv[0] && a !== process.argv[1]) ||
    path.join(ROOT_DIR, 'dist')
);
const REQUIRE_SIGNED = process.argv.includes('--require-signed');
const REQUIRE_PACKAGED = process.argv.includes('--packaged');
const SKIP_PACKAGED = process.argv.includes('--skip-packaged');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

function collectFiles(rootPath, targets) {
  const results = [];
  const skipDirs = new Set(['node_modules', '.next', 'dist', 'out', '.git', 'temp_app', 'temp_data']);
  for (const rel of targets) {
    const abs = path.join(rootPath, rel);
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    if (st.isFile()) {
      results.push({ rel: rel.replace(/\\/g, '/'), abs });
      continue;
    }
    const stack = [abs];
    while (stack.length > 0) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) {
            stack.push(path.join(cur, entry.name));
          }
        } else if (entry.isFile()) {
          const full = path.join(cur, entry.name);
          results.push({
            rel: path.relative(rootPath, full).replace(/\\/g, '/'),
            abs: full,
          });
        }
      }
    }
  }
  return results;
}

function scanPattern(files, regex, label) {
  const hits = [];
  for (const f of files) {
    if (!/\.(js|ts|tsx|jsx|mjs|cjs|html|css|json)$/i.test(f.abs)) continue;
    const content = fs.readFileSync(f.abs, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (regex.test(lines[i])) {
        hits.push(`${f.rel}:${i + 1}`);
      }
    }
  }
  assert.strictEqual(
    hits.length,
    0,
    `Static security gate [${label}] failed with ${hits.length} hit(s): ${hits.slice(0, 8).join(', ')}`
  );
}

function runStaticSecurityGates(rootDir = ROOT_DIR) {
  const coreFiles = collectFiles(rootDir, [
    'src',
    'backend',
    'extension',
    'relay',
    'agent/cybershield-agent.js',
    'main.js',
    'preload.js',
    'preload_pill.js',
  ]);
  scanPattern(coreFiles, /Math\.random/, 'zero-Math.random');
  scanPattern(coreFiles, /TODO|FIXME/, 'zero-TODO-FIXME');
  scanPattern(coreFiles, /script-src.*(unsafe-inline|unsafe-eval)/, 'zero-script-src-unsafe');

  const uiDomFiles = collectFiles(rootDir, ['src', 'extension', 'backend/pill']);
  scanPattern(uiDomFiles, /\.innerHTML/, 'zero-innerHTML');

  const legacyInputFiles = collectFiles(rootDir, ['main.js', 'backend']);
  scanPattern(legacyInputFiles, /SendInput|SetCursorPos|mouse_event|keybd_event/, 'zero-legacy-SendInput');

  const manifestFiles = collectFiles(rootDir, ['package.json', 'agent/package.json']);
  scanPattern(manifestFiles, /binding\.gyp|node-gyp/, 'zero-native-gyp-deps');

  const trackedExe = execFileSync('git', ['ls-files', '*.exe'], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim();
  assert.strictEqual(trackedExe, '', `Tracked .exe binaries forbidden in Git: ${trackedExe}`);

  console.log('[release_verify] Static security & zero-native-addon gates: PASS (0 violations)');
}

function verifyBuildArtifacts(rootDir = ROOT_DIR) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

  const cspPath = path.join(rootDir, 'out', 'csp-hashes.json');
  assert.ok(fs.existsSync(cspPath), 'Missing out/csp-hashes.json (run npm run build)');
  const cspJson = JSON.parse(fs.readFileSync(cspPath, 'utf8'));
  assert.ok(Array.isArray(cspJson.hashes) && cspJson.hashes.length > 0, 'out/csp-hashes.json must list >= 1 hash');

  const helperHashJsonPath = path.join(rootDir, 'out', 'cs-input-helper.hash.json');
  assert.ok(fs.existsSync(helperHashJsonPath), 'Missing out/cs-input-helper.hash.json (run npm run build)');
  const helperHashMeta = JSON.parse(fs.readFileSync(helperHashJsonPath, 'utf8'));
  const expectedHelperSha = String(helperHashMeta.sha256 || '').toLowerCase();
  assert.match(expectedHelperSha, /^[a-f0-9]{64}$/, 'out/cs-input-helper.hash.json must contain valid sha256');

  const devHelperBin = path.join(rootDir, 'native', 'input-helper', 'bin', 'cs-input-helper.exe');
  assert.ok(fs.existsSync(devHelperBin), `Missing built native input helper at ${devHelperBin}`);
  const devHelperSha = sha256File(devHelperBin);
  assert.strictEqual(
    devHelperSha,
    expectedHelperSha,
    `Built helper SHA-256 mismatch (${devHelperSha} !== ${expectedHelperSha})`
  );

  const sbomPath = path.join(rootDir, 'docs', 'sbom.cdx.json');
  assert.ok(fs.existsSync(sbomPath), 'Missing docs/sbom.cdx.json (run npm run sbom)');
  const sbom = JSON.parse(fs.readFileSync(sbomPath, 'utf8'));
  assert.strictEqual(sbom.bomFormat, 'CycloneDX', 'docs/sbom.cdx.json must be CycloneDX format');
  assert.strictEqual(sbom.specVersion, '1.5', 'docs/sbom.cdx.json must be CycloneDX 1.5');
  assert.strictEqual(
    sbom.metadata?.component?.version,
    pkg.version,
    `SBOM root version (${sbom.metadata?.component?.version}) must match package.json (${pkg.version})`
  );
  assert.ok(Array.isArray(sbom.components) && sbom.components.length > 0, 'SBOM must list components');

  console.log(
    `[release_verify] Build artifacts & SBOM (v${pkg.version}): PASS (${cspJson.hashes.length} CSP hashes, helper sha256=${expectedHelperSha.slice(0, 12)}..., ${sbom.components.length} SBOM components)`
  );

  return { pkg, expectedHelperSha, cspCount: cspJson.hashes.length, sbomCount: sbom.components.length };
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

function getBridgeHealth(port = 18492) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/health`, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(body) });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(1500, () => req.destroy(new Error('timeout')));
  });
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch (_) {}
}

async function verifyRunAsNodeBlocked(exePath, tmpRoot) {
  const isoAppData = path.join(tmpRoot, 'runasnode-appdata');
  const isoUserData = path.join(tmpRoot, 'runasnode-userdata');
  fs.mkdirSync(isoAppData, { recursive: true });
  fs.mkdirSync(isoUserData, { recursive: true });

  let out = '';
  let exited = false;
  const child = spawn(
    exePath,
    [`--user-data-dir=${isoUserData}`, '-e', 'process.stdout.write("SHOULD_NOT_RUN")'],
    {
      cwd: path.dirname(exePath),
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        APPDATA: isoAppData,
        LOCALAPPDATA: isoAppData,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.on('exit', () => { exited = true; });

  const deadline = Date.now() + 1800;
  while (!exited && Date.now() < deadline) {
    await sleep(100);
  }
  killProcessTree(child.pid);
  await sleep(150);

  assert.strictEqual(
    out.includes('SHOULD_NOT_RUN'),
    false,
    'Packaged CyberShield.exe MUST block ELECTRON_RUN_AS_NODE=1 execution'
  );
  console.log('[release_verify] Packaged ELECTRON_RUN_AS_NODE=1 block: PASS');
}

async function verifyPackagedBinary(distDir, expectedHelperSha) {
  const unpackedDir = path.join(distDir, 'win-unpacked');
  const exePath = path.join(unpackedDir, 'CyberShield.exe');
  assert.ok(fs.existsSync(exePath), `Packaged binary missing at ${exePath}`);

  // 1. Electron Fuses V1 Wire Readback
  const wire = await getCurrentFuseWire(exePath);
  const expectedFuses = [
    ['RunAsNode', FuseV1Options.RunAsNode, FuseState.DISABLE],
    ['EnableCookieEncryption', FuseV1Options.EnableCookieEncryption, FuseState.ENABLE],
    ['EnableNodeOptionsEnvironmentVariable', FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseState.DISABLE],
    ['EnableNodeCliInspectArguments', FuseV1Options.EnableNodeCliInspectArguments, FuseState.DISABLE],
    ['EnableEmbeddedAsarIntegrityValidation', FuseV1Options.EnableEmbeddedAsarIntegrityValidation, FuseState.ENABLE],
    ['OnlyLoadAppFromAsar', FuseV1Options.OnlyLoadAppFromAsar, FuseState.ENABLE],
    ['GrantFileProtocolExtraPrivileges', FuseV1Options.GrantFileProtocolExtraPrivileges, FuseState.DISABLE],
  ];
  const fuseLabels = [];
  for (const [name, key, expectedState] of expectedFuses) {
    assert.strictEqual(
      wire[key],
      expectedState,
      `Packaged fuse ${name} expected=${expectedState}, actual=${wire[key]}`
    );
    fuseLabels.push(`${name}=${expectedState === FuseState.ENABLE ? 'ENABLE' : 'DISABLE'}`);
  }
  console.log(`[release_verify] Packaged Electron fuses verified: ${fuseLabels.join(', ')}`);

  // 2. Packaged extraResources helper binary exact SHA-256 verification
  const packagedHelperPath = path.join(unpackedDir, 'resources', 'input-helper', 'cs-input-helper.exe');
  assert.ok(fs.existsSync(packagedHelperPath), `Missing packaged input helper at ${packagedHelperPath}`);
  const packagedHelperSha = sha256File(packagedHelperPath);
  assert.strictEqual(
    packagedHelperSha,
    expectedHelperSha,
    `Packaged input helper SHA-256 mismatch (${packagedHelperSha} !== ${expectedHelperSha})`
  );
  console.log(`[release_verify] Packaged extraResources input-helper SHA-256 match: PASS (${packagedHelperSha})`);

  // 3. Verify ELECTRON_RUN_AS_NODE=1 blocked + isolated live packaged boot
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-release-pkg-'));
  try {
    await verifyRunAsNodeBlocked(exePath, tmpRoot);

    const tempAppData = path.join(tmpRoot, 'appdata');
    const tempUserData = path.join(tmpRoot, 'userdata');
    fs.mkdirSync(tempAppData, { recursive: true });
    fs.mkdirSync(tempUserData, { recursive: true });

    const bootStart = Date.now();
    const env = {
      ...process.env,
      APPDATA: tempAppData,
      LOCALAPPDATA: tempAppData,
    };
    delete env.ELECTRON_RUN_AS_NODE;

    let bootErr = '';
    const child = spawn(exePath, [`--user-data-dir=${tempUserData}`], {
      cwd: unpackedDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stderr.on('data', (d) => { bootErr += d.toString(); });

    let health = null;
    let bootElapsedMs = null;
    try {
      for (let i = 0; i < 24; i += 1) {
        await sleep(500);
        if (child.exitCode !== null) {
          throw new Error(`Packaged CyberShield.exe exited prematurely (code=${child.exitCode}): ${bootErr}`);
        }
        try {
          const reply = await getBridgeHealth(18492);
          if (reply.status === 200 && reply.body?.ok === true) {
            health = reply.body;
            bootElapsedMs = Date.now() - bootStart;
            break;
          }
        } catch (_) {}
      }
      assert.ok(health, `Packaged CyberShield.exe failed to bring 127.0.0.1:18492/health online within 12s. stderr=${bootErr}`);
      assert.strictEqual(health.status, 'online');

      const isoDbCandidates = [
        path.join(tempUserData, 'cybershield.db'),
        path.join(tempAppData, 'cybershield', 'cybershield.db'),
      ];
      assert.ok(
        isoDbCandidates.some((p) => fs.existsSync(p)),
        `Expected isolated cybershield.db inside temp userData (${tempUserData})`
      );
      console.log(
        `[release_verify] Packaged isolated live boot + 127.0.0.1:18492/health + SQLite init: PASS (${bootElapsedMs}ms)`
      );
    } finally {
      killProcessTree(child.pid);
      await sleep(250);
    }
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
    } catch (_) {}
  }
}

async function main() {
  runStaticSecurityGates(ROOT_DIR);
  const { expectedHelperSha } = verifyBuildArtifacts(ROOT_DIR);

  if (fs.existsSync(DIST_DIR)) {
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
  } else if (REQUIRE_SIGNED || REQUIRE_PACKAGED) {
    console.error(`[release_verify] dist directory not found: ${DIST_DIR}`);
    process.exit(1);
  }

  const unpackedExe = path.join(DIST_DIR, 'win-unpacked', 'CyberShield.exe');
  if (REQUIRE_PACKAGED || (!SKIP_PACKAGED && fs.existsSync(unpackedExe))) {
    await verifyPackagedBinary(DIST_DIR, expectedHelperSha);
  }

  console.log('[release_verify] ALL RELEASE VERIFICATION GATES PASSED');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[release_verify] FAILED:', err);
    process.exit(1);
  });
}

module.exports = {
  sha256File,
  checkAuthenticodeWindows,
  runStaticSecurityGates,
  verifyBuildArtifacts,
  verifyPackagedBinary,
};
