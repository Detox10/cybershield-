const assert = require('assert');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const electronBinary = require('electron');
const projectRoot = path.resolve(__dirname, '..');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getBridgeStatus(port = 18492) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/api/extension/status`, (res) => {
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

async function runSmokeTest() {
  console.log('--- CyberShield Live Electron Desktop Runtime Smoke Test ---');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-electron-smoke-'));
  const tempAppData = path.join(tmpRoot, 'appdata');
  const tempUserData = path.join(tmpRoot, 'userdata');
  fs.mkdirSync(tempAppData, { recursive: true });
  fs.mkdirSync(tempUserData, { recursive: true });

  const startTime = Date.now();
  let stdout = '';
  let stderr = '';
  let child = null;

  try {
    const childEnv = {
      ...process.env,
      APPDATA: tempAppData,
      LOCALAPPDATA: tempAppData
    };
    delete childEnv.ELECTRON_RUN_AS_NODE;

    child = spawn(
      electronBinary,
      [projectRoot, `--user-data-dir=${tempUserData}`],
      {
        cwd: projectRoot,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    let bridgeReply = null;
    let bridgeReadyMs = null;

    // Poll up to 9s for Extension Bridge + renderer load
    for (let attempt = 1; attempt <= 18; attempt++) {
      await sleep(500);
      if (child.exitCode !== null) {
        throw new Error(`Electron exited prematurely with code ${child.exitCode}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
      }
      if (!bridgeReply) {
        try {
          const res = await getBridgeStatus(18492);
          if (res.status === 200 && res.body?.status === 'ONLINE') {
            bridgeReply = res.body;
            bridgeReadyMs = Date.now() - startTime;
          }
        } catch (_) {}
      }
      // Once bridge is up, allow ~5s more for Next.js renderer hydration + initial IPC calls
      if (bridgeReply && Date.now() - startTime >= bridgeReadyMs + 5000) {
        break;
      }
    }

    assert.ok(bridgeReply && bridgeReply.status === 'ONLINE', 'Extension Bridge did not come online on 127.0.0.1:18492');
    console.log(`✓ Electron launched & Extension Bridge online in ${bridgeReadyMs}ms (mode: ${bridgeReply.governorMode})`);

    // Verify no uncaught main/renderer load errors
    const combinedOutput = `${stdout}\n${stderr}`;
    assert.strictEqual(/ERR_FILE_NOT_FOUND/i.test(combinedOutput), false, 'Detected ERR_FILE_NOT_FOUND in Electron output');
    assert.strictEqual(/\[Renderer Load Error\]/i.test(combinedOutput), false, 'Detected Renderer Load Error in Electron output');
    assert.strictEqual(/Uncaught Exception|UnhandledPromiseRejection/i.test(combinedOutput), false, 'Detected uncaught exception in Electron output');
    assert.strictEqual(/Unauthorized IPC sender/i.test(combinedOutput), false, 'Detected Unauthorized IPC sender error');

    // Verify renderer did not emit console errors ([L3]) or unexpected warnings ([L2])
    const rendererErrors = stdout
      .split(/\r?\n/)
      .filter((line) => line.includes('[Renderer] [L3]'));
    const rendererWarnings = stdout
      .split(/\r?\n/)
      .filter((line) => line.includes('[Renderer] [L2]'));
    assert.strictEqual(rendererErrors.length, 0, `Renderer console.error detected: ${rendererErrors.join(' | ')}`);
    console.log(`✓ Zero renderer console.error ([L3]) entries (${rendererWarnings.length} [L2] warning(s) captured)`);

    // Verify raw extension auth token is never logged to stdout/stderr
    const candidateTokenFiles = [
      path.join(tempUserData, 'extension_auth.json'),
      path.join(tempAppData, 'cybershield', 'extension_auth.json')
    ];
    let foundTokenFile = null;
    for (const tf of candidateTokenFiles) {
      if (fs.existsSync(tf)) {
        foundTokenFile = tf;
        break;
      }
    }
    assert.ok(foundTokenFile, 'Expected extension_auth.json to be created in isolated userData');
    const tokenData = JSON.parse(fs.readFileSync(foundTokenFile, 'utf8'));
    assert.ok(tokenData.token && tokenData.token.length >= 24, 'Expected runtime token >= 24 chars');
    assert.strictEqual(combinedOutput.includes(tokenData.token), false, 'Raw extension auth token leaked to stdout/stderr!');
    console.log('✓ Extension auth token generated cleanly in isolated userData and NOT logged');

    // Verify isolated SQLite DB was initialized without touching host %APPDATA%
    const isolatedDb = path.join(tempUserData, 'cybershield.db');
    assert.ok(fs.existsSync(isolatedDb), 'Expected isolated cybershield.db inside temp userData');
    console.log('✓ Isolated SQLite DB initialized cleanly at temp userData');

    // Verify backend telemetry & systemHealth directly
    const { getStats } = require('../backend/telemetry');
    const { getSystemHealthMap } = require('../backend/systemHealth');
    const stats = await getStats();
    assert.strictEqual(stats.telemetryStatus, 'LIVE');
    const health = await getSystemHealthMap({
      extensionBridge: { port: 18492, authToken: tokenData.token, server: { listening: true } },
      getLastDiagnostics: () => null,
      getPrisma: () => ({
        $queryRawUnsafe: async () => [{ '1': 1 }],
        scannedFileRecord: { count: async () => 0 },
        incident: { count: async () => 0 },
        emailAnalysis: { count: async () => 0 }
      })
    });
    assert.strictEqual(health.summary.total, 8);
    console.log(`✓ Backend telemetry LIVE (CPU ${stats.cpu.loadPercent}%, RAM ${stats.memory.usagePercent}%) & systemHealth valid (${health.summary.total} nodes)`);

    console.log('\n--- Captured Electron Stdout Summary ---');
    console.log(stdout.trim() || '(no stdout)');
    if (stderr.trim()) {
      console.log('--- Captured Electron Stderr ---');
      console.log(stderr.trim());
    }
    console.log('ELECTRON RUNTIME SMOKE TEST PASSED!');
  } finally {
    if (child && child.pid) {
      killProcessTree(child.pid);
    }
    await sleep(800);
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {}
  }
}

runSmokeTest().catch((err) => {
  console.error('ELECTRON RUNTIME SMOKE TEST FAILED:', err);
  process.exit(1);
});
