const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData', 'Local');
const exePath = path.join(localAppData, 'Programs', 'cybershield', 'CyberShield.exe');

console.log('Testing INSTALLED CyberShield application at:', exePath);

const child = spawn(exePath, [], {
  detached: true,
  stdio: 'ignore'
});

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function checkExtensionBridge(maxAttempts = 12) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await sleep(1500);
    try {
      const data = await new Promise((resolve, reject) => {
        const req = http.get('http://127.0.0.1:18492/api/extension/status', (res) => {
          let body = '';
          res.on('data', d => body += d);
          res.on('end', () => resolve(JSON.parse(body)));
        });
        req.on('error', reject);
        req.setTimeout(1500, () => req.destroy());
      });

      console.log(`PASS [Attempt ${attempt}]: Installed Application Extension Bridge online:`, data);
      return data;
    } catch (e) {
      console.log(`[Attempt ${attempt}] Waiting for installed app startup... (${e.message})`);
    }
  }
  return null;
}

(async () => {
  const result = await checkExtensionBridge();
  
  // Clean up
  try {
    process.kill(child.pid);
  } catch (_) {}
  try {
    const { execSync } = require('child_process');
    execSync('taskkill /F /IM CyberShield.exe 2>nul');
  } catch (_) {}

  if (result && result.status === 'ONLINE') {
    console.log('Installed standalone CyberShield application VERIFIED SUCCESSFULLY!');
    process.exit(0);
  } else {
    console.error('Failed to verify installed CyberShield application');
    process.exit(1);
  }
})();
