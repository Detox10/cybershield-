const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const extensionDir = path.resolve(__dirname, '..', 'extension');
const distDir = path.resolve(__dirname, '..', 'dist');
const zipPath = path.join(distDir, 'cybershield-extension.zip');

if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

try {
  // Use PowerShell Compress-Archive
  const psCmd = `powershell -NoProfile -Command "Compress-Archive -Path '${extensionDir}\\*' -DestinationPath '${zipPath}' -Force"`;
  console.log(`Packaging extension from ${extensionDir} to ${zipPath}...`);
  execSync(psCmd, { stdio: 'inherit' });
  
  if (fs.existsSync(zipPath)) {
    const stats = fs.statSync(zipPath);
    console.log(`Successfully created CyberShield extension zip (${(stats.size / 1024).toFixed(1)} KB) at ${zipPath}`);
  } else {
    throw new Error('Zip file was not created');
  }
} catch (e) {
  console.error('Failed to package extension:', e);
  process.exit(1);
}
