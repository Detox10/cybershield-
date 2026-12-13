const fs = require('fs');
const path = require('path');
const {
  FuseVersion,
  FuseV1Options,
  FuseState,
  flipFuses,
  getCurrentFuseWire,
} = require('@electron/fuses');

function getFuseConfig() {
  return {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    // Verified across main.js, backend/reportGenerator.js, and src/: all windows use app://-/ or data:text/html (zero file:// usage)
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  };
}

function resolvePackagedExecutable(context) {
  if (!context || !context.appOutDir) {
    throw new Error('afterPack context is missing appOutDir');
  }
  const platform = context.electronPlatformName || process.platform;
  const productFilename =
    (context.packager &&
      context.packager.appInfo &&
      context.packager.appInfo.productFilename) ||
    'CyberShield';
  const executableName =
    (context.packager && context.packager.executableName) ||
    productFilename.toLowerCase();

  if (platform === 'win32' || platform === 'win') {
    return path.join(context.appOutDir, `${productFilename}.exe`);
  }
  if (platform === 'darwin' || platform === 'mac') {
    return path.join(context.appOutDir, `${productFilename}.app`);
  }
  return path.join(context.appOutDir, executableName);
}

function formatFuseState(wire, option) {
  const val = wire ? wire[option] : undefined;
  if (val === FuseState.ENABLE) return 'ENABLE';
  if (val === FuseState.DISABLE) return 'DISABLE';
  return String(val);
}

async function afterPack(context) {
  const exePath = resolvePackagedExecutable(context);
  if (!fs.existsSync(exePath)) {
    throw new Error(`afterPack_fuses: packaged executable not found at ${exePath}`);
  }

  const fuseConfig = getFuseConfig();
  await flipFuses(exePath, fuseConfig);

  const wire = await getCurrentFuseWire(exePath);
  console.log(
    `[afterPack_fuses] Hardened ${path.basename(exePath)} -> ` +
      `RunAsNode=${formatFuseState(wire, FuseV1Options.RunAsNode)}, ` +
      `EnableCookieEncryption=${formatFuseState(wire, FuseV1Options.EnableCookieEncryption)}, ` +
      `EnableNodeOptions=${formatFuseState(wire, FuseV1Options.EnableNodeOptionsEnvironmentVariable)}, ` +
      `EnableNodeCliInspect=${formatFuseState(wire, FuseV1Options.EnableNodeCliInspectArguments)}, ` +
      `EmbeddedAsarIntegrity=${formatFuseState(wire, FuseV1Options.EnableEmbeddedAsarIntegrityValidation)}, ` +
      `OnlyLoadAppFromAsar=${formatFuseState(wire, FuseV1Options.OnlyLoadAppFromAsar)}, ` +
      `GrantFileProtocolExtra=${formatFuseState(wire, FuseV1Options.GrantFileProtocolExtraPrivileges)}`
  );
}

afterPack.getFuseConfig = getFuseConfig;
afterPack.resolvePackagedExecutable = resolvePackagedExecutable;

module.exports = afterPack;
