const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FuseVersion, FuseV1Options, FuseState, flipFuses, getCurrentFuseWire } = require('@electron/fuses');

const afterPack = require('../scripts/afterPack_fuses');
const { getFuseConfig, resolvePackagedExecutable } = afterPack;

async function main() {
  console.log('--- CyberShield Phase 1.7 Electron Fuses Hardening Tests ---');

  // 1. Configuration Invariants in package.json & afterPack_fuses.js
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.strictEqual(pkg.build.asar, true, 'package.json build.asar MUST be true');
  assert.strictEqual(pkg.build.afterPack, './scripts/afterPack_fuses.js');
  assert.ok(pkg.devDependencies['@electron/fuses'], 'package.json must list pinned @electron/fuses');
  assert.strictEqual(/[\^~]/.test(pkg.devDependencies['@electron/fuses']), false, '@electron/fuses version must be pinned exact');

  const cfg = getFuseConfig();
  assert.strictEqual(cfg.version, FuseVersion.V1);
  assert.strictEqual(cfg[FuseV1Options.RunAsNode], false);
  assert.strictEqual(cfg[FuseV1Options.EnableCookieEncryption], true);
  assert.strictEqual(cfg[FuseV1Options.EnableNodeOptionsEnvironmentVariable], false);
  assert.strictEqual(cfg[FuseV1Options.EnableNodeCliInspectArguments], false);
  assert.strictEqual(cfg[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], true);
  assert.strictEqual(cfg[FuseV1Options.OnlyLoadAppFromAsar], true);
  assert.strictEqual(cfg[FuseV1Options.GrantFileProtocolExtraPrivileges], false);
  assert.strictEqual(typeof afterPack, 'function', 'afterPack module.exports must be directly callable by electron-builder');
  console.log('✓ Test 1 Passed: package.json build.asar/afterPack & getFuseConfig() invariants verified');

  // 2. Executable Path Resolver across win32, darwin, linux
  const winExe = resolvePackagedExecutable({
    appOutDir: 'C:\\out\\win-unpacked',
    electronPlatformName: 'win32',
    packager: { appInfo: { productFilename: 'CyberShield' } },
  });
  assert.strictEqual(winExe, path.join('C:\\out\\win-unpacked', 'CyberShield.exe'));

  const macApp = resolvePackagedExecutable({
    appOutDir: '/out/mac',
    electronPlatformName: 'darwin',
    packager: { appInfo: { productFilename: 'CyberShield' } },
  });
  assert.strictEqual(macApp, path.join('/out/mac', 'CyberShield.app'));

  const linBin = resolvePackagedExecutable({
    appOutDir: '/out/linux-unpacked',
    electronPlatformName: 'linux',
    packager: { executableName: 'cybershield', appInfo: { productFilename: 'CyberShield' } },
  });
  assert.strictEqual(linBin, path.join('/out/linux-unpacked', 'cybershield'));
  console.log('✓ Test 2 Passed: resolvePackagedExecutable() handles win32, darwin, and linux contexts');

  // 3 & 4. Verify dev binary is untouched AND perform real fuse-flip round-trip on an isolated temp copy
  const devElectronExe = require('electron');
  assert.ok(fs.existsSync(devElectronExe), 'Expected local dev electron binary');

  const devWireBefore = await getCurrentFuseWire(devElectronExe);
  assert.strictEqual(
    devWireBefore[FuseV1Options.RunAsNode],
    FuseState.ENABLE,
    'Dev electron.exe MUST remain unfused (RunAsNode ENABLE) so local test scripts keep working'
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p17-fuses-'));
  const tempCopy = path.join(tmpDir, path.basename(devElectronExe));
  try {
    fs.copyFileSync(devElectronExe, tempCopy);
    await flipFuses(tempCopy, cfg);

    const flippedWire = await getCurrentFuseWire(tempCopy);
    assert.strictEqual(flippedWire[FuseV1Options.RunAsNode], FuseState.DISABLE);
    assert.strictEqual(flippedWire[FuseV1Options.EnableCookieEncryption], FuseState.ENABLE);
    assert.strictEqual(flippedWire[FuseV1Options.EnableNodeOptionsEnvironmentVariable], FuseState.DISABLE);
    assert.strictEqual(flippedWire[FuseV1Options.EnableNodeCliInspectArguments], FuseState.DISABLE);
    assert.strictEqual(flippedWire[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], FuseState.ENABLE);
    assert.strictEqual(flippedWire[FuseV1Options.OnlyLoadAppFromAsar], FuseState.ENABLE);
    assert.strictEqual(flippedWire[FuseV1Options.GrantFileProtocolExtraPrivileges], FuseState.DISABLE);

    // Re-check dev binary is still completely untouched
    const devWireAfter = await getCurrentFuseWire(devElectronExe);
    assert.strictEqual(devWireAfter[FuseV1Options.RunAsNode], FuseState.ENABLE);
    console.log('✓ Test 3 & 4 Passed: Real flipFuses + getCurrentFuseWire round-trip verified on temp copy; dev binary untouched');
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
    } catch (_) {}
  }

  console.log('ALL PHASE 1.7 ELECTRON FUSES HARDENING TESTS PASSED!');
}

main().catch((err) => {
  console.error('PHASE 1.7 TEST FAILED:', err);
  process.exit(1);
});
